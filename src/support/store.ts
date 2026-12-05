export interface SupportSummary {
  id: string;
  title: string;
  updatedAt: string;
}

export interface SupportMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface SupportTurn {
  requestId: string;
  status: 'pending' | 'failed';
  leaseUntil: number;
}

export interface SupportConversation {
  threadId: string;
  messages: SupportMessage[];
  before: string | null;
  turn: SupportTurn | null;
}

export interface SupportHistory {
  conversations: SupportSummary[];
  before: string | null;
}

interface ThreadRow {
  id: string;
  updatedAt: string;
  title: string | null;
  firstQuestion: string | null;
}

const RETENTION_MS = 365 * 86_400_000;
const HISTORY_PAGE_SIZE = 30;
const MESSAGE_PAGE_SIZE = 100;
const FIRST_QUESTION = `(SELECT content FROM support_messages
  WHERE thread_id=th.id AND role='user' ORDER BY id LIMIT 1)`;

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
  return db
    .prepare(`SELECT th.id, th.title, th.updated_at AS updatedAt, ${FIRST_QUESTION} AS firstQuestion
    FROM support_threads th JOIN users u ON u.id=th.user_id
    WHERE th.user_id=?1 AND th.id=?2 AND th.updated_at>?3 AND u.active=1`)
    .bind(userId, threadId, supportCutoff(now))
    .first<ThreadRow>();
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
  const { results } = await db
    .prepare(`SELECT th.id, th.title, th.updated_at AS updatedAt, ${FIRST_QUESTION} AS firstQuestion
    FROM support_threads th JOIN users u ON u.id=th.user_id
    WHERE th.user_id=?1 AND th.updated_at>?2 AND u.active=1
      AND (?3 IS NULL OR (th.updated_at,th.id)<(?3,?4))
    ORDER BY th.updated_at DESC,th.id DESC LIMIT ?5`)
    .bind(userId, supportCutoff(), before?.date ?? null, before?.id ?? null, HISTORY_PAGE_SIZE + 1)
    .all<ThreadRow>();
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

export async function getSupportMessages(
  db: D1Database,
  threadId: string,
  limit: number,
  before?: number,
) {
  const { results } = await db
    .prepare(`SELECT CAST(id AS TEXT) AS id,role,content,created_at AS createdAt
    FROM support_messages WHERE thread_id=?1 AND (?3 IS NULL OR id<?3) ORDER BY id DESC LIMIT ?2`)
    .bind(threadId, limit, before ?? null)
    .all<SupportMessage>();
  return results.reverse();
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
  const attempt =
    before === undefined
      ? await db
          .prepare(`SELECT r.request_id AS requestId, r.status, r.lease_until AS leaseUntil
      FROM support_chat_requests r WHERE r.user_id=?1 AND r.thread_id=?2
        AND r.request_id=(SELECT request_id FROM support_messages WHERE thread_id=?2 AND role='user' ORDER BY id DESC LIMIT 1)
        AND r.status<>'completed'`)
          .bind(userId, threadId)
          .first<SupportTurn>()
      : null;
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
  await db.batch([
    db
      .prepare(`DELETE FROM support_threads WHERE id IN (
      SELECT id FROM support_threads WHERE updated_at<=?1 ORDER BY updated_at LIMIT 100)`)
      .bind(supportCutoff(now)),
    db
      .prepare(
        'DELETE FROM support_chat_attempts WHERE rowid IN (SELECT rowid FROM support_chat_attempts WHERE at<?1 LIMIT 1000)',
      )
      .bind(now - 10 * 60_000),
  ]);
}
