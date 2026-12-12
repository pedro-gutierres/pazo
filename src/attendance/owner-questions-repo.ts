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
