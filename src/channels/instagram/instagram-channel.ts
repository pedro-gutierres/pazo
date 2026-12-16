// A peça do Instagram para a parte comum dos canais (contrato em `core/channel-adapter.ts`).
import { decryptEncryptedTenantTokenForEnv } from '../../account';
import type { Env, InstagramInboundJob, InstagramReplyJob } from '../../shared/types';
import type { ChannelAdapter } from '../core/channel-adapter';
import { loadConnection, type ResolvedChannelConnection } from '../core/connection';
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
import {
  ensureInstagramConversation,
  lastInstagramInboundMs,
  setInstagramContact,
} from './instagram-conversations-repo';
import { recordInstagramEcho } from './instagram-echo';
import { recordInstagramInbound } from './instagram-inbound-repo';
import { prepareInstagramMedia } from './instagram-media';
import { sendInstagramFromChat } from './instagram-outbound';
import { getInstagramContact } from './instagram-profile';
import { eraseInstagramUnsent } from './instagram-unsent';

/** Sem chave que funcione, a conta passa a pedir para reconectar. */
async function sendToken(env: Env, { account }: ResolvedChannelConnection) {
  const token = await decryptEncryptedTenantTokenForEnv(account.access_token_enc, env);
  if (!token) await invalidateInstagramCredential(env.DB, account);
  return token;
}

/** Envia um texto; se a Meta recusar a conta, ela passa a pedir para reconectar. */
async function sendText(
  env: Env,
  { account, externalAccountId }: ResolvedChannelConnection,
  token: string,
  contactId: string,
  text: string,
) {
  try {
    return await instagramTransport.sendText(env, externalAccountId, token, contactId, text);
  } catch (error) {
    if (error instanceof InstagramSendError && error.accountError)
      await invalidateInstagramCredential(env.DB, account);
    throw error;
  }
}

export const instagramChannel: ChannelAdapter = {
  async handleEvent(env, job: InstagramInboundJob, loadTenant) {
    if (job.unsent) await eraseInstagramUnsent(env, job);
    else if (job.echo) await recordInstagramEcho(env, job, loadTenant);
    else return false;
    return true;
  },

  async inboundConnection(db, job: InstagramInboundJob) {
    const connection = await loadConnection(db, {
      tenantId: job.tenantId,
      channelAccountId: job.channelAccountId,
      channel: 'instagram',
      expectedVersion: job.connectionVersion,
    });
    return connection && instagramConnectionMatches(connection.account, job, job.externalAccountId)
      ? connection
      : null;
  },

  async openConversation(env, { account }, job: InstagramInboundJob) {
    const conversation = await ensureInstagramConversation(env.DB, job);
    if (!conversation || conversation.contact_name) return conversation;
    const token = await decryptEncryptedTenantTokenForEnv(account.access_token_enc, env);
    const contact = token
      ? await getInstagramContact(token, job.externalContactId, job.externalAccountId)
      : null;
    await setInstagramContact(
      env.DB,
      conversation,
      contact?.name ?? null,
      contact?.username ?? null,
    );
    return conversation;
  },

  inboundMediaType: (job: InstagramInboundJob) => job.attachments[0]?.type,

  recordInbound: (db, { connection, conversation }, job: InstagramInboundJob, message) =>
    recordInstagramInbound(
      db,
      conversation,
      job,
      message.body,
      message.scheduledFor,
      message.canOperate && Date.now() - job.timestampMs < instagramWindowMs,
      connection.aiVersion,
    ),

  prepareMedia: (env, { tenant, connection }, job: InstagramInboundJob, messageId, body) =>
    prepareInstagramMedia(env, tenant, job, messageId, body, () =>
      decryptEncryptedTenantTokenForEnv(connection.account.access_token_enc, env),
    ),

  replyJob: (source, _conversation, job: InstagramInboundJob): InstagramReplyJob => ({
    ...source,
    channel: 'instagram',
    externalAccountId: job.externalAccountId,
    externalContactId: job.externalContactId,
  }),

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

  replyToken: sendToken,

  sendReply: (env, { connection, conversation, token, text }) =>
    sendText(env, connection, token, conversation.external_contact_id, text),

  async sendNotice(env, connection, conversation, text) {
    const token = await sendToken(env, connection);
    if (!token) return null;
    const sent: { id: string; text: string }[] = [];
    for (const part of splitInstagramText(text)) {
      const id = await sendText(env, connection, token, conversation.external_contact_id, part);
      if (!id) throw new Error('Instagram não confirmou o envio.');
      sent.push({ id, text: part });
    }
    return sent;
  },

  sendFromChat: sendInstagramFromChat,
};
