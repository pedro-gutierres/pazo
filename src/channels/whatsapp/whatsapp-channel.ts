// A peça do WhatsApp para a parte comum dos canais (contrato em `core/channel-adapter.ts`).
import { resolveTenantAccessToken } from '../../account';
import { logInfo } from '../../shared/log';
import type { InboundJob, WhatsAppReplyJob } from '../../shared/types';
import type { ChannelAdapter, InboundContext } from '../core/channel-adapter';
import { loadConnection, resolveInboundConnection } from '../core/connection';
import { claimInboundIndicator } from '../core/inbound-timing-repo';
import { sendTypingIndicator, whatsappTransport } from './whatsapp';
import { whatsappAccountFrom } from './whatsapp-accounts-repo';
import { canReachRecipient, conversationRecipient } from './whatsapp-address';
import { ensureWhatsAppConversation } from './whatsapp-conversations-repo';
import { observeWhatsAppSend, recordWhatsAppHealth } from './whatsapp-health';
import { recordWhatsAppInbound } from './whatsapp-inbound-repo';
import { sendWhatsAppFromChat } from './whatsapp-manual-send';
import { prepareWhatsAppMedia } from './whatsapp-media';

const logTyping = (tenantId: string, conversationId: string, success: boolean) =>
  logInfo('WHATSAPP_TYPING_INDICATOR', {
    tenant_id: tenantId,
    conversation_id: conversationId,
    channel: 'whatsapp',
    details: { success },
  });

/** Job antigo, sem a conexão, ainda é reconhecido pelo número. */
function findConnection(db: D1Database, job: InboundJob) {
  if (job.channelAccountId === undefined)
    return resolveInboundConnection(db, {
      channel: 'whatsapp',
      externalAccountId: job.phoneNumberId,
      wabaId: job.wabaId,
    });
  if (!job.tenantId) return null;
  return loadConnection(db, {
    tenantId: job.tenantId,
    channelAccountId: job.channelAccountId,
    channel: 'whatsapp',
    expectedVersion: job.connectionVersion,
  });
}

export const whatsappChannel: ChannelAdapter = {
  async inboundConnection(db, job: InboundJob) {
    const connection = await findConnection(db, job);
    if (!connection || connection.externalAccountId !== job.phoneNumberId) return null;
    const { waba_id, health_status, connection_mode, connected_at } = connection.account;
    if (health_status === 'disconnected') return null;
    if (job.wabaId && waba_id && waba_id !== job.wabaId) return null;
    // Número conectado pelo cadastro da Meta: só mensagens da própria WABA e de depois da conexão.
    if (connection_mode) {
      if (job.wabaId && job.wabaId !== waba_id) return null;
      const connectedAt = connected_at ? Math.floor(Date.parse(connected_at) / 1000) : null;
      if (job.timestamp && connectedAt !== null && job.timestamp < connectedAt) return null;
    }
    return connection;
  },

  openConversation: (env, connection, job: InboundJob) =>
    ensureWhatsAppConversation(env.DB, connection.tenantId, job.phoneNumberId, {
      address: job.from,
      bsuid: job.fromUserId,
      name: job.contactName,
      username: job.contactUsername,
    }),

  inboundMediaType: (job: InboundJob) => job.type,

  recordInbound: (db, { connection, conversation }, job: InboundJob, message) =>
    recordWhatsAppInbound(
      db,
      conversation,
      job,
      message.body,
      message.scheduledFor,
      message.canOperate,
      connection.aiVersion,
      connection.connectionVersion,
    ),

  async showTyping(
    env,
    { tenant, connection, conversation }: InboundContext,
    job: InboundJob,
    messageId,
  ) {
    if (tenant.account_settings[connection.channelAccountId]?.typing_indicator !== true) return;
    try {
      if (!(await claimInboundIndicator(env.DB, tenant.id, conversation.id, messageId))) return;
      const token = await resolveTenantAccessToken(whatsappAccountFrom(connection), env);
      const success = token
        ? await sendTypingIndicator(env, job.phoneNumberId, token, job.waMessageId)
        : false;
      logTyping(tenant.id, conversation.id, success);
    } catch {
      logTyping(tenant.id, conversation.id, false);
    }
  },

  async inboundRecorded(env, connection) {
    const whatsapp = whatsappAccountFrom(connection);
    if (whatsapp?.health_status === 'unknown') await recordWhatsAppHealth(env, whatsapp, 'inbound');
  },

  prepareMedia: (env, { tenant, connection }, job: InboundJob, messageId, body) =>
    prepareWhatsAppMedia(env, tenant, connection, job, messageId, body),

  replyJob: (source, conversation, job: InboundJob): WhatsAppReplyJob => ({
    ...source,
    channel: 'whatsapp',
    phoneNumberId: job.phoneNumberId,
    from: conversation.external_contact_id,
    contactName: job.contactName,
  }),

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
