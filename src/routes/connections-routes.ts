import type { RequestPortalContext } from '../account';
import { listConnectionsWithBindings } from '../app/attendance/attendance-profiles';
import { connectionRoutes } from '../channels';
import type { Env } from '../shared/types';
import { requireWorkspaceAuth } from './route-auth';
import { readRouteQuery, routeResponse, unmatchedRoute } from './route-io';

export async function handleConnectionsRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<Response | null> {
  const unmatched = unmatchedRoute(connectionRoutes, request, url);
  if (unmatched) return unmatched;
  const auth = await requireWorkspaceAuth(request, env, portal);
  const { channel } = readRouteQuery(connectionRoutes.list, url);
  const connections = await listConnectionsWithBindings(env.DB, auth.tenant, {
    channel,
    canManage: auth.canManageWorkspace,
  });
  return routeResponse(connectionRoutes.list, { connections }, 200, {
    'cache-control': 'no-store',
  });
}
