import { channelCapabilities } from './channel-registry';
import { conversationQualification } from '../../attendance';
import { conversationCrm, conversationTracking } from '../../crm';
import { AppError } from '../../shared/errors';
import { parseMultipartBytes, readBounded } from '../../shared/http';
import { logWarn } from '../../shared/log';
import type { Env } from '../../shared/types';
import { instagramMediaLimit } from '../instagram/instagram';
import { connectedInstagramForConversation } from '../instagram/instagram-accounts-repo';
import { sendInstagramFromChat } from '../instagram/instagram-outbound';
import { whatsappBsuid, whatsappContactPhone } from '../whatsapp/whatsapp-address';
import {
  openWhatsAppContact,
  openWhatsAppPhone,
  searchWhatsAppContacts,
} from '../whatsapp/whatsapp-coexistence';
import {
  channelMessages,
  channelReplyStates,
  channelSyncState,
  listChannelConversations,
  visibleConversationForTenant,
  setChannelAiPaused,
  setReturningCustomer,
  type ChannelConversation,
} from './channel-conversations-repo';
import type { SupportedChannel } from '../../shared/types';
import type {
  ChannelSyncState,
  ConversationMessagesPage,
  ConversationSummary,
  ManualSendResult,
} from './conversation-contract';
import { sendChannelText } from './conversations';

export interface ChannelConversationAccess {
  tracking: boolean;
  crm: boolean;
  followup: boolean;
  actor: { id: number; name: string };
  ctx?: ExecutionContext;
}

export type ConversationServiceResult<T> =
  | { ok: true; data: T; status?: number }
  | { ok: false; status: number; error: string };

export async function getChannelSyncPayload(
  db: D1Database,
  tenantId: string,
  channel: SupportedChannel,
  params: {
    activeId?: string;
    lastId?: string;
    activeMsgId?: string;
    channelAccountId?: number;
  },
): Promise<ChannelSyncState | null> {
  const [result, replyStates] = await Promise.all([
    channelSyncState(db, tenantId, channel, params.activeId, params.channelAccountId),
    channelReplyStates(db, tenantId, channel, params.channelAccountId),
  ]);
  if (!result) return null;
  const active = params.activeId
    ? await visibleConversationForTenant(db, tenantId, channel, params.activeId)
    : null;
  return {
    ...result,
    reply_states: replyStates,
    has_new_global: result.latest_id > Number(params.lastId || 0),
    has_new_active: Boolean(
      params.activeId && result.active_latest_id > Number(params.activeMsgId || 0),
    ),
    active_ai_paused: active?.ai_paused === 1,
    active_returning_customer: active?.returning_customer === 1,
    ...(channel === 'instagram' && active
      ? {
          active_can_send: Boolean(
            await connectedInstagramForConversation(db, tenantId, active.channel_account_id),
          ),
        }
      : {}),
    active_handoff_reason: active?.handoff_reason ?? null,
    active_handoff_at: active?.handoff_at ?? null,
    active_ai_resume_at: active?.ai_resume_at ?? null,
    active_ai_auto_resumed_at: active?.ai_auto_resumed_at ?? null,
    server_time: new Date().toISOString(),
  };
}

export async function searchChannelWhatsAppContacts(
  db: D1Database,
  tenantId: string,
  query: string,
) {
  return { contacts: await searchWhatsAppContacts(db, tenantId, query) };
}

export async function openWhatsAppConversation(
  db: D1Database,
  tenantId: string,
  input: { contact_id?: string; phone?: string; channel_account_id?: number },
): Promise<ConversationServiceResult<{ conversation_id: string }>> {
  const { contact_id, phone, channel_account_id } = input;
  try {
    const address = whatsappContactPhone(
      phone !== undefined && /^[+\d(). -]+$/.test(phone) ? phone.replace(/\D/g, '') : null,
    );
    if (phone !== undefined) {
      if (!address || contact_id !== undefined) {
        return { ok: false, status: 400, error: 'Informe um telefone ou contato válido.' };
      }
      const conversation = await openWhatsAppPhone(db, tenantId, address, channel_account_id);
      return conversation
        ? { ok: true, data: { conversation_id: conversation.id } }
        : { ok: false, status: 404, error: 'Conecte o WhatsApp para abrir a conversa.' };
    }
    if (
      contact_id === undefined ||
      !(whatsappBsuid(contact_id) || /^[A-Za-z0-9._:-]{1,128}$/.test(contact_id))
    ) {
      return { ok: false, status: 400, error: 'Informe um telefone ou contato válido.' };
    }
    const conversation = await openWhatsAppContact(db, tenantId, contact_id, channel_account_id);
    return conversation
      ? { ok: true, data: { conversation_id: conversation.id } }
      : { ok: false, status: 404, error: 'Contato indisponível.' };
  } catch (error) {
    if (error instanceof AppError) throw error;
    return { ok: false, status: 400, error: 'Não foi possível abrir o contato.' };
  }
}

