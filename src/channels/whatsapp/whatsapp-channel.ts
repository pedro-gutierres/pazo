// A peça do WhatsApp para a parte comum dos canais (contrato em `core/channel-adapter.ts`).
import { resolveTenantAccessToken } from '../../account';
import type { ChannelAdapter } from '../core/channel-adapter';
import { whatsappTransport } from './whatsapp';
import { whatsappAccountFrom } from './whatsapp-accounts-repo';
import { canReachRecipient, conversationRecipient } from './whatsapp-address';
import { observeWhatsAppSend } from './whatsapp-health';
import { sendWhatsAppFromChat } from './whatsapp-manual-send';

export const whatsappChannel: ChannelAdapter = {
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
