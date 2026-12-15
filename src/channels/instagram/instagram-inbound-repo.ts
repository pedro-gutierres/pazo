import { captureInboundTrackingStatement } from '../../crm';
import type { InstagramInboundJob } from '../../shared/types';
import type { ChannelConversation } from '../core/channel-conversations-repo';
import { readInboundMessage, unansweredByBusinessApp } from '../core/inbound-messages-repo';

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
  return readInboundMessage(db, conversation.id, job.externalMessageId);
}
