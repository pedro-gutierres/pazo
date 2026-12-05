import type { DeadLetterOccurrence, DeadLetterQueue } from './dead-letter-contract';

export async function insertDeadLetterOccurrence(
  db: D1Database,
  params: {
    queue: DeadLetterQueue;
    messageId: string;
    channel: DeadLetterOccurrence['channel'];
    jobKind: DeadLetterOccurrence['job_kind'];
    createdAt: number;
  },
): Promise<boolean> {
  const result = await db
    .prepare(`INSERT INTO queue_dead_letters (queue_name, message_id, channel, job_kind, created_at)
      VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (queue_name, message_id) DO NOTHING`)
    .bind(params.queue, params.messageId, params.channel, params.jobKind, params.createdAt)
    .run();
  if (!result.success) throw new Error('DLQ_PERSISTENCE_FAILED');
  return Boolean(result.meta.changes);
}

export async function deleteDeadLettersBefore(db: D1Database, cutoffMs: number): Promise<number> {
  const result = await db
    .prepare('DELETE FROM queue_dead_letters WHERE created_at < ?1')
    .bind(cutoffMs)
    .run();
  if (!result.success) throw new Error('DLQ_PURGE_FAILED');
  return result.meta.changes;
}

export async function loadDeadLetterSummary(
  db: D1Database,
  dayCutoffMs: number,
  weekCutoffMs: number,
  retentionCutoffMs: number,
) {
  const [totals, { results: recent }] = await Promise.all([
    db
      .prepare(`SELECT COUNT(CASE WHEN created_at >= ?1 THEN 1 END) AS dlq_24h,
      COUNT(*) AS dlq_7d FROM queue_dead_letters WHERE created_at >= ?2`)
      .bind(dayCutoffMs, weekCutoffMs)
      .first<{ dlq_24h: number; dlq_7d: number }>(),
    db
      .prepare(`SELECT queue_name, channel, job_kind, created_at FROM queue_dead_letters
      WHERE created_at >= ?1 ORDER BY created_at DESC, queue_name, message_id LIMIT 10`)
      .bind(retentionCutoffMs)
      .all<DeadLetterOccurrence>(),
  ]);
  return {
    dlq_24h: totals?.dlq_24h ?? 0,
    dlq_7d: totals?.dlq_7d ?? 0,
    recent,
  };
}
