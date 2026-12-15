import { closeOwnerQuestion, getOwnerQuestion } from '../../attendance';
import { sendBusinessNotice } from '../../channels';
import { AppError } from '../../shared/errors';
import type { Env } from '../../shared/types';

// O dono responde, no Início, a dúvida que a IA não soube. Com a janela de 24h aberta, a resposta
// vai ao cliente como aviso do negócio e entra no histórico da IA; fechada, a pergunta expira e o
// Início pede para o dono abrir a conversa.

export async function answerOwnerQuestion(
  env: Env,
  tenantId: string,
  id: string,
  answer: string,
): Promise<{ delivered: boolean }> {
  const question = await getOwnerQuestion(env.DB, tenantId, id);
  if (!question) throw new AppError(404, undefined, 'Essa pergunta não existe mais.');
  if (question.status !== 'open') {
    throw new AppError(409, undefined, 'Essa pergunta já foi respondida.');
  }
  const text = answer.trim();
  const sent = await sendBusinessNotice(env, tenantId, question.conversation_id, text);
  if (sent.sent) {
    await closeOwnerQuestion(env.DB, tenantId, id, 'answered', text);
    return { delivered: true };
  }
  if (sent.reason === 'failed') {
    throw new AppError(502, undefined, 'Não consegui enviar agora. Tente de novo em instantes.');
  }
  await closeOwnerQuestion(env.DB, tenantId, id, 'expired', text);
  return { delivered: false };
}
