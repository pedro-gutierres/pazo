import {
  archiveWorkspace,
  restoreWorkspace,
  setMonthlyResponsesLimit,
  type RequestPortalContext,
} from '../account';
import { deleteArchivedBusiness } from '../app/workspace/business-deletion';
import { accountOverview, accountShelves, periodRange } from '../app/workspace/overview';
import { overviewRoutes } from '../app/workspace/overview-contract';
import { authorizeWorkspace } from '../app/workspace/workspace-session';
import { AppError } from '../shared/errors';
import { jsonResponse } from '../shared/http';
import { logError, resolveRequestId } from '../shared/log';
import type { Env } from '../shared/types';
import { requireAccountAuth } from './route-auth';
import {
  matchRoute,
  readRouteBody,
  readRouteQuery,
  routeResponse,
  unmatchedRoute,
} from './route-io';

const noStore = { 'Cache-Control': 'private, no-store' };
const denied = () => jsonResponse({ error: 'Acesso não autorizado.' }, 403);

export async function handleOverviewRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
) {
  const unmatched = unmatchedRoute(overviewRoutes, request, url);
  if (unmatched) return unmatched;
  try {
    const auth = await requireAccountAuth(request, env, portal);
    const { user } = auth;
    if (matchRoute(overviewRoutes.list, request, url)) {
      const { period, status, q, page, page_size } = readRouteQuery(overviewRoutes.list, url);
      const now = Date.now();
      const [overview, shelves] = await Promise.all([
        accountOverview(env.DB, user.id, periodRange(period, now), now, auth.portal, {
          q,
          status,
          page,
          pageSize: page_size,
        }),
        accountShelves(env, url, user.id, auth.portal),
      ]);
      return routeResponse(overviewRoutes.list, { ...overview, ...shelves }, 200, noStore);
    }
    const archive = matchRoute(overviewRoutes.archive, request, url);
    if (archive) {
      if (auth.portal.kind === 'team') return denied();
      const { tenant } = await authorizeWorkspace(env.DB, archive.slug, user.id, auth.portal);
      await archiveWorkspace(env.DB, user.id, tenant.id);
      return routeResponse(overviewRoutes.archive, { success: true });
    }
    const restore = matchRoute(overviewRoutes.restore, request, url);
    if (restore) {
      if (auth.portal.kind === 'team') return denied();
      await restoreWorkspace(env.DB, user.id, restore.slug);
      return routeResponse(overviewRoutes.restore, { success: true });
    }
    const remove = matchRoute(overviewRoutes.remove, request, url);
    if (remove) {
      if (auth.portal.kind === 'team') return denied();
      const { name } = await readRouteBody(overviewRoutes.remove, request);
      await deleteArchivedBusiness(env, user.id, remove.slug, name);
      return routeResponse(overviewRoutes.remove, { success: true });
    }
    const quota = matchRoute(overviewRoutes.updateQuota, request, url);
    if (!quota || auth.portal.kind === 'team') return denied();
    const { tenant } = await authorizeWorkspace(env.DB, quota.slug, user.id, auth.portal);
    if (tenant.owner_user_id !== user.id) return denied();
    const { monthly_responses_limit: limit } = await readRouteBody(
      overviewRoutes.updateQuota,
      request,
    );
    if (limit !== null && (!Number.isSafeInteger(limit) || limit < 0))
      return jsonResponse(
        { error: 'Use um número inteiro, de zero para cima, ou deixe em branco.' },
        400,
      );
    const saved = await setMonthlyResponsesLimit(env.DB, tenant.id, user.id, limit);
    return saved
      ? routeResponse(overviewRoutes.updateQuota, { monthly_responses_limit: limit })
      : denied();
  } catch (error) {
    if (error instanceof AppError) throw error;
    logError('OVERVIEW_FAILED', { request_id: resolveRequestId(request), error });
    return jsonResponse({ error: 'Não foi possível completar a solicitação.' }, 500);
  }
}
