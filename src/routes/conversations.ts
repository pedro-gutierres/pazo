import { conversationQualification } from '../attendance';
import { openWhatsAppContact, openWhatsAppPhone, searchWhatsAppContacts } from '../channels';
import { isSupportedChannel } from '../channels';
import { sendInstagramFromChat } from '../channels';
import { instagramMediaLimit } from '../channels';
import type { Env } from '../shared/types';
import { AppError } from '../shared/errors';
import { jsonResponse, readBounded, readJsonBody } from '../shared/http';
import {
  customerStatusBody,
  openWhatsAppConversationBody,
  pauseConversationBody,
  sendChannelText,
  sendConversationMessageBody,
} from '../channels';
import { whatsappBsuid, whatsappContactPhone } from '../channels';
import {
  conversationForTenant,
  channelMessages,
  listChannelConversations,
  channelSyncState,
  channelReplyStates,
  setChannelAiPaused,
  setReturningCustomer,
} from '../channels';
import { connectedInstagramForConversation } from '../channels';
import { conversationTracking, recordConversion } from '../crm/tracking-repo';
import { conversationCrm } from '../crm';
import { patchConversationCrm } from './crm';
import { logWarn } from '../shared/log';

const conversationBodyLimit = 32 * 1024;
const sendMessageBodyLimit = 64 * 1024;

