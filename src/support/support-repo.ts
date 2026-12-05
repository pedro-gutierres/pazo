import type { SupportMessage, SupportTurn } from './support-contract';

export interface SupportThreadRow {
  id: string;
  updatedAt: string;
  title: string | null;
  firstQuestion: string | null;
}

export interface SupportRequest {
  thread_id: string;
  payload_hash: string;
  status: 'pending' | 'completed' | 'failed';
  lease_until: number;
}

const FIRST_QUESTION = `(SELECT content FROM support_messages
  WHERE thread_id=th.id AND role='user' ORDER BY id LIMIT 1)`;
const REQUEST_KEY = 'user_id=?1 AND request_id=?2';
const OWNED_THREAD = `EXISTS(SELECT 1 FROM support_threads th JOIN users u ON u.id=th.user_id
  WHERE th.id=support_chat_requests.thread_id AND th.user_id=?1 AND th.updated_at>?6 AND u.active=1)`;
const LATEST_QUESTION = `request_id=(SELECT request_id FROM support_messages
  WHERE thread_id=support_chat_requests.thread_id AND role='user' ORDER BY id DESC LIMIT 1)`;

export function findSupportThread(
  db: D1Database,
  userId: number,
  threadId: string,
  cutoffIso: string,
) {
  return db
    .prepare(`SELECT th.id, th.title, th.updated_at AS updatedAt, ${FIRST_QUESTION} AS firstQuestion
    FROM support_threads th JOIN users u ON u.id=th.user_id
    WHERE th.user_id=?1 AND th.id=?2 AND th.updated_at>?3 AND u.active=1`)
    .bind(userId, threadId, cutoffIso)
    .first<SupportThreadRow>();
}

