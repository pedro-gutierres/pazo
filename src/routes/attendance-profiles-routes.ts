import * as v from 'valibot';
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
import { requireSession } from '../app/workspace/workspace-session';
import {
  attendanceImpactBody,
  createAttendanceProfileBody,
  patchAttendanceProfileBody,
  pauseAllAttendanceBody,
  putAttendanceBindingBody,
  putProfileRuleBody,
} from '../attendance';
import { channelAccountIdParam } from '../channels';
import { jsonResponse, readJsonBody } from '../shared/http';
import type { Env } from '../shared/types';

const BODY_LIMIT = 64 * 1024;
const noStore = { 'cache-control': 'no-store' };

export async function handleAttendanceProfilesRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<Response | null> {
  const path = url.pathname;
  const auth = await requireSession(request, env, portal);
  if (!auth.canManageWorkspace) {
    return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403, noStore);
  }
  const { tenant } = auth;
  const method = request.method;

  if (path === '/api/attendance/profiles') {
    if (method === 'GET') {
      return jsonResponse(
        { profiles: await listProfilesWithBindings(env.DB, tenant) },
        200,
        noStore,
      );
    }
    if (method === 'POST') {
      const body = await readJsonBody(request, createAttendanceProfileBody, BODY_LIMIT);
      const result = await createAttendanceProfile(env.DB, tenant, body);
      return jsonResponse({ profile: result.profile }, result.created ? 201 : 200, noStore);
    }
    return jsonResponse({ error: 'Método não permitido.' }, 405, noStore);
  }

  const profileRuleMatch = path.match(/^\/api\/attendance\/profiles\/([a-zA-Z0-9_-]{1,80})\/rule$/);
  if (profileRuleMatch) {
    if (method !== 'PUT') return jsonResponse({ error: 'Método não permitido.' }, 405, noStore);
    const body = await readJsonBody(request, putProfileRuleBody, BODY_LIMIT);
    return jsonResponse(
      await putProfileConsultiveRule(env.DB, tenant, profileRuleMatch[1]!, body, auth.user.id),
      200,
      noStore,
    );
  }

  const profileMatch = path.match(/^\/api\/attendance\/profiles\/([a-zA-Z0-9_-]{1,80})$/);
  if (profileMatch) {
    if (method !== 'PATCH') return jsonResponse({ error: 'Método não permitido.' }, 405, noStore);
    const body = await readJsonBody(request, patchAttendanceProfileBody, BODY_LIMIT);
    return jsonResponse(
      await patchAttendanceProfile(env.DB, tenant, profileMatch[1]!, body),
      200,
      noStore,
    );
  }

  const bindingMatch = path.match(/^\/api\/attendance\/bindings\/([^/]+)$/);
  if (bindingMatch) {
    if (method !== 'PUT') return jsonResponse({ error: 'Método não permitido.' }, 405, noStore);
    const parsedId = v.safeParse(channelAccountIdParam, bindingMatch[1]);
    if (!parsedId.success) return jsonResponse({ error: 'Conexão inválida.' }, 400, noStore);
    const body = await readJsonBody(request, putAttendanceBindingBody, BODY_LIMIT);
    return jsonResponse(
      await putAttendanceBinding(env.DB, tenant, parsedId.output, body, auth.user.id),
      200,
      noStore,
    );
  }

  if (path === '/api/attendance/impact') {
    if (method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405, noStore);
    const body = await readJsonBody(request, attendanceImpactBody, BODY_LIMIT);
    return jsonResponse(await computeAttendanceImpact(env.DB, tenant, body), 200, noStore);
  }

  if (path === '/api/attendance/pause-all') {
    if (method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405, noStore);
    const body = await readJsonBody(request, pauseAllAttendanceBody, BODY_LIMIT);
    return jsonResponse(
      await pauseAllAccountAttendance(env.DB, tenant, body, auth.user.id),
      200,
      noStore,
    );
  }

  return null;
}
