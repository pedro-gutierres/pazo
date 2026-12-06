import type { RequestPortalContext } from '../account';
import { saveAttendanceSelection } from '../app/attendance-selection';
import { requireSession } from '../app/workspace-session';
import { attendanceSelectionBody, readAttendanceSelection } from '../attendance';
import { jsonResponse, readJsonBody } from '../shared/http';
import type { Env } from '../shared/types';

export async function handleAttendanceSelectionRoutes(
  request: Request,
  env: Env,
  portal: RequestPortalContext,
) {
  const auth = await requireSession(request, env, portal);
  if ('response' in auth) return auth.response;
  if (!auth.canManageWorkspace)
    return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);
  const { tenant } = auth;
  if (request.method === 'GET')
    return jsonResponse({
      selection: readAttendanceSelection(tenant.attendance_selection_snapshot),
    });
  if (request.method !== 'PUT') return jsonResponse({ error: 'Método não permitido.' }, 405);
  const input = await readJsonBody(request, attendanceSelectionBody, 96 * 1024);
  return jsonResponse({ selection: await saveAttendanceSelection(env.DB, tenant, input) });
}