export async function listSupportThreadRows(
  db: D1Database,
  userId: number,
  cutoffIso: string,
  before: { date: string; id: string } | null,
  limit: number,
): Promise<SupportThreadRow[]> {
  const { results } = await db
    .prepare(`SELECT th.id, th.title, th.updated_at AS updatedAt, ${FIRST_QUESTION} AS firstQuestion
    FROM support_threads th JOIN users u ON u.id=th.user_id
    WHERE th.user_id=?1 AND th.updated_at>?2 AND u.active=1
      AND (?3 IS NULL OR (th.updated_at,th.id)<(?3,?4))
    ORDER BY th.updated_at DESC,th.id DESC LIMIT ?5`)
    .bind(userId, cutoffIso, before?.date ?? null, before?.id ?? null, limit)
    .all<SupportThreadRow>();
  return results;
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

export function findPendingSupportTurn(db: D1Database, userId: number, threadId: string) {
  return db
    .prepare(`SELECT r.request_id AS requestId, r.status, r.lease_until AS leaseUntil
      FROM support_chat_requests r WHERE r.user_id=?1 AND r.thread_id=?2
        AND r.request_id=(SELECT request_id FROM support_messages WHERE thread_id=?2 AND role='user' ORDER BY id DESC LIMIT 1)
        AND r.status<>'completed'`)
    .bind(userId, threadId)
    .first<SupportTurn>();
}

export async function deleteExpiredSupportData(
  db: D1Database,
  threadCutoffIso: string,
  attemptCutoffMs: number,
) {
  await db.batch([
    db
      .prepare(`DELETE FROM support_threads WHERE id IN (
      SELECT id FROM support_threads WHERE updated_at<=?1 ORDER BY updated_at LIMIT 100)`)
      .bind(threadCutoffIso),
    db
      .prepare(
        'DELETE FROM support_chat_attempts WHERE rowid IN (SELECT rowid FROM support_chat_attempts WHERE at<?1 LIMIT 1000)',
      )
      .bind(attemptCutoffMs),
  ]);
}

export function findSupportRequest(db: D1Database, userId: number, requestId: string) {
  return db
    .prepare(
      `SELECT thread_id,payload_hash,status,lease_until FROM support_chat_requests WHERE ${REQUEST_KEY}`,
    )
    .bind(userId, requestId)
    .first<SupportRequest>();
}

export async function retrySupportRequest(
  db: D1Database,
  params: {
    userId: number;
    requestId: string;
    lease: string;
    leaseUntil: number;
    now: number;
    cutoffIso: string;
  },
): Promise<boolean> {
  const result = await db
    .prepare(`UPDATE support_chat_requests SET status='pending',lease=?3,lease_until=?4,updated_at=?5
      WHERE ${REQUEST_KEY} AND (status='failed' OR (status='pending' AND lease_until<=?5))
        AND ${OWNED_THREAD} AND ${LATEST_QUESTION}`)
    .bind(
      params.userId,
      params.requestId,
      params.lease,
      params.leaseUntil,
      params.now,
      params.cutoffIso,
    )
    .run();
  return Boolean(result.meta.changes);
}

export async function createSupportRequest(
  db: D1Database,
  params: {
    userId: number;
    requestId: string;
    threadId: string;
    payloadHash: string;
    safeMessage: string;
    lease: string;
    leaseUntil: number;
    now: number;
    createThread: boolean;
  },
): Promise<void> {
  // Gatilhos na inserção: `support_chat_reserve` valida thread/rate-limit e `support_chat_inserted`
  // grava a pergunta em `support_messages` (que aciona `support_message_activity`).
  const insert = db
    .prepare(`INSERT INTO support_chat_requests
      (user_id,request_id,thread_id,payload_hash,message,status,lease,lease_until,updated_at)
      VALUES(?1,?2,?3,?4,?5,'pending',?6,?7,?8)`)
    .bind(
      params.userId,
      params.requestId,
      params.threadId,
      params.payloadHash,
      params.safeMessage,
      params.lease,
      params.leaseUntil,
      params.now,
    );
  if (params.createThread) {
    await db.batch([
      db
        .prepare('INSERT INTO support_threads(id,user_id,updated_at) VALUES(?1,?2,?3)')
        .bind(params.threadId, params.userId, new Date(params.now).toISOString()),
      insert,
    ]);
  } else {
    await insert.run();
  }
}

export async function hasAssistantReplyInThread(
  db: D1Database,
  threadId: string,
): Promise<boolean> {
  const row = await db
    .prepare(`SELECT 1 FROM support_messages
      WHERE thread_id=?1 AND role='assistant' LIMIT 1`)
    .bind(threadId)
    .first();
  return Boolean(row);
}

export async function completeSupportRequest(
  db: D1Database,
  params: {
    userId: number;
    requestId: string;
    threadId: string;
    lease: string;
    completedAt: number;
    reply: string;
    cutoffIso: string;
    titleToSet: string | null;
  },
): Promise<boolean> {
  // Ao passar para `completed`, o gatilho `support_chat_answered` grava a resposta em `support_messages`.
  const update = db
    .prepare(`UPDATE support_chat_requests SET status='completed',updated_at=?4,reply=?5
      WHERE ${REQUEST_KEY} AND lease=?3 AND status='pending' AND ${OWNED_THREAD} AND ${LATEST_QUESTION}`)
    .bind(
      params.userId,
      params.requestId,
      params.lease,
      params.completedAt,
      params.reply,
      params.cutoffIso,
    );
  const results =
    params.titleToSet !== null
      ? await db.batch([
          update,
          db
            .prepare(`UPDATE support_threads SET title=?1 WHERE id=?2 AND title IS NULL
              AND EXISTS(SELECT 1 FROM support_chat_requests WHERE user_id=?3 AND request_id=?4 AND lease=?5 AND status='completed')`)
            .bind(
              params.titleToSet,
              params.threadId,
              params.userId,
              params.requestId,
              params.lease,
            ),
        ])
      : [await update.run()];
  return Boolean(results[0]?.meta.changes);
}

export function failSupportRequest(
  db: D1Database,
  userId: number,
  requestId: string,
  lease: string,
  updatedAt = Date.now(),
) {
  return db
    .prepare(`UPDATE support_chat_requests SET status='failed',updated_at=?4
    WHERE ${REQUEST_KEY} AND status='pending' AND lease=?3`)
    .bind(userId, requestId, lease, updatedAt)
    .run();
}
