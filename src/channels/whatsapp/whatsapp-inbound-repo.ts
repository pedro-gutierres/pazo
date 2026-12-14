import { updateContactNameStatement } from '../../contacts';
import { captureInboundTrackingStatement, explicitFollowupOptOut } from '../../crm';
import type { ChannelReplyJob, InboundJob, InstagramInboundJob } from '../../shared/types';
import type { ChannelConversation, StoredMedia } from '../core/channel-conversations-repo';

const MEDIA_LEASE_MS = 120_000;

export type InboundRow = {
  id: number;
  body: string | null;
  status: string;
  media_key: string | null;
  media_mime: string | null;
  media_type: string | null;
  audio_unavailable: number;
  inbound_image_count: number;
  media_prepared: number;
  created_at: string;
  ingested_at: number;
  provider_received_at: string | null;
};

const inboundColumns =
  'id,body,status,media_key,media_mime,media_type,audio_unavailable,inbound_image_count,media_prepared,created_at,provider_received_at,ingested_at';

// O eco pode chegar antes do evento original. Só usamos a hora se não há referência explícita.
function unansweredByBusinessApp(messageId: number, providerAt: number) {
  return `NOT EXISTS(SELECT 1 FROM messages echo WHERE echo.conversation_id=c.id
    AND echo.tenant_id=c.tenant_id AND echo.channel=c.channel AND echo.channel_account_id=c.channel_account_id
    AND echo.message_origin='business_app' AND echo.direction='out'
    AND (echo.reply_to_external_id=?${messageId} OR (echo.reply_to_external_id IS NULL
      AND julianday(echo.created_at)>julianday(?${providerAt}))))`;
}

export async function recordWhatsAppInbound(
  db: D1Database,
  conversation: ChannelConversation,
  job: InboundJob,
  body: string | null,
  scheduledFor: number,
  eligible: boolean,
  activationVersion: number,
  connectionVersion?: number,
) {
  const now = Date.now();
  const occurredAt = new Date(
    job.timestamp ? Math.min(job.timestamp * 1000, now) : now,
  ).toISOString();
  const providerAt =
    job.timestamp &&
    Number.isSafeInteger(job.timestamp) &&
    job.timestamp > 0 &&
    job.timestamp * 1000 <= now
      ? new Date(job.timestamp * 1000).toISOString()
      : null;
  const expectedVersion = job.connectionVersion ?? connectionVersion ?? null;
  await db.batch([
    db
      .prepare(`INSERT OR IGNORE INTO messages
      (tenant_id,channel,channel_account_id,conversation_id,external_contact_id,contact_name,
        direction,external_message_id,body,status,media_prepared,provider_received_at,followup_stop_requested,created_at,inbound_image_count,ingested_at)
      SELECT c.tenant_id,'whatsapp',c.channel_account_id,c.id,c.external_contact_id,?2,
        'in',?3,?4,CASE WHEN ?5=1 AND c.ai_paused=0 AND a.ai_enabled=1 AND a.ai_version=?10
          AND ${unansweredByBusinessApp(3, 8)}
          THEN 'received' ELSE 'answered' END,?6,?8,?9,?11,?12,?13
      FROM conversations c JOIN tenants t ON t.id=c.tenant_id
        JOIN channel_accounts a ON a.id=c.channel_account_id AND a.tenant_id=c.tenant_id
      WHERE c.id=?1 AND t.active=1 AND a.channel='whatsapp' AND a.status='connected'
        AND a.external_account_id=?7 AND a.id=?14
        AND (?15 IS NULL OR a.connection_version=?15)`)
      .bind(
        conversation.id,
        job.contactName ?? null,
        job.waMessageId,
        body,
        eligible ? 1 : 0,
        job.mediaId ? 0 : 1,
        job.phoneNumberId,
        providerAt,
        explicitFollowupOptOut(job.text) ? 1 : 0,
        activationVersion,
        occurredAt,
        Number(job.type === 'image'),
        now,
        conversation.channel_account_id,
        expectedVersion,
      ),
    await captureInboundTrackingStatement(
      db,
      conversation,
      job.waMessageId,
      occurredAt,
      job.type === 'text' ? job.text : null,
      job.referral,
    ),
    db
      .prepare(`UPDATE conversations SET
      last_inbound_msg_id=(SELECT id FROM messages WHERE conversation_id=?1 AND external_message_id=?2),
      reply_scheduled_for=?3
      WHERE id=?1 AND ai_paused=0 AND ?6=1 AND EXISTS (SELECT 1 FROM messages WHERE conversation_id=?1 AND external_message_id=?2
        AND status='received' AND id>COALESCE(conversations.last_inbound_msg_id,0))
        AND EXISTS (SELECT 1 FROM channel_accounts a JOIN tenants t ON t.id=a.tenant_id AND t.active=1
          WHERE a.id=conversations.channel_account_id AND a.status='connected'
            AND a.ai_enabled=1 AND a.ai_version=?5
            AND (?4 IS NULL OR a.connection_version=?4))`)
      .bind(
        conversation.id,
        job.waMessageId,
        scheduledFor,
        expectedVersion,
        activationVersion,
        eligible ? 1 : 0,
      ),
    ...(job.contactName && conversation.contact_id
      ? [
          updateContactNameStatement(
            db,
            conversation.tenant_id,
            conversation.contact_id,
            job.contactName,
            false,
          ),
        ]
      : []),
  ]);
  return db
    .prepare(
      `SELECT ${inboundColumns} FROM messages WHERE conversation_id=?1 AND external_message_id=?2`,
    )
    .bind(conversation.id, job.waMessageId)
    .first<InboundRow>();
}

