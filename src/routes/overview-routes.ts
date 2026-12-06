import { authenticateAccount, isSuperAdminAuthorized } from '../account';
import { authorizeWorkspace } from '../app/workspace-session';
import { jsonResponse, readJsonBody } from '../shared/http';
import { AppError } from '../shared/errors';
import { workspaceQuotaBody, type WorkspaceQuotaResponse } from '../account';
import { setMonthlyResponsesLimit } from '../account';
import { accountOverview, periodRange, type Overview } from '../app/overview';
import type { RequestPortalContext } from '../account';
import type { Env } from '../shared/types';
import { logError, resolveRequestId } from '../shared/log';

const noStore = { 'Cache-Control': 'private, no-store' };
const denied = () => jsonResponse({ error: 'Acesso não autorizado.' }, 403);
const invalid = (error: string, status = 400) => jsonResponse({ error }, status);
const wrongMethod = () => invalid('Método não permitido.', 405);
const quotaBodyLimit = 32 * 1024;

export async function handleOverviewRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
) {
  const path = url.pathname;
  if (path !== '/api/overview' && !path.startsWith('/api/overview/')) return null;
  try {
    const auth = await authenticateAccount(request, env, portal);
    if ('response' in auth) return auth.response;
    const { user } = auth;
    if (isSuperAdminAuthorized(user.email, user.role, env)) return denied();
    if (auth.portal.kind === 'team' && auth.teamRole === 'member') {
      return jsonResponse({ error: 'A Visão geral está disponível apenas para gestores.' }, 403);
    }
    if (path === '/api/overview') {
      if (request.method !== 'GET') return wrongMethod();
      const now = Date.now();
      const period = periodRange(url.searchParams.get('period') ?? '30d', now);
      if (!period) return invalid('Período inválido.');
      const result = (await accountOverview(
        env.DB,
        user.id,
        period,
        now,
        auth.portal,
      )) satisfies Overview;
      return jsonResponse(result, 200, noStore);
    }
    const quota = path.match(/^\/api\/overview\/workspaces\/([a-zA-Z0-9_-]+)\/quota$/);
    const quotaSlug = quota?.[1];
    if (quotaSlug) {
      if (request.method !== 'PATCH') return wrongMethod();
      if (auth.portal.kind === 'team') return denied();
      const workspace = await authorizeWorkspace(env.DB, quotaSlug, user.id, auth.portal);
      if ('response' in workspace) return workspace.response;
      if (workspace.tenant.owner_user_id !== user.id) return denied();
      const { monthly_responses_limit: limit } = await readJsonBody(
        request,
        workspaceQuotaBody,
        quotaBodyLimit,
      );
      if (limit !== null && (!Number.isSafeInteger(limit) || limit < 0))
        return invalid('Informe um teto inteiro a partir de zero ou remova o teto.');
      const saved = await setMonthlyResponsesLimit(env.DB, workspace.tenant.id, user.id, limit);
      return saved
        ? jsonResponse({ monthly_responses_limit: limit } satisfies WorkspaceQuotaResponse)
        : denied();
    }
    return invalid('Rota não encontrada.', 404);
  } catch (error) {
    if (error instanceof AppError) throw error;
    logError('OVERVIEW_FAILED', { request_id: resolveRequestId(request), error });
    return invalid('Não foi possível completar a solicitação.', 500);
  }
}
