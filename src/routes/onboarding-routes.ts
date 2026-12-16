import { loadWorkspaceAccess, saveOnboardingAgendaMode } from '../app/workspace/onboarding';
import { onboardingRoutes } from '../app/workspace/onboarding-contract';
import type { DispatchContext } from './dispatcher';
import { assertModuleEnabled, requireWorkspaceAuth, requireWorkspaceManager } from './route-auth';
import { matchRoute, readRouteBody, routeResponse, unmatchedRoute } from './route-io';

export async function handleOnboardingRoutes({ request, env, url, portal }: DispatchContext) {
  const unmatched = unmatchedRoute(onboardingRoutes, request, url);
  if (unmatched) return unmatched;
  if (matchRoute(onboardingRoutes.access, request, url)) {
    const { tenant } = await requireWorkspaceAuth(request, env, portal);
    return routeResponse(onboardingRoutes.access, {
      access: await loadWorkspaceAccess(env.DB, tenant),
    });
  }
  const { tenant, access, canManageWorkspace } = await requireWorkspaceManager(
    request,
    env,
    portal,
  );
  assertModuleEnabled(access.modules.agenda, 'A Agenda está desativada.');
  const body = await readRouteBody(onboardingRoutes.saveAgendaMode, request);
  return routeResponse(
    onboardingRoutes.saveAgendaMode,
    await saveOnboardingAgendaMode(env.DB, tenant, canManageWorkspace, body),
  );
}
