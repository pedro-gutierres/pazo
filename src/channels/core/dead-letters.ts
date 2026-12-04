import type { DeadLetterOccurrence, DeadLetterQueue } from './dead-letter-contract';
import { logError, logWarn } from '../../shared/log';

const DAY_MS = 86_400_000;
const RETENTION_MS = 30 * DAY_MS;

interface QueuedDeadLetter {
  id: string;
  body: unknown;
  ack(): void;
  retry(options: { delaySeconds: number }): void;
}

export function isDeadLetterQueue(queue: string): queue is DeadLetterQueue {
  return queue === 'pazo-inbox-dlq' || queue === 'pazo-whatsapp-import-dlq';
}

function deadLetterMetadata(
  queue: DeadLetterQueue,
  body: unknown,
): Pick<DeadLetterOccurrence, 'channel' | 'job_kind'> {
  if (queue === 'pazo-whatsapp-import-dlq') return { channel: 'whatsapp', job_kind: 'import' };
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { channel: null, job_kind: 'unknown' };
  }
  const job = body as Record<string, unknown>;
  const channel =
    job.channel === 'instagram'
      ? 'instagram'
      : job.channel === 'whatsapp' || (job.channel === undefined && 'phoneNumberId' in job)
        ? 'whatsapp'
        : null;
  return {
    channel,
    job_kind: !channel
      ? 'unknown'
      : job.kind === 'reply'
        ? 'reply'
        : job.kind === undefined
          ? 'inbound'
          : 'unknown',
  };
}

export async function recordDeadLetter(
  db: D1Database,
  queue: DeadLetterQueue,
  message: Pick<QueuedDeadLetter, 'id' | 'body'>,
  now = Date.now(),
): Promise<void> {
  const { channel, job_kind } = deadLetterMetadata(queue, message.body);
  const result = await db
    .prepare(`INSERT INTO queue_dead_letters (queue_name, message_id, channel, job_kind, created_at)
      VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (queue_name, message_id) DO NOTHING`)
    .bind(queue, message.id, channel, job_kind, now)
    .run();
  if (!result.success) throw new Error('DLQ_PERSISTENCE_FAILED');
  if (result.meta.changes) {
    logWarn('QUEUE_DLQ_CAPTURED', {
      queue,
      channel,
      details: { message_id: message.id, kind: job_kind },
    });
  }
}

export async function consumeDeadLetters(
  db: D1Database,
  queue: DeadLetterQueue,
  messages: readonly QueuedDeadLetter[],
): Promise<void> {
  for (const message of messages) {
    try {
      await recordDeadLetter(db, queue, message);
      message.ack();
    } catch (error) {
      logError('QUEUE_DLQ_CAPTURE_FAILED', { queue, error, details: { message_id: message.id } });
      message.retry({ delaySeconds: 300 });
    }
  }
}

export async function purgeDeadLetters(db: D1Database, now = Date.now()) {
  const result = await db
    .prepare('DELETE FROM queue_dead_letters WHERE created_at < ?1')
    .bind(now - RETENTION_MS)
    .run();
  if (!result.success) throw new Error('DLQ_PURGE_FAILED');
  return result.meta.changes;
}

export async function summarizeDeadLetters(db: D1Database, now = Date.now()) {
  const [totals, { results: recent }] = await Promise.all([
    db
      .prepare(`SELECT COUNT(CASE WHEN created_at >= ?1 THEN 1 END) AS dlq_24h,
      COUNT(*) AS dlq_7d FROM queue_dead_letters WHERE created_at >= ?2`)
      .bind(now - DAY_MS, now - 7 * DAY_MS)
      .first<{ dlq_24h: number; dlq_7d: number }>(),
    db
      .prepare(`SELECT queue_name, channel, job_kind, created_at FROM queue_dead_letters
      WHERE created_at >= ?1 ORDER BY created_at DESC, queue_name, message_id LIMIT 10`)
      .bind(now - RETENTION_MS)
      .all<DeadLetterOccurrence>(),
  ]);
  return {
    dlq_24h: totals?.dlq_24h ?? 0,
    dlq_7d: totals?.dlq_7d ?? 0,
    recent,
  };
}
