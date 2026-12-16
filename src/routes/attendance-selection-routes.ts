import type { RequestPortalContext } from '../account';
import {
  getAttendanceSelection,
  saveAttendanceSelection,
} from '../app/attendance/attendance-selection';
import { attendanceSelectionRoutes, DEFAULT_ATTENDANCE_PROFILE_ID } from '../attendance';
import type { Env } from '../shared/types';
import { requireWorkspaceManager } from './route-auth';
import {
  matchRoute,
  readRouteBody,
  readRouteQuery,
  routeResponse,
  unmatchedRoute,
} from './route-io';

const noStore = { 'cache-control': 'no-store' };

export async function handleAttendanceSelectionRoutes(
  request: Request,
  env: Env,
  portal: RequestPortalContext,
  url: URL,
) {
  const unmatched = unmatchedRoute(attendanceSelectionRoutes, request, url);
  if (unmatched) return unmatched;
  const { tenant, user } = await requireWorkspaceManager(request, env, portal);
  if (matchRoute(attendanceSelectionRoutes.read, request, url)) {
    const { attendanceId } = readRouteQuery(attendanceSelectionRoutes.read, url);
    const selection = await getAttendanceSelection(
      env.DB,
      tenant,
      attendanceId || DEFAULT_ATTENDANCE_PROFILE_ID,
    );
    return routeResponse(attendanceSelectionRoutes.read, { selection }, 200, noStore);
  }
  const input = await readRouteBody(attendanceSelectionRoutes.save, request);
  const selection = await saveAttendanceSelection(env.DB, tenant, input, user.id);
  return routeResponse(attendanceSelectionRoutes.save, { selection }, 200, noStore);
}
