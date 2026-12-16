// Mensagens recebidas de qualquer canal: leitura, mídia e pendentes de resposta.
import type { ChannelReplyJob } from '../../shared/types';
import type { StoredMedia } from './channel-conversations-repo';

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
export function unansweredByBusinessApp(messageId: number, providerAt: number) {
  return `NOT EXISTS(SELECT 1 FROM messages echo WHERE echo.conversation_id=c.id
    AND echo.tenant_id=c.tenant_id AND echo.channel=c.channel AND echo.channel_account_id=c.channel_account_id
    AND echo.message_origin='business_app' AND echo.direction='out'
    AND (echo.reply_to_external_id=?${messageId} OR (echo.reply_to_external_id IS NULL
      AND julianday(echo.created_at)>julianday(?${providerAt}))))`;
}

export function readInboundMessage(
  db: D1Database,
  conversationId: string,
  externalMessageId: string,
) {
  return db
    .prepare(
      `SELECT ${inboundColumns} FROM messages WHERE conversation_id=?1 AND external_message_id=?2`,
    )
    .bind(conversationId, externalMessageId)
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

/** Mídia de uma mensagem já guardada, com o texto final (o áudio entra transcrito). */
export interface PreparedMedia {
  body: string | null;
  key?: string;
  mime?: string;
  type?: string;
  audioUnavailable?: boolean;
  extras?: StoredMedia[];
}

export async function completeMedia(
  db: D1Database,
  messageId: number,
  lease: string,
  media: PreparedMedia,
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
