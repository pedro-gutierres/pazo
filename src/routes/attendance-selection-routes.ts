import type { RequestPortalContext } from '../account';
import {
  getAttendanceSelection,
  saveAttendanceSelection,
} from '../app/attendance/attendance-selection';
import { requireSession } from '../app/workspace/workspace-session';
import { attendanceSelectionBody, DEFAULT_ATTENDANCE_PROFILE_ID } from '../attendance';
import { jsonResponse, readJsonBody } from '../shared/http';
import type { Env } from '../shared/types';

const noStore = { 'cache-control': 'no-store' };

export async function handleAttendanceSelectionRoutes(
  request: Request,
  env: Env,
  portal: RequestPortalContext,
  url?: URL,
) {
  const auth = await requireSession(request, env, portal);
  if (!auth.canManageWorkspace)
    return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);
  const { tenant } = auth;
  if (request.method === 'GET') {
    const rawId = url?.searchParams.get('attendanceId')?.trim();
    if (rawId !== undefined && rawId !== '' && !/^[a-zA-Z0-9_-]{1,80}$/.test(rawId)) {
      return jsonResponse({ error: 'Atendimento inválido.' }, 400, noStore);
    }
    const selection = await getAttendanceSelection(
      env.DB,
      tenant,
      rawId || DEFAULT_ATTENDANCE_PROFILE_ID,
    );
    return jsonResponse({ selection }, 200, noStore);
  }
  if (request.method !== 'PUT') return jsonResponse({ error: 'Método não permitido.' }, 405);
  const input = await readJsonBody(request, attendanceSelectionBody, 96 * 1024);
  return jsonResponse(
    { selection: await saveAttendanceSelection(env.DB, tenant, input, auth.user.id) },
    200,
    noStore,
  );
}
