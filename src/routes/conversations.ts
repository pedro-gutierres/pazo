import type { Env } from '../types';
import { jsonResponse } from '../http';
import { sendChannelText } from '../channel-conversations';
import {
  conversationForTenant,
  channelMessages,
  listChannelConversations,
  channelSyncState,
  setChannelAiPaused,
  clearChannelConversation,
} from '../repositories/channel-conversations';
import { conversationTracking, recordConversion } from '../repositories/tracking';
import { conversationCrm } from '../repositories/crm';
import { patchConversationCrm } from './crm';

export async function handleChannelConversationApi(
  request: Request,
  env: Env,
  tenantId: string,
  channel: string,
  path: string[],
  access?: { tracking: boolean; crm: boolean; followup: boolean; actor: { id: number; name: string }; ctx?: ExecutionContext },
): Promise<Response> {
  const method = request.method;
  const id = path[0];

  if (id === 'sync' && method === 'GET') {
    const params = new URL(request.url).searchParams;
    const activeId = params.get('active_conversation_id') || undefined;
    const result = await channelSyncState(env.DB, tenantId, channel, activeId);
    if (!result) return jsonResponse({ error: 'Conversa não encontrada.' }, 404);
    const active = activeId ? await conversationForTenant(env.DB, tenantId, channel, activeId) : null;
    return jsonResponse({
      ...result,
      has_new_global: result.latest_id > Number(params.get('last_id') || 0),
      has_new_active: Boolean(activeId && result.active_latest_id > Number(params.get('active_msg_id') || 0)),
      active_ai_paused: active?.ai_paused === 1,
      active_handoff_reason: active?.handoff_reason ?? null,
      active_handoff_at: active?.handoff_at ?? null,
      server_time: new Date().toISOString(),
    });
  }

  if (!id && method === 'GET') {
    return jsonResponse({ conversations: await listChannelConversations(env.DB, tenantId, channel, access?.tracking) });
  }
  if (!id) return jsonResponse({ error: 'Conversa obrigatória.' }, 400);

  const conversation = await conversationForTenant(env.DB, tenantId, channel, id);
  if (!conversation) return jsonResponse({ error: 'Conversa não encontrada.' }, 404);

  if (method === 'GET' && path[1] === 'messages') {
    const result = await channelMessages(env.DB, tenantId, channel, id);
    if (!result) return jsonResponse(null);
    const [tracking, crm] = await Promise.all([
      access && (access.tracking || access.crm) ? conversationTracking(env.DB,tenantId,id,access.tracking) : null,
      access && (access.crm || access.followup) ? conversationCrm(env.DB,tenantId,id,access) : null,
    ]);
    return jsonResponse({ ...result,...tracking,...crm });
  }

  if (method==='PATCH' && path[1]==='crm' && path.length===2 && access) {
    return patchConversationCrm(request,env,tenantId,id,channel,access.actor,access,access.ctx);
  }

  if (method === 'POST' && path[1] === 'conversion' && path.length === 2) {
    if (!access || (!access.tracking && !access.crm)) return jsonResponse({ error: 'Os módulos de CRM e tráfego estão desativados.', code: 'MODULE_DISABLED' }, 403);
    return recordConversion(request, env, tenantId, channel, id, access.actor, access.ctx);
  }

  if (method === 'GET' && path[1] === 'sync') {
    const result = await channelSyncState(env.DB, tenantId, channel, id);
    return jsonResponse({ ...result, ai_paused: conversation.ai_paused, handoff_reason: conversation.handoff_reason, handoff_at: conversation.handoff_at });
  }

  if (method === 'POST' && path[1] === 'pause') {
    const body = await request.json() as { paused?: unknown };
    if (typeof body.paused !== 'boolean') return jsonResponse({ error: 'paused deve ser booleano.' }, 400);
    await setChannelAiPaused(env.DB, tenantId, channel, id, body.paused);
    return jsonResponse({ success: true, ai_paused: body.paused,
      handoff_reason: body.paused ? conversation.handoff_reason : null, handoff_at: body.paused ? conversation.handoff_at : null });
  }

  if (method === 'POST' && path[1] === 'clear') {
    const mediaKeys = await clearChannelConversation(env.DB, tenantId, channel, id);
    if (env.MEDIA_BUCKET && mediaKeys?.length) {
      await Promise.allSettled(mediaKeys.map(k => env.MEDIA_BUCKET!.delete(k)));
    }
    return jsonResponse({ success: true });
  }

  if (method === 'POST' && path[1] === 'send') {
    const body = await request.json() as { text?: unknown };
    if (typeof body.text !== 'string' || !body.text.trim()) return jsonResponse({ error: 'Texto obrigatório.' }, 400);
    if (channel !== 'whatsapp') return jsonResponse({ error: 'Transporte deste canal ainda indisponível.' }, 501);
    try {
      return jsonResponse(await sendChannelText(env, tenantId, channel, id, body.text.trim()));
    } catch (err) {
      return jsonResponse({ error: String(err) }, 409);
    }
  }

  return jsonResponse({ error: 'Operação não encontrada.' }, 404);
}
