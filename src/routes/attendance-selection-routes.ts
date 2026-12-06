import { requireSession, type RequestPortalContext } from '../account';
import { readAttendanceSelection, saveAttendanceSelection } from '../app/attendance-selection';
import { attendanceSelectionBody } from '../app/attendance-selection-contract';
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
