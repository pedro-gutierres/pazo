import * as v from 'valibot';
import type { RequestPortalContext } from '../account';
import { listConnectionsWithBindings } from '../app/attendance/attendance-profiles';
import { requireSession } from '../app/workspace/workspace-session';
import { connectionChannelQuery } from '../channels';
import { jsonResponse } from '../shared/http';
import type { Env } from '../shared/types';

const noStore = { 'cache-control': 'no-store' };

export async function handleConnectionsRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<Response | null> {
  if (url.pathname !== '/api/connections') return null;
  if (request.method !== 'GET')
    return jsonResponse({ error: 'Método não permitido.' }, 405, noStore);
  const auth = await requireSession(request, env, portal);
  const rawChannel = url.searchParams.get('channel') ?? undefined;
  const parsed = v.safeParse(connectionChannelQuery, rawChannel);
  if (!parsed.success) return jsonResponse({ error: 'Canal inválido.' }, 400, noStore);
  const connections = await listConnectionsWithBindings(env.DB, auth.tenant, {
    channel: parsed.output,
    canManage: auth.canManageWorkspace,
  });
  return jsonResponse({ connections }, 200, noStore);
}
