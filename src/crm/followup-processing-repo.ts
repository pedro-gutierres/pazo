import type { FollowupJob } from './followup-contract';
import { enqueueFollowup, type planFollowup } from './followup-repo';

type PlannedFollowup = Awaited<ReturnType<typeof planFollowup>>;

export function claimFollowupJob(
  db: D1Database,
  id: string,
  leaseToken: string,
  leaseUntil: number,
  now: number,
) {
  return db
    .prepare(`UPDATE followup_jobs SET status='processing',lease_token=?2,lease_until=?3,updated_at=?4
    WHERE id=?1 AND status IN ('pending','processing') AND sending_at IS NULL AND stop_after_send=0
      AND next_attempt_at<=?4 AND lease_until<=?4
    RETURNING *`)
    .bind(id, leaseToken, leaseUntil, now)
    .first<FollowupJob>();
}

function settleFollowupStatement(
  db: D1Database,
  job: FollowupJob,
  now: number,
  outcome: 'pending' | 'failed' | 'canceled',
  reason?: string,
  due = now,
) {
  return db
    .prepare(`UPDATE followup_jobs SET
    status=CASE WHEN stop_after_send=1 AND ?3='pending' THEN 'canceled' ELSE ?3 END,
    last_error=CASE WHEN ?3='canceled' THEN last_error ELSE ?4 END,
    cancel_reason=CASE WHEN ?3='canceled' THEN ?4 ELSE cancel_reason END,
    next_attempt_at=?6,updated_at=?5,lease_token=NULL,lease_until=0,sending_at=NULL
    WHERE id=?1 AND lease_token=?2 AND status='processing'`)
    .bind(job.id, job.lease_token, outcome, reason ?? null, now, due);
}

export async function settleFollowupJob(
  db: D1Database,
  job: FollowupJob,
  now: number,
  outcome: 'pending' | 'failed' | 'canceled',
  reason?: string,
  due = now,
) {
  await settleFollowupStatement(db, job, now, outcome, reason, due).run();
}

export async function cancelExpiredFollowupAndEnqueueNext(
  db: D1Database,
  job: FollowupJob,
  planned: PlannedFollowup,
  now: number,
) {
  await db.batch([
    settleFollowupStatement(db, job, now, 'canceled', 'outside_24h_window'),
    enqueueFollowup(db, job.tenant_id, job.conversation_id, job.cycle_anchor_msg_id, planned, now, {
      after: job.step_position,
      jobId: job.id,
    }),
  ]);
}

export async function recordSentFollowupAndEnqueueNext(
  db: D1Database,
  job: FollowupJob,
  msgId: string,
  body: string,
  planned: PlannedFollowup,
  now: number,
) {
  await db.batch([
    db
      .prepare(`INSERT OR IGNORE INTO messages
      (tenant_id,channel,channel_account_id,conversation_id,external_contact_id,direction,external_message_id,wa_message_id,body,status)
      SELECT c.tenant_id,c.channel,c.channel_account_id,c.id,c.external_contact_id,'out',?3,?3,?4,'followup'
      FROM followup_jobs j JOIN conversations c ON c.id=j.conversation_id AND c.tenant_id=j.tenant_id
      WHERE j.id=?1 AND j.lease_token=?2 AND j.status='processing' AND j.sending_at IS NOT NULL`)
      .bind(job.id, job.lease_token, msgId, body),
    db
      .prepare(`UPDATE followup_jobs SET status='sent',sent_message_id=?3,updated_at=?4,lease_token=NULL,lease_until=0
      WHERE id=?1 AND lease_token=?2 AND status='processing' AND sending_at IS NOT NULL`)
      .bind(job.id, job.lease_token, msgId, now),
    enqueueFollowup(db, job.tenant_id, job.conversation_id, job.cycle_anchor_msg_id, planned, now, {
      after: job.step_position,
      jobId: job.id,
    }),
  ]);
}

export async function listFollowupConversationHistory(
  db: D1Database,
  tenantId: string,
  conversationId: string,
) {
  const { results } = await db
    .prepare(`SELECT direction,substr(body,1,2000) AS body FROM messages
      WHERE tenant_id=?1 AND conversation_id=?2 AND body IS NOT NULL ORDER BY id DESC LIMIT 8`)
    .bind(tenantId, conversationId)
    .all<{ direction: string; body: string }>();
  return results;
}

export async function saveContextualFollowupAndCompleteUsage(
  db: D1Database,
  job: FollowupJob,
  text: string,
  tenantId: string,
  usageKey: string,
) {
  await db.batch([
    db
      .prepare(
        "UPDATE followup_jobs SET rendered_body=?3 WHERE id=?1 AND lease_token=?2 AND status='processing'",
      )
      .bind(job.id, job.lease_token, text),
    db
      .prepare(
        "UPDATE plan_usage SET status='completed' WHERE tenant_id=?1 AND metric='responses' AND request_id=?2 AND status='reserved'",
      )
      .bind(tenantId, usageKey),
  ]);
}

export async function recordFollowupFailureAttempt(
  db: D1Database,
  job: FollowupJob,
  now: number,
  retry: boolean,
  code: string,
  due: number,
) {
  await db.batch([
    db
      .prepare(
        "UPDATE followup_jobs SET attempts=attempts+1 WHERE id=?1 AND lease_token=?2 AND sending_at IS NULL AND status='processing'",
      )
      .bind(job.id, job.lease_token),
    settleFollowupStatement(db, job, now, retry ? 'pending' : 'failed', code, due),
  ]);
}

export async function failAbandonedSendingFollowups(db: D1Database, now: number) {
  await db
    .prepare(`UPDATE followup_jobs SET status='failed',last_error='delivery_uncertain',updated_at=?1,
    lease_token=NULL,lease_until=0 WHERE id IN (SELECT id FROM followup_jobs
      WHERE status='processing' AND sending_at IS NOT NULL AND lease_until<=?1 LIMIT 100)`)
    .bind(now)
    .run();
}

export async function listDueFollowupJobIds(db: D1Database, now: number) {
  const { results } = await db
    .prepare(`SELECT id FROM followup_jobs WHERE status IN ('pending','processing')
    AND sending_at IS NULL AND stop_after_send=0 AND next_attempt_at<=?1 AND lease_until<=?1
    ORDER BY next_attempt_at,id LIMIT 15`)
    .bind(now)
    .all<{ id: string }>();
  return results;
}

export async function deleteCompletedFollowupJobsBefore(db: D1Database, cutoffMs: number) {
  await db
    .prepare(`DELETE FROM followup_jobs WHERE id IN(SELECT id FROM followup_jobs
    WHERE status IN ('sent','canceled','failed') AND updated_at<?1 ORDER BY updated_at LIMIT 1000)`)
    .bind(cutoffMs)
    .run();
}
