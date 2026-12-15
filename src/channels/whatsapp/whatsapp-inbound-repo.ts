import { updateContactNameStatement } from '../../contacts';
import { captureInboundTrackingStatement, explicitFollowupOptOut } from '../../crm';
import type { InboundJob } from '../../shared/types';
import type { ChannelConversation } from '../core/channel-conversations-repo';
import { readInboundMessage, unansweredByBusinessApp } from '../core/inbound-messages-repo';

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
  return readInboundMessage(db, conversation.id, job.waMessageId);
}
