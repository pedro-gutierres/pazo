// Perguntas da IA ao dono (dona: attendance). A conversa não pausa: o dono responde no Início e
// a resposta vai ao cliente como aviso do negócio.

import type { SupportedChannel } from '../../shared/types';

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

/** Precisa de você: as dúvidas abertas mais antigas primeiro. */
export const OWNER_QUESTIONS_SHOWN = 10;

export async function listOpenOwnerQuestions(db: D1Database, tenantId: string) {
  // LIMIT: o Início mostra as primeiras; ao responder uma, a próxima aparece.
  const { results } = await db
    .prepare(
      `SELECT q.id, q.question, q.conversation_id, c.channel, q.created_at,
         COALESCE(ct.name, c.contact_username, c.external_contact_id, '') AS contact_name
       FROM attendance_owner_questions q JOIN conversations c ON c.id=q.conversation_id
       LEFT JOIN contacts ct ON ct.id=c.contact_id AND ct.tenant_id=q.tenant_id
       WHERE q.tenant_id=?1 AND q.status='open' ORDER BY q.created_at, q.id LIMIT ${OWNER_QUESTIONS_SHOWN}`,
    )
    .bind(tenantId)
    .all<{
      id: string;
      question: string;
      conversation_id: string;
      channel: SupportedChannel;
      created_at: string;
      contact_name: string;
    }>();
  return results;
}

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

/** Condição SQL: a conversa segue pausada por um caso grave que ainda espera alguém. */
export const graveConversationSql = (conversation: string) =>
  `${conversation}.ai_paused=1 AND ${conversation}.handoff_at IS NOT NULL
    AND EXISTS (SELECT 1 FROM attendance_grave_cases g WHERE g.tenant_id=${conversation}.tenant_id
      AND g.conversation_id=${conversation}.id
      AND julianday(g.created_at) >= julianday(${conversation}.handoff_at) - 0.01)`;

/** Expressão SQL: quantas conversas do negócio estão em caso grave. */
export const graveCasesSql = (tenantExpr: string) =>
  `(SELECT count(*) FROM conversations gc WHERE gc.tenant_id=${tenantExpr}
    AND ${graveConversationSql('gc')})`;

/** Os casos graves que esperam alguém, do mais antigo ao mais novo. */
export async function listGraveCases(db: D1Database, tenantId: string) {
  // LIMIT: o Início mostra os primeiros; ao resolver um, o próximo aparece.
  const { results } = await db
    .prepare(
      `SELECT c.id AS conversation_id, c.channel, gr.reason, gr.created_at,
         COALESCE(ct.name, c.contact_username, c.external_contact_id, '') AS contact_name
       FROM attendance_grave_cases gr JOIN conversations c ON c.id=gr.conversation_id
       LEFT JOIN contacts ct ON ct.id=c.contact_id AND ct.tenant_id=gr.tenant_id
       WHERE gr.tenant_id=?1 AND ${graveConversationSql('c')}
       ORDER BY gr.created_at, c.id LIMIT 10`,
    )
    .bind(tenantId)
    .all<{
      conversation_id: string;
      channel: SupportedChannel;
      reason: string;
      created_at: string;
      contact_name: string;
    }>();
  return results;
}
