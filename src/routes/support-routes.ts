import { authenticateAccount, isSuperAdminAuthorized, type RequestPortalContext } from '../account';
import { assistantResponse, readAssistantBody } from '../shared/assistant-http';
import { AppError } from '../shared/errors';
import { logError } from '../shared/log';
import type { Env } from '../shared/types';
import {
  getSupportConversationState,
  listSupportConversationsPage,
  sendSupportMessage,
} from '../support';

export async function handleSupportRoutes(
  request: Request,
  env: Env,
  url: URL,
  ctx?: ExecutionContext,
  portal?: RequestPortalContext,
): Promise<Response> {
  try {
    const account = await authenticateAccount(request, env, portal);
    if (isSuperAdminAuthorized(account.user.email, account.user.role, env)) {
      return assistantResponse({ error: 'Acesso exclusivo à administração da plataforma.' }, 403);
    }

    const userId = account.user.id;
    if (request.method === 'GET') {
      const cursor = url.searchParams.get('before');
      if (url.pathname === '/api/support/conversations') {
        return assistantResponse(await listSupportConversationsPage(env.DB, userId, cursor));
      }
      if (url.pathname === '/api/support') {
        const threadId = url.searchParams.get('threadId');
        return assistantResponse(
          await getSupportConversationState(env.DB, userId, threadId, cursor),
        );
      }
    }
    if (url.pathname === '/api/support/chat' && request.method === 'POST') {
      const body = await readAssistantBody(request, 16_000);
      const work = sendSupportMessage(env, userId, body);
      ctx?.waitUntil(
        work.then(
          () => undefined,
          () => undefined,
        ),
      );
      return assistantResponse(await work);
    }
    return assistantResponse({ error: 'Rota de suporte indisponível.' }, 404);
  } catch (error) {
    if (error instanceof AppError) throw error;
    logError('SUPPORT_REQUEST_FAILED', { error });
    return assistantResponse(
      { error: 'Não foi possível acessar o suporte agora. Tente novamente.' },
      503,
    );
  }
}
