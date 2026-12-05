import type { DeadLetterOccurrence, DeadLetterQueue } from './dead-letter-contract';
import {
  deleteDeadLettersBefore,
  insertDeadLetterOccurrence,
  loadDeadLetterSummary,
} from './dead-letters-repo';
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
  const inserted = await insertDeadLetterOccurrence(db, {
    queue,
    messageId: message.id,
    channel,
    jobKind: job_kind,
    createdAt: now,
  });
  if (inserted) {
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
  return deleteDeadLettersBefore(db, now - RETENTION_MS);
}

export async function summarizeDeadLetters(db: D1Database, now = Date.now()) {
  return loadDeadLetterSummary(db, now - DAY_MS, now - 7 * DAY_MS, now - RETENTION_MS);
}
