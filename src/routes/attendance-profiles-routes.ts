import type { RequestPortalContext } from '../account';
import {
  createAttendanceProfile,
  listProfilesWithBindings,
  patchAttendanceProfile,
  pauseAllAccountAttendance,
  putAttendanceBinding,
  putProfileConsultiveRule,
} from '../app/attendance/attendance-profiles';
import { computeAttendanceImpact } from '../app/attendance/connection-impact';
import { attendanceProfileRoutes as routes } from '../attendance';
import type { Env } from '../shared/types';
import { requireWorkspaceManager } from './route-auth';
import { matchRoute, readIdParam, readRouteBody, routeResponse, unmatchedRoute } from './route-io';

const noStore = { 'cache-control': 'no-store' };

export async function handleAttendanceProfilesRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<Response | null> {
  const unmatched = unmatchedRoute(routes, request, url);
  if (unmatched) return unmatched;
  const { tenant, user } = await requireWorkspaceManager(request, env, portal);

  if (matchRoute(routes.list, request, url)) {
    const profiles = await listProfilesWithBindings(env.DB, tenant);
    return routeResponse(routes.list, { profiles }, 200, noStore);
  }
  if (matchRoute(routes.create, request, url)) {
    const body = await readRouteBody(routes.create, request);
    const { profile, created } = await createAttendanceProfile(env.DB, tenant, body);
    return routeResponse(routes.create, { profile }, created ? 201 : 200, noStore);
  }
  const rule = matchRoute(routes.saveRule, request, url);
  if (rule) {
    const body = await readRouteBody(routes.saveRule, request);
    const saved = await putProfileConsultiveRule(env.DB, tenant, rule.id, body, user.id);
    return routeResponse(routes.saveRule, saved, 200, noStore);
  }
  const profile = matchRoute(routes.update, request, url);
  if (profile) {
    const body = await readRouteBody(routes.update, request);
    const saved = await patchAttendanceProfile(env.DB, tenant, profile.id, body);
    return routeResponse(routes.update, saved, 200, noStore);
  }
  const binding = matchRoute(routes.saveBinding, request, url);
  if (binding) {
    const channelAccountId = readIdParam(binding.channelAccountId, 'Conexão inválida.');
    const body = await readRouteBody(routes.saveBinding, request);
    const saved = await putAttendanceBinding(env.DB, tenant, channelAccountId, body, user.id);
    return routeResponse(routes.saveBinding, saved, 200, noStore);
  }
  if (matchRoute(routes.previewImpact, request, url)) {
    const body = await readRouteBody(routes.previewImpact, request);
    const preview = await computeAttendanceImpact(env.DB, tenant, body);
    return routeResponse(routes.previewImpact, preview, 200, noStore);
  }
  if (matchRoute(routes.pauseAll, request, url)) {
    const body = await readRouteBody(routes.pauseAll, request);
    const paused = await pauseAllAccountAttendance(env.DB, tenant, body, user.id);
    return routeResponse(routes.pauseAll, paused, 200, noStore);
  }
  return null;
}
