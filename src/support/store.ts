export type {
  SupportConversation,
  SupportHistory,
  SupportMessage,
  SupportSummary,
  SupportTurn,
} from './support-contract';
import type { SupportConversation, SupportHistory } from './support-contract';
import {
  deleteExpiredSupportData,
  findPendingSupportTurn,
  findSupportThread,
  getSupportMessages,
  listSupportThreadRows,
} from './support-repo';

export { getSupportMessages };

const RETENTION_MS = 365 * 86_400_000;
const HISTORY_PAGE_SIZE = 30;
const MESSAGE_PAGE_SIZE = 100;

export function supportCutoff(now = Date.now()) {
  return new Date(now - RETENTION_MS).toISOString();
}

export function supportTitle(question: string | null) {
  const text = question?.replace(/\s+/g, ' ').trim() || 'Conversa de suporte';
  const chars = Array.from(text);
  return chars.length > 60 ? chars.slice(0, 59).join('').trimEnd() + '…' : text;
}

export function getSupportThread(
  db: D1Database,
  userId: number,
  threadId: string,
  now = Date.now(),
) {
  return findSupportThread(db, userId, threadId, supportCutoff(now));
}

export function parseSupportCursor(cursor: string) {
  const [date, id, extra] = cursor.split('|');
  if (
    !date ||
    !id ||
    id.length > 100 ||
    extra !== undefined ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(date) ||
    !Number.isFinite(Date.parse(date))
  )
    return null;
  return { date, id };
}

export async function listSupportThreads(
  db: D1Database,
  userId: number,
  before: ReturnType<typeof parseSupportCursor>,
): Promise<SupportHistory> {
  const results = await listSupportThreadRows(
    db,
    userId,
    supportCutoff(),
    before,
    HISTORY_PAGE_SIZE + 1,
  );
  const page = results.slice(0, HISTORY_PAGE_SIZE);
  const last = page.at(-1);
  return {
    conversations: page.map(({ id, updatedAt, title, firstQuestion }) => ({
      id,
      updatedAt,
      title: title ?? supportTitle(firstQuestion),
    })),
    before: results.length > HISTORY_PAGE_SIZE && last ? last.updatedAt + '|' + last.id : null,
  };
}

export async function getSupportState(
  db: D1Database,
  userId: number,
  threadId: string,
  before?: number,
): Promise<SupportConversation | null> {
  const now = Date.now();
  const thread = await getSupportThread(db, userId, threadId, now);
  if (!thread) return null;
  const attempt = before === undefined ? await findPendingSupportTurn(db, userId, threadId) : null;
  const messages = await getSupportMessages(db, thread.id, MESSAGE_PAGE_SIZE + 1, before);
  const turn =
    attempt?.status === 'pending' && attempt.leaseUntil <= now
      ? { ...attempt, status: 'failed' as const }
      : attempt;
  const hasMore = messages.length > MESSAGE_PAGE_SIZE;
  if (hasMore) messages.shift();
  return { threadId, messages, before: hasMore ? (messages[0]?.id ?? null) : null, turn };
}

export async function purgeExpiredSupportData(db: D1Database, now = Date.now()) {
  await deleteExpiredSupportData(db, supportCutoff(now), now - 10 * 60_000);
}
