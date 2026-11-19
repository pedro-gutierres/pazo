import type { Env } from './types';
import { whatsappTransport } from './channel-transport';
import { canStillOperate } from './access';
import { getTenantById, isConfiguredPhoneNumberId } from './db';
import { resolveTenantAccessToken } from './auth';
import { jsonResponse } from './http';

import { conversationForTenant,
  channelMessages, listChannelConversations, channelSyncState, setChannelAiPaused,
  clearChannelConversation, channelAccountExternalId, saveHumanChannelOutbound } from './repositories/channel-conversations';
export { ensureChannelAccount, ensureConversation, conversationForTenant, claimChannelInbound,
  channelMessages, listChannelConversations, channelSyncState, setChannelAiPaused,
  clearChannelConversation } from './repositories/channel-conversations';
export type { ChannelConversation } from './repositories/channel-conversations';

export async function sendChannelText(env: Env, tenantId: string, channel: string, conversationId: string, text: string) {
  const conversation = await conversationForTenant(env.DB,tenantId,channel,conversationId);
  if (!conversation) throw new Error('Conversa não encontrada.');
  if (channel !== 'whatsapp') throw new Error('Transporte deste canal ainda indisponível.');
  const tenant = await getTenantById(env.DB,tenantId);
  if (!tenant || !await canStillOperate(env,tenantId)) throw new Error('Atendimento indisponível.');
  const accountId = await channelAccountExternalId(env.DB, tenantId, conversation.channel_account_id);
  const connected = Boolean(accountId && isConfiguredPhoneNumberId(accountId)
    && accountId === tenant.phone_number_id);
  const token = connected ? await resolveTenantAccessToken(tenant,env) : null;
  let sentId: string | null = null;
  let warning: string | undefined;
  if (connected && token) {
    try { sentId = await whatsappTransport.sendText(env,accountId!,token,conversation.external_contact_id,text); }
    catch { warning = 'Mensagem salva no painel, mas o envio pelo WhatsApp falhou.'; }
    if (!sentId && !warning) warning = 'Mensagem salva no painel, mas o WhatsApp não confirmou o envio.';
  } else warning = 'Mensagem salva no painel; esta conta do WhatsApp não está conectada.';
  const messageId = sentId || `human_${crypto.randomUUID()}`;
  await saveHumanChannelOutbound(env.DB, conversation, text, messageId);
  await setChannelAiPaused(env.DB,tenantId,channel,conversationId,true);
  return { success:true, ai_paused:true, whatsapp_sent:Boolean(sentId),...(warning?{warning}:{}) };
}

export { handleChannelConversationApi } from './routes/conversations';
