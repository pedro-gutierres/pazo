import type { RequestPortalContext } from '../account';
import { answerOwnerQuestion } from '../app/workspace/owner-answers';
import { requireWorkspaceManager } from './route-auth';
import { ownerQuestionAnswerBody } from '../attendance';
import { jsonResponse, readJsonBody } from '../shared/http';
import type { Env } from '../shared/types';

const BODY_LIMIT = 8 * 1024;

export async function handleOwnerQuestionsRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<Response | null> {
  const match = url.pathname.match(/^\/api\/owner-questions\/([a-zA-Z0-9-]{1,80})\/answer$/);
  if (!match) {
    return url.pathname.startsWith('/api/owner-questions')
      ? jsonResponse({ error: 'Rota não encontrada.' }, 404)
      : null;
  }
  if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
  const { tenant } = await requireWorkspaceManager(request, env, portal);
  const body = await readJsonBody(request, ownerQuestionAnswerBody, BODY_LIMIT);
  return jsonResponse(await answerOwnerQuestion(env, tenant.id, match[1]!, body.answer));
}
