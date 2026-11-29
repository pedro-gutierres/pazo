import type { Env } from '../../shared/types';
import { observeWhatsAppSend } from '../whatsapp/whatsapp-health';
import { whatsappTransport } from './transport';
import { whatsappBsuid, whatsappContactPhone } from '../whatsapp/whatsapp-address';
import { getTenantById, isConfiguredPhoneNumberId } from '../../db';
import { resolveTenantAccessToken } from '../../account/auth';
import { jsonResponse } from '../../shared/http';

import {
  conversationForTenant,
  channelMessages,
  listChannelConversations,
  channelSyncState,
  setChannelAiPaused,
  clearChannelConversation,
  channelAccountExternalId,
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
  clearChannelConversation,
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
  const tenant = await getTenantById(env.DB, tenantId);
  if (!tenant || tenant.active !== 1) throw new Error('Atendimento indisponível.');
  const accountId = await channelAccountExternalId(
    env.DB,
    tenantId,
    conversation.channel_account_id,
  );
  const recipient =
    conversation.wa_contact_bsuid ??
    conversation.wa_contact_phone ??
    conversation.external_contact_id;
  const connected = Boolean(
    accountId &&
      isConfiguredPhoneNumberId(accountId) &&
      accountId === tenant.phone_number_id &&
      tenant.wa_health_status !== 'disconnected' &&
      (!tenant.wa_connection_mode || whatsappContactPhone(recipient) || whatsappBsuid(recipient)),
  );
  const token = connected ? await resolveTenantAccessToken(tenant, env) : null;
  await setChannelAiPaused(env.DB, tenantId, channel, conversationId, true);
  let sentId: string | null = null;
  let warning: string | undefined;
  if (connected && token) {
    try {
      sentId = await observeWhatsAppSend(env, tenant, () =>
        whatsappTransport.sendText(env, accountId!, token, recipient, text),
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
    whatsapp_sent: Boolean(sentId),
    ...(warning ? { warning } : {}),
  };
}

export { handleChannelConversationApi } from '../../routes/conversations';
