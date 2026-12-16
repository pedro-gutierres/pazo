import type { Env } from '../../shared/types';
import { whatsappAccountFrom } from '../whatsapp/whatsapp-accounts-repo';
import { observeWhatsAppSend } from '../whatsapp/whatsapp-health';
import { whatsappTransport } from './transport';
import { whatsappBsuid, whatsappContactPhone } from '../whatsapp/whatsapp-address';
import { resolveTenantAccessToken } from '../../account';
import { loadConversationConnection } from './connection';

import {
  conversationForTenant,
  setChannelAiPaused,
  saveHumanChannelOutbound,
} from './channel-conversations-repo';
export {
  ensureChannelAccount,
  ensureConversation,
  conversationForTenant,
  claimChannelInbound,
  channelMessages,
  listChannelConversations,
  channelSyncState,
  setChannelAiPaused,
} from './channel-conversations-repo';
export type { ChannelConversation } from './channel-conversations-repo';

export async function sendChannelText(
  env: Env,
  tenantId: string,
  channel: string,
  conversationId: string,
  text: string,
) {
  const conversation = await conversationForTenant(env.DB, tenantId, channel, conversationId);
  if (!conversation) throw new Error('Conversa não encontrada.');
  if (channel !== 'whatsapp') throw new Error('Transporte deste canal ainda indisponível.');
  const connection = await loadConversationConnection(env.DB, {
    tenantId,
    conversationId,
    channel: 'whatsapp',
    expectedAccountId: conversation.channel_account_id,
    requireConnected: false,
  });
  const whatsapp = connection && whatsappAccountFrom(connection);
  if (!whatsapp) throw new Error('Atendimento indisponível.');
  const accountId = connection.externalAccountId;
  const recipient =
    conversation.wa_contact_bsuid ??
    conversation.wa_contact_phone ??
    conversation.external_contact_id;
  const connected = Boolean(
    connection.status === 'connected' &&
      whatsapp.health_status !== 'disconnected' &&
      (!whatsapp.connection_mode || whatsappContactPhone(recipient) || whatsappBsuid(recipient)),
  );
  const token = connected ? await resolveTenantAccessToken(whatsapp, env) : null;
  await setChannelAiPaused(env.DB, tenantId, channel, conversationId, true);
  let sentId: string | null = null;
  let warning: string | undefined;
  if (connected && token) {
    try {
      sentId = await observeWhatsAppSend(env, whatsapp, () =>
        whatsappTransport.sendText(env, accountId, token, recipient, text),
      );
    } catch {
      warning = 'Mensagem salva no painel, mas o envio pelo WhatsApp falhou.';
    }
    if (!sentId && !warning)
      warning = 'Mensagem salva no painel, mas o WhatsApp não confirmou o envio.';
  } else warning = 'Mensagem salva no painel; esta conta do WhatsApp não está conectada.';
  const messageId = sentId || `human_${crypto.randomUUID()}`;
  await saveHumanChannelOutbound(env.DB, conversation, text, messageId);
  return {
    success: true,
    ai_paused: true,
    channel_sent: Boolean(sentId),
    ...(warning ? { warning } : {}),
  };
}
