import type { ReplyRun } from '../../channels';
import type { ChannelReplyJob } from '../../shared/types';

export async function returningCustomerProfile(
  db: D1Database,
  tenantId: string,
  conversationId: string,
) {
  const row = await db
    .prepare(`SELECT ct.name AS contact_name,
    (SELECT json_group_array(t.name) FROM conversation_tags x JOIN crm_tags t ON t.id=x.tag_id AND t.tenant_id=x.tenant_id
      WHERE x.tenant_id=c.tenant_id AND x.conversation_id=c.id) AS tags,
    (SELECT json_object('service',a.service_name,'at',a.scheduled_at) FROM appointments a
      WHERE a.tenant_id=c.tenant_id AND a.status='completed'
      AND (a.origin_conversation_id=c.id OR (c.channel='whatsapp' AND a.contact_phone=c.external_contact_id))
      ORDER BY a.scheduled_at DESC,a.id DESC LIMIT 1) AS last_booking
    FROM conversations c LEFT JOIN contacts ct ON ct.id=c.contact_id
    WHERE c.id=?2 AND c.tenant_id=?1 AND c.returning_customer=1`)
    .bind(tenantId, conversationId)
    .first<{ contact_name: string | null; tags: string; last_booking: string | null }>();
  if (!row) return;
  return {
    name: row.contact_name,
    tags: JSON.parse(row.tags),
    lastBooking: row.last_booking ? JSON.parse(row.last_booking) : null,
  };
}

export async function conversationVoice(
  db: D1Database,
  job: ChannelReplyJob,
  run: ReplyRun,
  choose: () => Promise<string>,
) {
  const read = () =>
    db
      .prepare('SELECT attendance_voice FROM conversations WHERE tenant_id=?1 AND id=?2')
      .bind(job.tenantId, job.conversationId)
      .first<string>('attendance_voice');
  const existing = await read();
  if (existing) return existing;
  const choice = await choose();
  const saved = await db
    .prepare(`UPDATE conversations SET attendance_voice=?3
      WHERE tenant_id=?1 AND id=?2 AND attendance_voice IS NULL AND last_inbound_msg_id=?4
        AND reply_epoch=?5 AND ai_paused=0 AND reply_scheduled_for IS NOT NULL
        AND EXISTS(SELECT 1 FROM channel_reply_runs WHERE conversation_id=?2 AND trigger_message_id=?4
          AND lease_token=?6 AND terminal=0)`)
    .bind(
      job.tenantId,
      job.conversationId,
      choice,
      job.triggerMessageId,
      run.reply_epoch,
      run.lease_token,
    )
    .run();
  return saved.meta.changes ? choice : read();
}