export async function recordInstagramInbound(
  db: D1Database,
  conversation: ChannelConversation,
  job: InstagramInboundJob,
  body: string | null,
  scheduledFor: number,
  eligible: boolean,
  activationVersion: number,
) {
  const providerAt = new Date(Math.min(job.timestampMs, Date.now())).toISOString();
  const referral = job.referral && { source_id: job.referral.adId, headline: job.referral.title };
  await db.batch([
    db
      .prepare(`INSERT OR IGNORE INTO messages
      (tenant_id,channel,channel_account_id,conversation_id,external_contact_id,contact_name,direction,
        external_message_id,body,status,media_prepared,provider_received_at,inbound_image_count,ingested_at)
      SELECT c.tenant_id,c.channel,c.channel_account_id,c.id,c.external_contact_id,ct.name,'in',?2,?3,
        CASE WHEN ?4=1 AND c.ai_paused=0 AND a.ai_enabled=1 AND a.ai_version=?10
          AND ${unansweredByBusinessApp(2, 6)}
          THEN 'received' ELSE 'answered' END,?5,?6,?11,?12
        FROM conversations c JOIN tenants t ON t.id=c.tenant_id JOIN channel_accounts a ON a.id=c.channel_account_id
        LEFT JOIN contacts ct ON ct.id=c.contact_id
        WHERE c.id=?1 AND t.active=1 AND a.id=?7 AND a.tenant_id=?8 AND a.channel='instagram'
          AND a.status='connected' AND a.connection_version=?9`)
      .bind(
        conversation.id,
        job.externalMessageId,
        body,
        Number(eligible),
        Number(!job.attachments.length),
        providerAt,
        job.channelAccountId,
        job.tenantId,
        job.connectionVersion,
        activationVersion,
        job.attachments.filter((item) => item.type === 'image').length,
        Date.now(),
      ),
    await captureInboundTrackingStatement(
      db,
      conversation,
      job.externalMessageId,
      providerAt,
      job.text,
      referral,
    ),
    db
      .prepare(`UPDATE conversations SET
      last_inbound_msg_id=(SELECT id FROM messages WHERE conversation_id=?1 AND external_message_id=?2),
      reply_scheduled_for=?3,updated_at=datetime('now')
      WHERE id=?1 AND ai_paused=0 AND ?6=1 AND EXISTS (SELECT 1 FROM messages WHERE conversation_id=?1 AND external_message_id=?2
        AND status='received' AND id>COALESCE(conversations.last_inbound_msg_id,0))
        AND EXISTS (SELECT 1 FROM channel_accounts a JOIN tenants t ON t.id=a.tenant_id AND t.active=1
          WHERE a.id=conversations.channel_account_id
          AND a.status='connected' AND a.connection_version=?4 AND a.ai_enabled=1 AND a.ai_version=?5)`)
      .bind(
        conversation.id,
        job.externalMessageId,
        scheduledFor,
        job.connectionVersion,
        activationVersion,
        Number(eligible),
      ),
  ]);
  return db
    .prepare(
      `SELECT ${inboundColumns} FROM messages WHERE conversation_id=?1 AND external_message_id=?2`,
    )
    .bind(conversation.id, job.externalMessageId)
    .first<InboundRow>();
}

