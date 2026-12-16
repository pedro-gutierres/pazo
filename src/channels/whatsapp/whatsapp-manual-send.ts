// Mensagem que a equipe manda pelo painel numa conversa do WhatsApp. Se o envio falha, a mensagem
// fica salva na conversa com o aviso.
import { resolveTenantAccessToken } from '../../account';
import type { Env } from '../../shared/types';
import type { ChatSubmission } from '../core/channel-adapter';
import {
  type ChannelConversation,
  conversationForTenant,
  saveHumanChannelOutbound,
  setChannelAiPaused,
} from '../core/channel-conversations-repo';
import { loadConversationConnection } from '../core/connection';
import type { ManualSendResult } from '../core/conversation-contract';
import type { ConversationServiceResult } from '../core/conversations-service';
import { whatsappTransport } from './whatsapp';
import { whatsappAccountFrom } from './whatsapp-accounts-repo';
import { canReachRecipient, conversationRecipient } from './whatsapp-address';
import { observeWhatsAppSend } from './whatsapp-health';

async function sendText(env: Env, { tenant_id: tenantId, id }: ChannelConversation, text: string) {
  const conversation = await conversationForTenant(env.DB, tenantId, 'whatsapp', id);
  if (!conversation) throw new Error('Conversa não encontrada.');
  const connection = await loadConversationConnection(env.DB, {
    tenantId,
    conversationId: id,
    channel: 'whatsapp',
    expectedAccountId: conversation.channel_account_id,
    requireConnected: false,
  });
  const whatsapp = connection && whatsappAccountFrom(connection);
  if (!whatsapp) throw new Error('Atendimento indisponível.');
  const recipient = conversationRecipient(conversation);
  const connected = connection.status === 'connected' && canReachRecipient(whatsapp, recipient);
  const token = connected ? await resolveTenantAccessToken(whatsapp, env) : null;
  await setChannelAiPaused(env.DB, tenantId, 'whatsapp', id, true);
  let sentId: string | null = null;
  let warning: string | undefined;
  if (token) {
    try {
      sentId = await observeWhatsAppSend(env, whatsapp, () =>
        whatsappTransport.sendText(env, connection.externalAccountId, token, recipient, text),
      );
    } catch {
      warning = 'Mensagem salva no painel, mas o envio pelo WhatsApp falhou.';
    }
    if (!sentId && !warning)
      warning = 'Mensagem salva no painel, mas o WhatsApp não confirmou o envio.';
  } else warning = 'Mensagem salva no painel; esta conta do WhatsApp não está conectada.';
  await saveHumanChannelOutbound(
    env.DB,
    conversation,
    text,
    sentId || `human_${crypto.randomUUID()}`,
  );
  return {
    success: true,
    ai_paused: true,
    channel_sent: Boolean(sentId),
    ...(warning ? { warning } : {}),
  };
}

export async function sendWhatsAppFromChat(
  env: Env,
  conversation: ChannelConversation,
  { readText }: ChatSubmission,
): Promise<ConversationServiceResult<ManualSendResult>> {
  const text = (await readText())?.trim() ?? '';
  if (!text) return { ok: false, status: 400, error: 'Texto obrigatório.' };
  try {
    return { ok: true, data: await sendText(env, conversation, text) };
  } catch (err) {
    return { ok: false, status: 409, error: String(err) };
  }
}
