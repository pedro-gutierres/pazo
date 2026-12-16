import {
  authRoutes,
  confirmPasswordReset,
  confirmRegistrationCode,
  inspectAuthSession,
  loginAccount,
  logoutAllSessions,
  makeLogoutCookie,
  makeSessionCookie,
  registerAccount,
  registrationRoutes,
  requestPasswordReset,
  requestRegistrationCode,
  requireSuperAdmin,
  type RequestPortalContext,
} from '../account';
import { loadWorkspaceAccess } from '../app/workspace/onboarding';
import { adminOverview } from '../app/workspace/admin-overview';
import { adminOverviewRoute } from '../app/workspace/admin-overview-contract';
import { authorizeWorkspace } from '../app/workspace/workspace-session';
import { jsonResponse } from '../shared/http';
import { logError } from '../shared/log';
import type { Env } from '../shared/types';
import { handleAdminBillingRoutes } from './admin-billing-routes';
import { matchRoute, readRouteBody, routeResponse } from './route-io';

const noStore = { 'Cache-Control': 'no-store' };

export async function handleRegistrationRoutes(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean,
): Promise<Response | null> {
  if (matchRoute(registrationRoutes.requestCode, request, url)) {
    const body = await readRouteBody(registrationRoutes.requestCode, request);
    return routeResponse(registrationRoutes.requestCode, await requestRegistrationCode(body, env));
  }
  if (matchRoute(registrationRoutes.confirmCode, request, url)) {
    const body = await readRouteBody(registrationRoutes.confirmCode, request);
    return routeResponse(registrationRoutes.confirmCode, await confirmRegistrationCode(body, env));
  }
  if (matchRoute(registrationRoutes.register, request, url)) {
    const body = await readRouteBody(registrationRoutes.register, request);
    const result = await registerAccount(body, env);
    return routeResponse(registrationRoutes.register, result.payload, 201, {
      'Set-Cookie': makeSessionCookie(result.sessionToken, isSecure),
    });
  }
  return null;
}

export async function handleAuthRoutes(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean,
  portal: RequestPortalContext,
): Promise<Response | null> {
  const signedOut = { 'Set-Cookie': makeLogoutCookie(isSecure) };

  if (matchRoute(authRoutes.login, request, url)) {
    const result = await loginAccount(request, env, portal, () =>
      readRouteBody(authRoutes.login, request),
    );
    return routeResponse(authRoutes.login, result.payload, 200, {
      'Set-Cookie': makeSessionCookie(result.sessionToken, isSecure),
    });
  }
  if (matchRoute(authRoutes.logout, request, url)) {
    return routeResponse(authRoutes.logout, { success: true }, 200, signedOut);
  }
  if (matchRoute(authRoutes.logoutAll, request, url)) {
    const result = await logoutAllSessions(request, env, portal);
    return routeResponse(authRoutes.logoutAll, result, 200, signedOut);
  }
  if (matchRoute(authRoutes.requestPasswordReset, request, url)) {
    const result = await requestPasswordReset(request, env, url, portal, () =>
      readRouteBody(authRoutes.requestPasswordReset, request),
    );
    return routeResponse(authRoutes.requestPasswordReset, result);
  }
  if (matchRoute(authRoutes.resetPassword, request, url)) {
    const result = await confirmPasswordReset(request, env, () =>
      readRouteBody(authRoutes.resetPassword, request),
    );
    return routeResponse(authRoutes.resetPassword, result);
  }
  if (matchRoute(authRoutes.session, request, url)) {
    const result = await inspectAuthSession(request, env, portal, {
      authorizeWorkspace,
      loadWorkspaceAccess,
    });
    return result.authenticated
      ? routeResponse(authRoutes.session, result, 200, noStore)
      : jsonResponse(result, 401, signedOut);
  }
  return null;
}

export async function handleAdminRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<Response | null> {
  if (matchRoute(adminOverviewRoute, request, url)) {
    await requireSuperAdmin(request, env, portal);
    try {
      return routeResponse(adminOverviewRoute, await adminOverview(env.DB), 200, noStore);
    } catch (err) {
      logError('API_ROUTE_FAILED', {
        error: err,
        details: { method: 'GET', route: '/api/admin/overview' },
      });
      return jsonResponse({ error: 'Erro ao carregar visão global.' }, 500);
    }
  }

  if (url.pathname.startsWith('/api/admin/')) {
    await requireSuperAdmin(request, env, portal);
    if (url.pathname === '/api/admin/billing' || url.pathname.startsWith('/api/admin/billing/')) {
      return handleAdminBillingRoutes(request, env, url);
    }
    return jsonResponse({ error: 'Painel de monitoramento somente leitura.' }, 405);
  }

  return null;
}
