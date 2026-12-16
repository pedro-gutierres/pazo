import type { RequestPortalContext } from '../account';
import { answerOwnerQuestion } from '../app/workspace/owner-answers';
import { ownerQuestionRoutes } from '../attendance';
import type { Env } from '../shared/types';
import { requireWorkspaceManager } from './route-auth';
import { matchRoute, readRouteBody, routeResponse, unmatchedRoute } from './route-io';

export async function handleOwnerQuestionsRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<Response | null> {
  const match = matchRoute(ownerQuestionRoutes.answer, request, url);
  if (!match) return unmatchedRoute(ownerQuestionRoutes, request, url);
  const { tenant } = await requireWorkspaceManager(request, env, portal);
  const { answer } = await readRouteBody(ownerQuestionRoutes.answer, request);
  return routeResponse(
    ownerQuestionRoutes.answer,
    await answerOwnerQuestion(env, tenant.id, match.id, answer),
  );
}