export async function listConversationsPage(
  db: D1Database,
  tenantId: string,
  channel: SupportedChannel,
  includeTracking: boolean | undefined,
  params: { rawCursor?: string; query: string; channelAccountId?: number },
): Promise<
  ConversationServiceResult<{ conversations: ConversationSummary[]; next_cursor: string | null }>
> {
  let cursor: [number, number, string] | undefined;
  if (params.rawCursor !== undefined) {
    try {
      if (params.rawCursor.length > 256) throw new Error();
      const value = JSON.parse(params.rawCursor);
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
      return { ok: false, status: 400, error: 'Página de conversas inválida.' };
    }
  }
  const rows = await listChannelConversations(db, tenantId, channel, includeTracking, {
    cursor,
    query: params.query.trim().toLowerCase().slice(0, 200),
    channelAccountId: params.channelAccountId,
  });
  const boundary = rows[49];
  return {
    ok: true,
    data: {
      conversations: rows.slice(0, 50).map(({ sort_time, sort_id, ...row }) => row),
      next_cursor:
        rows.length > 50 && boundary
          ? JSON.stringify([boundary.sort_time, boundary.sort_id, boundary.id])
          : null,
    },
  };
}

export async function getChannelConversationSummary(
  db: D1Database,
  tenantId: string,
  channel: SupportedChannel,
  conversationId: string,
  includeTracking: boolean | undefined,
): Promise<{ conversation: ConversationSummary } | null> {
  const [row] = await listChannelConversations(db, tenantId, channel, includeTracking, {
    id: conversationId,
  });
  if (!row) return null;
  const { sort_time, sort_id, ...conversation } = row;
  return { conversation };
}

export async function getConversationMessagesPayload(
  db: D1Database,
  tenantId: string,
  channel: SupportedChannel,
  conversationId: string,
  rawBefore: string | undefined,
  access?: ChannelConversationAccess,
): Promise<ConversationServiceResult<ConversationMessagesPage>> {
  const before = rawBefore === undefined ? undefined : Number(rawBefore);
  if (
    before !== undefined &&
    (channel !== 'whatsapp' || !Number.isSafeInteger(before) || before < 1)
  ) {
    return { ok: false, status: 400, error: 'Página de mensagens inválida.' };
  }
  const result = await channelMessages(db, tenantId, channel, conversationId, before);
  if (!result) return { ok: false, status: 404, error: 'Conversa não encontrada.' };
  if (before !== undefined) return { ok: true, data: result };
  const [tracking, crm, qualification] = await Promise.all([
    access && (access.tracking || access.crm)
      ? conversationTracking(db, tenantId, conversationId, access.tracking)
      : null,
    access && (access.crm || access.followup)
      ? conversationCrm(db, tenantId, conversationId, {
          ...access,
          followup: channelCapabilities(channel).supportsFollowupCadence && access.followup,
        })
      : null,
    conversationQualification(db, tenantId, conversationId, channel),
  ]);
  return { ok: true, data: { ...result, ...tracking, ...crm, qualification } };
}

export async function getConversationSyncPayload(
  db: D1Database,
  tenantId: string,
  channel: SupportedChannel,
  conversation: ChannelConversation,
) {
  const result = await channelSyncState(db, tenantId, channel, conversation.id);
  if (!result) return null;
  return {
    ...result,
    ai_paused: conversation.ai_paused,
    reply_scheduled_for: conversation.reply_scheduled_for,
    returning_customer: conversation.returning_customer,
    handoff_reason: conversation.handoff_reason,
    handoff_at: conversation.handoff_at,
    ai_resume_at: conversation.ai_resume_at,
    ai_auto_resumed_at: conversation.ai_auto_resumed_at,
  };
}

