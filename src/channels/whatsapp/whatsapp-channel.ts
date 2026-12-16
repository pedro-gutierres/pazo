// A peça do WhatsApp para a parte comum dos canais (contrato em `core/channel-adapter.ts`).
import { resolveTenantAccessToken } from '../../account';
import type { WhatsAppReplyJob } from '../../shared/types';
import type { ChannelAdapter } from '../core/channel-adapter';
import { whatsappTransport } from './whatsapp';
import { whatsappAccountFrom } from './whatsapp-accounts-repo';
import { canReachRecipient, conversationRecipient } from './whatsapp-address';
import { observeWhatsAppSend } from './whatsapp-health';
import { sendWhatsAppFromChat } from './whatsapp-manual-send';

export const whatsappChannel: ChannelAdapter = {
  replyMatches(connection, conversation, job: WhatsAppReplyJob) {
    return (
      conversation.external_contact_id === job.from &&
      connection.externalAccountId === job.phoneNumberId &&
      connection.account.health_status !== 'disconnected'
    );
  },

  replyToken: (env, connection) => resolveTenantAccessToken(whatsappAccountFrom(connection), env),

  async sendReply(env, { connection, conversation, token, text, voice }) {
    const whatsapp = whatsappAccountFrom(connection);
    if (!whatsapp) return null;
    const recipient = conversationRecipient(conversation);
    const accountId = connection.externalAccountId;
    return observeWhatsAppSend(env, whatsapp, () =>
      voice
        ? whatsappTransport.sendAudio(env, accountId, token, recipient, voice)
        : whatsappTransport.sendText(env, accountId, token, recipient, text),
    );
  },

  async sendNotice(env, connection, conversation, text) {
    const whatsapp = whatsappAccountFrom(connection);
    const recipient = conversationRecipient(conversation);
    if (!whatsapp || !canReachRecipient(whatsapp, recipient)) return null;
    const token = await resolveTenantAccessToken(whatsapp, env);
    if (!token) return null;
    const id = await observeWhatsAppSend(env, whatsapp, () =>
      whatsappTransport.sendText(env, connection.externalAccountId, token, recipient, text),
    );
    if (!id) throw new Error('WhatsApp não confirmou o envio.');
    return [{ id, text }];
  },

  sendFromChat: sendWhatsAppFromChat,
};
