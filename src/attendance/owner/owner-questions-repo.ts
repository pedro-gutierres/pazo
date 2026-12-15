// Perguntas da IA ao dono (dona: attendance). A conversa não pausa: o dono responde no Início e
// a resposta vai ao cliente como aviso do negócio.

export type OwnerQuestionStatus = 'open' | 'answered' | 'expired';

export interface OwnerQuestionRecord {
  id: string;
  tenant_id: string;
  conversation_id: string;
  question: string;
  answer: string | null;
  status: OwnerQuestionStatus;
  created_at: string;
  answered_at: string | null;
}

/** Grava a pergunta; a mesma pergunta aberta na mesma conversa não repete. Devolve o id. */
export async function insertOwnerQuestion(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  question: string,
): Promise<string | null> {
  const existing = await db
    .prepare(
      `SELECT id FROM attendance_owner_questions
       WHERE tenant_id=?1 AND conversation_id=?2 AND status='open' AND question=?3`,
    )
    .bind(tenantId, conversationId, question)
    .first<{ id: string }>();
  if (existing) return existing.id;
  const id = crypto.randomUUID();
  const inserted = await db
    .prepare(
      `INSERT INTO attendance_owner_questions(id,tenant_id,conversation_id,question)
       SELECT ?1,?2,?3,?4 WHERE EXISTS (SELECT 1 FROM conversations WHERE id=?3 AND tenant_id=?2)`,
    )
    .bind(id, tenantId, conversationId, question)
    .run();
  return inserted.meta.changes ? id : null;
}

export function getOwnerQuestion(db: D1Database, tenantId: string, id: string) {
  return db
    .prepare('SELECT * FROM attendance_owner_questions WHERE tenant_id=?1 AND id=?2')
    .bind(tenantId, id)
    .first<OwnerQuestionRecord>();
}

/** Fecha uma pergunta aberta com a resposta do dono. Devolve se fechou. */
export async function closeOwnerQuestion(
  db: D1Database,
  tenantId: string,
  id: string,
  status: Exclude<OwnerQuestionStatus, 'open'>,
  answer: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE attendance_owner_questions SET status=?3,answer=?4,answered_at=CURRENT_TIMESTAMP
       WHERE tenant_id=?1 AND id=?2 AND status='open'`,
    )
    .bind(tenantId, id, status, answer)
    .run();
  return Boolean(result.meta.changes);
}

export async function countOpenOwnerQuestions(db: D1Database, tenantId: string): Promise<number> {
  const row = await db
    .prepare(
      `SELECT count(*) AS total FROM attendance_owner_questions WHERE tenant_id=?1 AND status='open'`,
    )
    .bind(tenantId)
    .first<{ total: number }>();
  return row?.total ?? 0;
}

/** E-mail e endereço do painel do dono, para o aviso de caso grave. */
export function graveNoticeTarget(db: D1Database, tenantId: string) {
  return db
    .prepare(
      `SELECT u.email, u.slug AS owner_slug, t.slug AS workspace_slug, t.name AS workspace_name
       FROM tenants t JOIN users u ON u.id=t.owner_user_id WHERE t.id=?1`,
    )
    .bind(tenantId)
    .first<{
      email: string;
      owner_slug: string | null;
      workspace_slug: string | null;
      workspace_name: string;
    }>();
}

/** Pede você: as dúvidas abertas mais antigas primeiro. */
export const OWNER_QUESTIONS_SHOWN = 10;

export async function listOpenOwnerQuestions(db: D1Database, tenantId: string) {
  // LIMIT: o Início mostra só as primeiras; a contagem completa vem de countOpenOwnerQuestions.
  const { results } = await db
    .prepare(
      `SELECT q.id, q.question,
         COALESCE(ct.name, c.contact_username, c.external_contact_id, '') AS contact_name
       FROM attendance_owner_questions q JOIN conversations c ON c.id=q.conversation_id
       LEFT JOIN contacts ct ON ct.id=c.contact_id AND ct.tenant_id=q.tenant_id
       WHERE q.tenant_id=?1 AND q.status='open' ORDER BY q.created_at, q.id LIMIT ${OWNER_QUESTIONS_SHOWN}`,
    )
    .bind(tenantId)
    .all<{ id: string; question: string; contact_name: string }>();
  return results;
}

/** Expressão SQL: dúvidas abertas esperando o dono. */
export const openOwnerQuestionsSql = (tenantExpr: string) =>
  `(SELECT count(*) FROM attendance_owner_questions oq WHERE oq.tenant_id=${tenantExpr} AND oq.status='open')`;

/** Guarda o caso grave da conversa (o último vale). */
export async function insertGraveCase(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  reason: string,
) {
  await db
    .prepare(
      `INSERT INTO attendance_grave_cases(tenant_id,conversation_id,reason)
       SELECT ?1,?2,?3 WHERE EXISTS (SELECT 1 FROM conversations WHERE id=?2 AND tenant_id=?1)
       ON CONFLICT(tenant_id,conversation_id) DO UPDATE SET reason=excluded.reason,created_at=CURRENT_TIMESTAMP`,
    )
    .bind(tenantId, conversationId, reason)
    .run();
}

/** Expressão SQL: conversas pausadas por caso grave que ainda esperam alguém. */
export const graveCasesSql = (tenantExpr: string) =>
  `(SELECT count(*) FROM attendance_grave_cases g JOIN conversations gc ON gc.id=g.conversation_id
    WHERE g.tenant_id=${tenantExpr} AND gc.ai_paused=1 AND gc.handoff_at IS NOT NULL
      AND julianday(g.created_at) >= julianday(gc.handoff_at) - 0.01)`;