export async function claimMedia(db: D1Database, messageId: number) {
  const now = Date.now(),
    lease = crypto.randomUUID();
  const result = await db
    .prepare(`UPDATE messages SET media_lease_token=?2,media_lease_until=?3
    WHERE id=?1 AND media_prepared=0 AND COALESCE(media_lease_until,0)<=?4`)
    .bind(messageId, lease, now + MEDIA_LEASE_MS, now)
    .run();
  return result.meta.changes ? lease : null;
}

export function releaseMedia(db: D1Database, messageId: number, lease: string) {
  return db
    .prepare(`UPDATE messages SET media_lease_until=NULL,media_lease_token=NULL
    WHERE id=?1 AND media_lease_token=?2`)
    .bind(messageId, lease)
    .run();
}

export async function completeMedia(
  db: D1Database,
  messageId: number,
  lease: string,
  media: {
    body: string | null;
    key?: string;
    mime?: string;
    type?: string;
    audioUnavailable?: boolean;
    extras?: StoredMedia[];
  },
) {
  await db.batch([
    ...(media.extras || []).map((file) =>
      db
        .prepare(`INSERT OR IGNORE INTO message_attachments(message_id,position,media_key,media_mime,media_type)
      SELECT id,?3,?4,?5,?6 FROM messages WHERE id=?1 AND media_lease_token=?2`)
        .bind(messageId, lease, file.position ?? 0, file.key, file.mime, file.type),
    ),
    db
      .prepare(`UPDATE messages SET body=?3,media_key=?4,media_mime=?5,media_type=?6,audio_unavailable=?7,media_prepared=1,
      media_lease_token=NULL,media_lease_until=NULL WHERE id=?1 AND media_lease_token=?2`)
      .bind(
        messageId,
        lease,
        media.body,
        media.key ?? null,
        media.mime ?? null,
        media.type ?? null,
        Number(media.audioUnavailable === true),
      ),
  ]);
}

export async function pendingReplyMessages(db: D1Database, job: ChannelReplyJob) {
  const { results } = await db
    .prepare(`SELECT ${inboundColumns} FROM messages
    WHERE tenant_id=?1 AND conversation_id=?2 AND id<=?3 AND direction='in' AND status='received'
    ORDER BY id ASC`)
    .bind(job.tenantId, job.conversationId, job.triggerMessageId)
    .all<InboundRow>();
  return results;
}

export async function pendingReplyImages(db: D1Database, job: ChannelReplyJob) {
  const { results } = await db
    .prepare(`WITH inbound AS MATERIALIZED (
      SELECT id,media_type,media_key,media_mime FROM messages
      WHERE tenant_id=?1 AND conversation_id=?2 AND id<=?3 AND direction='in' AND status='received'
    )
    SELECT id AS message_id,-1 AS position,media_key,media_mime FROM inbound
      WHERE media_type='image' AND media_key IS NOT NULL
    UNION ALL
    SELECT m.id,a.position,a.media_key,a.media_mime FROM inbound m JOIN message_attachments a ON a.message_id=m.id
      WHERE a.media_type='image'
    ORDER BY message_id DESC,position DESC`)
    .bind(job.tenantId, job.conversationId, job.triggerMessageId)
    .all<{ message_id: number; position: number; media_key: string; media_mime: string | null }>();
  return results;
}
