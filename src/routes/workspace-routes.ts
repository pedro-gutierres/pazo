import {
  getWorkspaceDetails,
  growWorkspace,
  listUserWorkspaces,
  updateWorkspace,
  workspaceRoutes,
  type RequestPortalContext,
} from '../account';
import { attendanceActivationRoutes } from '../attendance';
import {
  reviewAccountActivation,
  toggleAccountActivation,
} from '../app/attendance/attendance-activation';
import { createBusinessFromNiche } from '../app/workspace/business-creation';
import { businessCreationRoutes } from '../app/workspace/business-creation-contract';
import { accountOffer } from '../billing';
import { loadWorkspaceHome } from '../app/workspace/workspace-home';
import { workspaceHomeRoute } from '../app/workspace/workspace-home-contract';
import { workspaceSetupRoutes } from '../app/workspace/workspace-setup-contract';
import { saveWorkspaceSetup, startWorkspaceSetup } from '../app/workspace/workspace-setup-save';
import { AppError } from '../shared/errors';
import { jsonResponse } from '../shared/http';
import type { Env } from '../shared/types';
import {
  requireAccountAuth,
  requireBillingOwner,
  requireHomeAccess,
  requireWorkspaceManager,
} from './route-auth';
import {
  matchRoute,
  readRouteBody,
  readRouteQuery,
  routeResponse,
  unmatchedRoute,
} from './route-io';

const noStore = { 'cache-control': 'no-store' };

const accountLevelRoutes = { list: workspaceRoutes.list, create: businessCreationRoutes.create };
const ownerRoutes = { grow: workspaceRoutes.grow };
const managerRoutes = {
  home: workspaceHomeRoute,
  saveSetup: workspaceSetupRoutes.save,
  startSetup: workspaceSetupRoutes.start,
  details: workspaceRoutes.details,
  update: workspaceRoutes.update,
  review: attendanceActivationRoutes.review,
  toggle: attendanceActivationRoutes.toggle,
};

export async function handleWorkspaceRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
): Promise<Response | null> {
  const unmatched = unmatchedRoute([accountLevelRoutes, ownerRoutes, managerRoutes], request, url);
  if (unmatched) return unmatched;
  try {
    return (
      (await handleAccountLevel(request, env, url, portal)) ??
      (await handleOwner(request, env, url, portal)) ??
      (await handleManager(request, env, url, portal))
    );
  } catch (error) {
    if (error instanceof AppError) throw error;
    const message =
      error instanceof Error ? error.message : 'Não foi possível concluir a operação.';
    return jsonResponse({ error: message }, 400);
  }
}

/** Lista e cria negócios da conta, sem negócio aberto. */
async function handleAccountLevel(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
): Promise<Response | null> {
  if (url.pathname !== workspaceRoutes.list.path) return null;
  const { user, portal: activePortal } = await requireAccountAuth(request, env, portal);
  if (matchRoute(accountLevelRoutes.list, request, url)) {
    const [workspaces, offer] = await Promise.all([
      listUserWorkspaces(env.DB, user.id, activePortal),
      // Na equipe de outra conta ninguém cria negócio: não há limite a mostrar.
      activePortal.kind === 'team' ? null : accountOffer(env.DB, user.id),
    ]);
    return routeResponse(accountLevelRoutes.list, {
      workspaces,
      userSlug: user.slug,
      workspaceLimit: offer?.workspaces ?? null,
    });
  }
  if (activePortal.kind === 'team') {
    return jsonResponse(
      { error: 'Só quem criou a conta pode criar negócios, entrando por pazo.dev.' },
      403,
    );
  }
  const body = await readRouteBody(accountLevelRoutes.create, request);
  const created = await createBusinessFromNiche(env, user.id, body);
  return routeResponse(accountLevelRoutes.create, created, 201);
}

/** Cresce o modelo do negócio: só o titular. */
async function handleOwner(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
): Promise<Response | null> {
  if (!matchRoute(ownerRoutes.grow, request, url)) return null;
  const { tenant, user } = await requireBillingOwner(request, env, portal);
  const body = await readRouteBody(ownerRoutes.grow, request);
  const grown = await growWorkspace(env.DB, tenant, user.id, body.preset_id);
  return routeResponse(ownerRoutes.grow, grown, 200, noStore);
}

/** Início, configurações e ativação da IA: quem administra o negócio. */
async function handleManager(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
): Promise<Response | null> {
  if (matchRoute(managerRoutes.home, request, url)) {
    const { tenant, user, canManageWorkspace } = await requireHomeAccess(request, env, portal);
    const home = await loadWorkspaceHome(env, tenant, user.id, canManageWorkspace);
    return routeResponse(managerRoutes.home, home, 200, noStore);
  }
  const context = await requireWorkspaceManager(request, env, portal);
  const { tenant, user } = context;
  if (matchRoute(managerRoutes.saveSetup, request, url)) {
    const body = await readRouteBody(managerRoutes.saveSetup, request);
    const home = await saveWorkspaceSetup(env, tenant, user.id, body);
    return routeResponse(managerRoutes.saveSetup, home, 200, noStore);
  }
  if (matchRoute(managerRoutes.startSetup, request, url))
    return routeResponse(
      managerRoutes.startSetup,
      await startWorkspaceSetup(env, tenant, user.id),
      200,
      noStore,
    );
  if (matchRoute(managerRoutes.details, request, url)) {
    const details = await getWorkspaceDetails(env.DB, tenant, context.canManageBilling);
    return routeResponse(managerRoutes.details, details);
  }
  if (matchRoute(managerRoutes.update, request, url)) {
    const body = await readRouteBody(managerRoutes.update, request);
    return routeResponse(managerRoutes.update, await updateWorkspace(env.DB, tenant, body));
  }
  if (matchRoute(managerRoutes.review, request, url)) {
    const { channelAccountId } = readRouteQuery(managerRoutes.review, url);
    const review = await reviewAccountActivation(env.DB, tenant, user.id, channelAccountId);
    return routeResponse(managerRoutes.review, review, 200, noStore);
  }
  if (matchRoute(managerRoutes.toggle, request, url)) {
    const body = await readRouteBody(managerRoutes.toggle, request);
    const result = await toggleAccountActivation(env.DB, tenant, user.id, body);
    return routeResponse(managerRoutes.toggle, result, 200, noStore);
  }
  return null;
}