export async function handleChannelConversationApi(
  request: Request,
  env: Env,
  tenantId: string,
  channel: string,
  path: string[],
  access?: {
    tracking: boolean;
    crm: boolean;
    followup: boolean;
    actor: { id: number; name: string };
    ctx?: ExecutionContext;
  },
): Promise<Response> {
  if (!isSupportedChannel(channel)) return jsonResponse({ error: 'Canal indisponível.' }, 404);
  const method = request.method;
  const id = path[0];

  if (id === 'sync' && method === 'GET') {
    const params = new URL(request.url).searchParams;
    const activeId = params.get('active_conversation_id') || undefined;
    const [result, replyStates] = await Promise.all([
      channelSyncState(env.DB, tenantId, channel, activeId),
      channelReplyStates(env.DB, tenantId, channel),
    ]);
    if (!result) return jsonResponse({ error: 'Conversa não encontrada.' }, 404);
    const active = activeId
      ? await conversationForTenant(env.DB, tenantId, channel, activeId)
      : null;
    return jsonResponse({
      ...result,
      reply_states: replyStates,
      has_new_global: result.latest_id > Number(params.get('last_id') || 0),
      has_new_active: Boolean(
        activeId && result.active_latest_id > Number(params.get('active_msg_id') || 0),
      ),
      active_ai_paused: active?.ai_paused === 1,
      active_returning_customer: active?.returning_customer === 1,
      ...(channel === 'instagram' && active
        ? {
            active_can_send: Boolean(
              await connectedInstagramForConversation(env.DB, tenantId, active.channel_account_id),
            ),
          }
        : {}),
      active_handoff_reason: active?.handoff_reason ?? null,
      active_handoff_at: active?.handoff_at ?? null,
      active_ai_resume_at: active?.ai_resume_at ?? null,
      active_ai_auto_resumed_at: active?.ai_auto_resumed_at ?? null,
      server_time: new Date().toISOString(),
    });
  }

  if (channel === 'whatsapp' && id === 'contacts' && path.length === 1) {
    if (method === 'GET') {
      const query = new URL(request.url).searchParams.get('q') ?? '';
      return jsonResponse({ contacts: await searchWhatsAppContacts(env.DB, tenantId, query) });
    }
    if (method === 'POST') {
      const { contact_id, phone } = await readJsonBody(
        request,
        openWhatsAppConversationBody,
        conversationBodyLimit,
      );
      try {
        const address = whatsappContactPhone(
          phone !== undefined && /^[+\d(). -]+$/.test(phone) ? phone.replace(/\D/g, '') : null,
        );
        if (phone !== undefined) {
          if (!address || contact_id !== undefined)
            return jsonResponse({ error: 'Informe um telefone ou contato válido.' }, 400);
          const conversation = await openWhatsAppPhone(env.DB, tenantId, address);
          return conversation
            ? jsonResponse({ conversation_id: conversation.id })
            : jsonResponse({ error: 'Conecte o WhatsApp para abrir a conversa.' }, 404);
        }
        if (
          contact_id === undefined ||
          !(whatsappBsuid(contact_id) || /^[A-Za-z0-9._:-]{1,128}$/.test(contact_id))
        )
          return jsonResponse({ error: 'Informe um telefone ou contato válido.' }, 400);
        const conversation = await openWhatsAppContact(env.DB, tenantId, contact_id);
        return conversation
          ? jsonResponse({ conversation_id: conversation.id })
          : jsonResponse({ error: 'Contato indisponível.' }, 404);
      } catch (error) {
        if (error instanceof AppError) throw error;
        return jsonResponse({ error: 'Não foi possível abrir o contato.' }, 400);
      }
    }
  }

  if (!id && method === 'GET') {
    const params = new URL(request.url).searchParams;
    const rawCursor = params.get('cursor');
    let cursor: [number, number, string] | undefined;
    if (rawCursor !== null) {
      try {
        if (rawCursor.length > 256) throw new Error();
        const value = JSON.parse(rawCursor);
        if (
          !Array.isArray(value) ||
          value.length !== 3 ||
          !Number.isFinite(value[0]) ||
          !Number.isSafeInteger(value[1]) ||
          typeof value[2] !== 'string' ||
          !value[2]
        )
          throw new Error();
        cursor = value as [number, number, string];
      } catch {
        return jsonResponse({ error: 'Página de conversas inválida.' }, 400);
      }
    }
    const rows = await listChannelConversations(env.DB, tenantId, channel, access?.tracking, {
      cursor,
      query: (params.get('q') ?? '').trim().toLowerCase().slice(0, 200),
    });
    const boundary = rows[49];
    return jsonResponse({
      conversations: rows.slice(0, 50).map(({ sort_time, sort_id, ...row }) => row),
      next_cursor:
        rows.length > 50 && boundary
          ? JSON.stringify([boundary.sort_time, boundary.sort_id, boundary.id])
          : null,
    });
  }
  if (id && method === 'GET' && path.length === 1) {
    const [row] = await listChannelConversations(env.DB, tenantId, channel, access?.tracking, {
      id,
    });
    if (!row) return jsonResponse({ error: 'Conversa não encontrada.' }, 404);
    const { sort_time, sort_id, ...conversation } = row;
    return jsonResponse({ conversation });
  }
  if (!id) return jsonResponse({ error: 'Conversa obrigatória.' }, 400);

  const conversation = await conversationForTenant(env.DB, tenantId, channel, id);
  if (!conversation) return jsonResponse({ error: 'Conversa não encontrada.' }, 404);

  if (method === 'GET' && path[1] === 'messages') {
    const value = new URL(request.url).searchParams.get('before');
    const before = value === null ? undefined : Number(value);
    if (
      before !== undefined &&
      (channel !== 'whatsapp' || !Number.isSafeInteger(before) || before < 1)
    ) {
      return jsonResponse({ error: 'Página de mensagens inválida.' }, 400);
    }
    const result = await channelMessages(env.DB, tenantId, channel, id, before);
    if (!result) return jsonResponse(null);
    if (before !== undefined) return jsonResponse(result);
    const [tracking, crm, qualification] = await Promise.all([
      access && (access.tracking || access.crm)
        ? conversationTracking(env.DB, tenantId, id, access.tracking)
        : null,
      access && (access.crm || access.followup)
        ? conversationCrm(env.DB, tenantId, id, {
            ...access,
            followup: channel === 'whatsapp' && access.followup,
          })
        : null,
      conversationQualification(env.DB, tenantId, id, channel),
    ]);
    return jsonResponse({ ...result, ...tracking, ...crm, qualification });
  }

  if (method === 'PATCH' && path[1] === 'crm' && path.length === 2 && access) {
    return patchConversationCrm(
      request,
      env,
      tenantId,
      id,
      channel,
      access.actor,
      access,
      access.ctx,
    );
  }

  if (method === 'POST' && path[1] === 'conversion' && path.length === 2) {
    if (!access || (!access.tracking && !access.crm))
      return jsonResponse(
        { error: 'Os módulos de CRM e tráfego estão desativados.', code: 'MODULE_DISABLED' },
        403,
      );
    return recordConversion(request, env, tenantId, channel, id, access.actor, access.ctx);
  }

  if (method === 'GET' && path[1] === 'sync') {
    const result = await channelSyncState(env.DB, tenantId, channel, id);
    return jsonResponse({
      ...result,
      ai_paused: conversation.ai_paused,
      reply_scheduled_for: conversation.reply_scheduled_for,
      returning_customer: conversation.returning_customer,
      handoff_reason: conversation.handoff_reason,
      handoff_at: conversation.handoff_at,
      ai_resume_at: conversation.ai_resume_at,
      ai_auto_resumed_at: conversation.ai_auto_resumed_at,
    });
  }

  if (method === 'PATCH' && path[1] === 'customer-status' && path.length === 2) {
    const body = await readJsonBody(request, customerStatusBody, conversationBodyLimit);
    const returning = body.returning_customer;
    if (returning === undefined)
      return jsonResponse({ error: 'Informe se o contato é um cliente antigo.' }, 400);
    if (!(await setReturningCustomer(env.DB, tenantId, channel, id, returning))) {
      return jsonResponse({ error: 'Conversa não encontrada.' }, 404);
    }
    return jsonResponse({ returning_customer: Number(returning) });
  }

  if (method === 'POST' && path[1] === 'pause') {
    const body = await readJsonBody(request, pauseConversationBody, conversationBodyLimit);
    await setChannelAiPaused(env.DB, tenantId, channel, id, body.paused);
    return jsonResponse({
      success: true,
      ai_paused: body.paused,
      handoff_reason: body.paused ? conversation.handoff_reason : null,
      handoff_at: body.paused ? conversation.handoff_at : null,
    });
  }

  if (method === 'POST' && path[1] === 'send') {
    if (channel === 'instagram') {
      try {
        const contentType = request.headers.get('content-type') || '';
        let input: string | File;
        if (contentType.startsWith('multipart/form-data;')) {
          const bytes = await readBounded(request.body, instagramMediaLimit('audio') + 64 * 1024);
          const form = await new Response(bytes, {
            headers: { 'content-type': contentType },
          }).formData();
          const file = form.get('file');
          if (!file || typeof file === 'string' || form.getAll('file').length !== 1) {
            return jsonResponse({ error: 'Selecione um arquivo por envio.' }, 400);
          }
          input = file;
        } else {
          const body = await readJsonBody(
            request,
            sendConversationMessageBody,
            sendMessageBodyLimit,
          );
          const text = body.text?.trim() ?? '';
          if (!text || text.length > 10_000)
            return jsonResponse({ error: 'Informe um texto de até 10.000 caracteres.' }, 400);
          input = text;
        }
        const result = await sendInstagramFromChat(env, conversation, input);
        return jsonResponse(
          result,
          result.success || result.sent_parts || result.uncertain ? 200 : 409,
        );
      } catch (error) {
        if (error instanceof AppError) throw error;
        if (error instanceof RangeError)
          return jsonResponse({ error: 'Conteúdo maior que o limite permitido.' }, 413);
        if (error instanceof SyntaxError || error instanceof TypeError)
          return jsonResponse({ error: 'Conteúdo inválido.' }, 400);
        logWarn('INSTAGRAM_MANUAL_SEND_FAILED', {
          tenant_id: tenantId,
          conversation_id: conversation.id,
          channel: 'instagram',
          error,
        });
        return jsonResponse({ error: 'Envio pelo Instagram indisponível.' }, 503);
      }
    }
    const body = await readJsonBody(request, sendConversationMessageBody, sendMessageBodyLimit);
    const text = body.text?.trim() ?? '';
    if (!text) return jsonResponse({ error: 'Texto obrigatório.' }, 400);
    try {
      return jsonResponse(await sendChannelText(env, tenantId, channel, id, text));
    } catch (err) {
      return jsonResponse({ error: String(err) }, 409);
    }
  }

  return jsonResponse({ error: 'Operação não encontrada.' }, 404);
}
