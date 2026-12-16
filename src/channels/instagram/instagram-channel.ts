// A peça do Instagram para a parte comum dos canais (contrato em `core/channel-adapter.ts`).
import { decryptEncryptedTenantTokenForEnv } from '../../account';
import type { ChannelAdapter } from '../core/channel-adapter';
import { instagramTransport, splitInstagramText } from './instagram';
import { sendInstagramFromChat } from './instagram-outbound';

export const instagramChannel: ChannelAdapter = {
  async sendNotice(env, { account, externalAccountId }, conversation, text) {
    const token = await decryptEncryptedTenantTokenForEnv(account.access_token_enc, env);
    if (!token) return null;
    const sent: { id: string; text: string }[] = [];
    for (const part of splitInstagramText(text)) {
      const id = await instagramTransport.sendText(
        env,
        externalAccountId,
        token,
        conversation.external_contact_id,
        part,
      );
      if (!id) throw new Error('Instagram não confirmou o envio.');
      sent.push({ id, text: part });
    }
    return sent;
  },

  sendFromChat: sendInstagramFromChat,
};
