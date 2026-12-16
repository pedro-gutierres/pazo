// A peça do Instagram para a parte comum dos canais (contrato em `core/channel-adapter.ts`).
import { decryptEncryptedTenantTokenForEnv } from '../../account';
import type { InstagramReplyJob } from '../../shared/types';
import type { ChannelAdapter } from '../core/channel-adapter';
import {
  InstagramSendError,
  instagramTransport,
  instagramWindowMs,
  splitInstagramText,
} from './instagram';
import {
  instagramConnectionMatches,
  invalidateInstagramCredential,
} from './instagram-accounts-repo';
import { lastInstagramInboundMs } from './instagram-conversations-repo';
import { sendInstagramFromChat } from './instagram-outbound';

export const instagramChannel: ChannelAdapter = {
  replyMatches({ account }, conversation, job: InstagramReplyJob) {
    return (
      conversation.external_contact_id === job.externalContactId &&
      instagramConnectionMatches(account, job, job.externalAccountId)
    );
  },

  async replyWindowOpen(db, { conversationId, tenantId }) {
    const lastInbound = await lastInstagramInboundMs(db, conversationId, tenantId);
    return Date.now() - lastInbound < instagramWindowMs;
  },

  async replyToken(env, { account }) {
    const token = await decryptEncryptedTenantTokenForEnv(account.access_token_enc, env);
    if (!token) await invalidateInstagramCredential(env.DB, account);
    return token;
  },

  async sendReply(env, { connection, conversation, token, text }) {
    try {
      return await instagramTransport.sendText(
        env,
        connection.externalAccountId,
        token,
        conversation.external_contact_id,
        text,
      );
    } catch (error) {
      if (error instanceof InstagramSendError && error.accountError)
        await invalidateInstagramCredential(env.DB, connection.account);
      throw error;
    }
  },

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