export async function updateConversationCustomerStatus(
  db: D1Database,
  tenantId: string,
  channel: SupportedChannel,
  conversationId: string,
  returningCustomer: boolean | undefined,
): Promise<ConversationServiceResult<{ returning_customer: number }>> {
  if (returningCustomer === undefined) {
    return { ok: false, status: 400, error: 'Informe se o contato é um cliente antigo.' };
  }
  if (!(await setReturningCustomer(db, tenantId, channel, conversationId, returningCustomer))) {
    return { ok: false, status: 404, error: 'Conversa não encontrada.' };
  }
  return { ok: true, data: { returning_customer: Number(returningCustomer) } };
}

export async function setConversationAiPauseState(
  db: D1Database,
  tenantId: string,
  channel: SupportedChannel,
  conversation: ChannelConversation,
  paused: boolean,
) {
  await setChannelAiPaused(db, tenantId, channel, conversation.id, paused);
  return {
    success: true as const,
    ai_paused: paused,
    handoff_reason: paused ? conversation.handoff_reason : null,
    handoff_at: paused ? conversation.handoff_at : null,
  };
}

async function runInstagramConversationSend(
  env: Env,
  tenantId: string,
  conversation: ChannelConversation,
  resolveInput: () => Promise<ConversationServiceResult<string | File>>,
): Promise<ConversationServiceResult<ManualSendResult>> {
  try {
    const parsed = await resolveInput();
    if (!parsed.ok) return parsed;
    const result = await sendInstagramFromChat(env, conversation, parsed.data);
    return {
      ok: true,
      data: { ...result, channel_sent: result.success },
      status: result.success || result.sent_parts || result.uncertain ? 200 : 409,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error instanceof RangeError)
      return { ok: false, status: 413, error: 'Conteúdo maior que o limite permitido.' };
    if (error instanceof SyntaxError || error instanceof TypeError)
      return { ok: false, status: 400, error: 'Conteúdo inválido.' };
    logWarn('INSTAGRAM_MANUAL_SEND_FAILED', {
      tenant_id: tenantId,
      conversation_id: conversation.id,
      channel: 'instagram',
      error,
    });
    return { ok: false, status: 503, error: 'Envio pelo Instagram indisponível.' };
  }
}

export function sendInstagramConversationMedia(
  env: Env,
  tenantId: string,
  conversation: ChannelConversation,
  contentType: string,
  body: ReadableStream<Uint8Array> | null,
): Promise<ConversationServiceResult<ManualSendResult>> {
  return runInstagramConversationSend(env, tenantId, conversation, async () => {
    const bytes = await readBounded(body, instagramMediaLimit('audio') + 64 * 1024);
    const form = await parseMultipartBytes(bytes, contentType);
    const file = form.get('file');
    if (!file || typeof file === 'string' || form.getAll('file').length !== 1) {
      return { ok: false, status: 400, error: 'Selecione um arquivo por envio.' };
    }
    return { ok: true, data: file };
  });
}

export function sendInstagramConversationText(
  env: Env,
  tenantId: string,
  conversation: ChannelConversation,
  readRawText: () => Promise<string | undefined>,
): Promise<ConversationServiceResult<ManualSendResult>> {
  return runInstagramConversationSend(env, tenantId, conversation, async () => {
    const text = (await readRawText())?.trim() ?? '';
    if (!text || text.length > 10_000) {
      return { ok: false, status: 400, error: 'Informe um texto de até 10.000 caracteres.' };
    }
    return { ok: true, data: text };
  });
}

export async function sendChannelConversationText(
  env: Env,
  tenantId: string,
  channel: SupportedChannel,
  conversationId: string,
  rawText: string | undefined,
): Promise<ConversationServiceResult<ManualSendResult>> {
  const text = rawText?.trim() ?? '';
  if (!text) return { ok: false, status: 400, error: 'Texto obrigatório.' };
  try {
    return {
      ok: true,
      data: await sendChannelText(env, tenantId, channel, conversationId, text),
    };
  } catch (err) {
    return { ok: false, status: 409, error: String(err) };
  }
}
