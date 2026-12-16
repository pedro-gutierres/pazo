import type { RequestPortalContext } from '../account';
import {
  ASSISTANT_RESPONSE_HEADERS,
  assistantError,
  readAssistantBody,
} from '../shared/assistant-http';
import { AppError } from '../shared/errors';
import { logError } from '../shared/log';
import type { Env } from '../shared/types';
import {
  getSupportConversationState,
  listSupportConversationsPage,
  sendSupportMessage,
  supportRoutes,
} from '../support';
import { requireAccountAuth } from './route-auth';
import { matchRoute, readRouteQuery, routeResponse, unmatchedRoute } from './route-io';

export async function handleSupportRoutes(
  request: Request,
  env: Env,
  url: URL,
  ctx?: ExecutionContext,
  portal?: RequestPortalContext,
): Promise<Response> {
  const unmatched = unmatchedRoute(supportRoutes, request, url);
  if (unmatched) return unmatched;
  try {
    const account = await requireAccountAuth(request, env, portal);
    const userId = account.user.id;
    if (matchRoute(supportRoutes.history, request, url)) {
      const { before } = readRouteQuery(supportRoutes.history, url);
      const page = await listSupportConversationsPage(env.DB, userId, before);
      return routeResponse(supportRoutes.history, page, 200, ASSISTANT_RESPONSE_HEADERS);
    }
    if (matchRoute(supportRoutes.conversation, request, url)) {
      const { threadId, before } = readRouteQuery(supportRoutes.conversation, url);
      const state = await getSupportConversationState(env.DB, userId, threadId, before);
      return routeResponse(supportRoutes.conversation, state, 200, ASSISTANT_RESPONSE_HEADERS);
    }
    const { chat } = supportRoutes;
    const body = await readAssistantBody(request, chat.body, chat.bodyLimit);
    const work = sendSupportMessage(env, userId, body);
    // A resposta da IA termina mesmo que a pessoa feche a tela.
    ctx?.waitUntil(
      work.then(
        () => undefined,
        () => undefined,
      ),
    );
    return routeResponse(chat, await work, 200, ASSISTANT_RESPONSE_HEADERS);
  } catch (error) {
    if (error instanceof AppError) throw error;
    logError('SUPPORT_REQUEST_FAILED', { error });
    throw assistantError(503, 'Não foi possível acessar o suporte agora. Tente novamente.');
  }
}
