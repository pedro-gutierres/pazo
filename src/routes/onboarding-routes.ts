import { agendaModeBody } from '../agenda';
import { loadWorkspaceAccess, saveOnboardingAgendaMode } from '../app/workspace/onboarding';
import { jsonResponse, readJsonBody } from '../shared/http';
import type { DispatchContext } from './dispatcher';
import { assertModuleEnabled, requireWorkspaceAuth, requireWorkspaceManager } from './route-auth';

export async function handleOnboardingRoutes({ request, env, url, portal }: DispatchContext) {
  if (url.pathname === '/api/onboarding' && request.method === 'GET') {
    const { tenant } = await requireWorkspaceAuth(request, env, portal);
    return jsonResponse({ access: await loadWorkspaceAccess(env.DB, tenant) });
  }
  if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
  const { tenant, access, canManageWorkspace } = await requireWorkspaceManager(
    request,
    env,
    portal,
  );
  if (url.pathname !== '/api/onboarding/agenda')
    return jsonResponse({ error: 'Rota não encontrada.' }, 404);
  assertModuleEnabled(access.modules.agenda, 'A Agenda está desativada.');
  const body = await readJsonBody(request, agendaModeBody, 32 * 1024);
  return jsonResponse(await saveOnboardingAgendaMode(env.DB, tenant, canManageWorkspace, body));
}
