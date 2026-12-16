import { workspacePath } from '../../shared/dashboard-navigation';
import { sendTransactionalEmail } from '../../shared/email';
import { escapeHtml } from '../../shared/http';
import { logError } from '../../shared/log';
import type { Env } from '../../shared/types';
import { graveNoticeTarget, insertGraveCase, insertOwnerQuestion } from './owner-questions-repo';

const QUESTION_LIMIT = 300;
const REASON_LIMIT = 240;

/** A IA não sabe algo: guarda a pergunta para o dono responder no Início, sem pausar a conversa. */
export function recordOwnerQuestion(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  question: string,
): Promise<string | null> {
  const clean = question.replace(/\s+/g, ' ').trim().slice(0, QUESTION_LIMIT);
  if (!clean) return Promise.resolve(null);
  return insertOwnerQuestion(db, tenantId, conversationId, clean);
}

/** Caso grave: a conversa já pausou; o dono recebe um e-mail com o link para a conversa. */
export async function notifyGraveCase(
  env: Env,
  tenantId: string,
  conversationId: string,
  reason: string,
  idempotencyKey: string,
): Promise<void> {
  const summary = reason.replace(/\s+/g, ' ').trim().slice(0, REASON_LIMIT);
  await insertGraveCase(env.DB, tenantId, conversationId, summary);
  const target = await graveNoticeTarget(env.DB, tenantId);
  if (!target?.email) return;
  const path =
    target.owner_slug && target.workspace_slug
      ? workspacePath(target.owner_slug, target.workspace_slug, 'conversas')
      : '/login';
  const result = await sendTransactionalEmail(env, {
    to: target.email,
    subject: 'Um cliente precisa de você agora',
    idempotencyKey: `grave/${idempotencyKey}`,
    html: `<p>Um cliente de <strong>${escapeHtml(target.workspace_name)}</strong> precisa de você agora.</p>
      <p>${escapeHtml(summary)}</p>
      <p>A IA parou de responder nessa conversa para você assumir.</p>
      <p><a href="https://pazo.dev${path}">Abrir a conversa</a></p>`,
    text: `Um cliente precisa de você agora: ${summary}. Abra a conversa: https://pazo.dev${path}`,
  });
  if (!result.success) {
    logError('GRAVE_NOTICE_FAILED', {
      tenant_id: tenantId,
      error: result.error,
      details: { conversation_id: conversationId },
    });
  }
}
