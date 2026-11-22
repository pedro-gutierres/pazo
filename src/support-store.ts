export interface SupportThread {
  id: string;
}

export interface SupportMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export function getActiveSupportThread(db: D1Database, userId: number) {
  return db.prepare(`SELECT th.id FROM support_threads th JOIN users u ON u.id=th.user_id
    WHERE th.user_id=?1 AND th.active=1 AND u.active=1`).bind(userId).first<SupportThread>();
}

export async function ensureSupportThread(db: D1Database, userId: number) {
  await db.prepare(`INSERT INTO support_threads(id,user_id)
    SELECT ?1,id FROM users WHERE id=?2 AND active=1
    ON CONFLICT(user_id) WHERE active=1 DO NOTHING`).bind(crypto.randomUUID(), userId).run();
  return getActiveSupportThread(db, userId);
}

export async function getSupportMessages(db: D1Database, threadId: string, limit = 100, before?: number) {
  const { results } = await db.prepare(`SELECT CAST(id AS TEXT) AS id,role,content,created_at AS createdAt
    FROM support_messages WHERE thread_id=?1 AND (?3 IS NULL OR id<?3) ORDER BY id DESC LIMIT ?2`)
    .bind(threadId, limit, before ?? null).all<SupportMessage>();
  return results.reverse();
}

export async function getSupportState(db: D1Database, userId: number, before?: number) {
  const thread = await getActiveSupportThread(db, userId);
  const messages = thread ? await getSupportMessages(db, thread.id, 101, before) : [];
  const hasMore = messages.length > 100;
  if (hasMore) messages.shift();
  return {
    threadId: thread?.id ?? null, messages,
    before: hasMore ? messages[0].id : null,
  };
}

export async function archiveSupportThread(db: D1Database, userId: number, threadId: string) {
  const result = await db.prepare(`UPDATE support_threads SET active=0 WHERE user_id=?1 AND id=?2 AND active=1
    AND EXISTS(SELECT 1 FROM users WHERE id=?1 AND active=1)`).bind(userId, threadId).run();
  return Boolean(result.meta.changes);
}

export async function purgeExpiredSupportData(db: D1Database, now = Date.now()) {
  await db.batch([
    db.prepare(`DELETE FROM support_threads WHERE id IN (
      SELECT id FROM support_threads WHERE updated_at<?1 ORDER BY updated_at LIMIT 100)`)
      .bind(new Date(now - 90 * 86_400_000).toISOString()),
    db.prepare('DELETE FROM support_chat_attempts WHERE rowid IN (SELECT rowid FROM support_chat_attempts WHERE at<?1 LIMIT 1000)')
      .bind(now - 10 * 60_000),
  ]);
}
