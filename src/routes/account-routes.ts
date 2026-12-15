import {
  authEmailBody,
  confirmPasswordReset,
  handleRegistrationVerification,
  inspectAuthSession,
  loginAccount,
  loginBody,
  logoutAllSessions,
  makeLogoutCookie,
  makeSessionCookie,
  passwordResetBody,
  registerAccount,
  registrationBody,
  registrationVerifyBody,
  requestPasswordReset,
  requireSuperAdmin,
  type RequestPortalContext,
} from '../account';
import { loadWorkspaceAccess } from '../app/workspace/onboarding';
import { adminOverview } from '../app/workspace/admin-overview';
import { authorizeWorkspace } from '../app/workspace/workspace-session';
import { jsonResponse, readJsonBody } from '../shared/http';
import { logError } from '../shared/log';
import type { Env } from '../shared/types';
import { handleAdminBillingRoutes } from './admin-billing-routes';

export { runDayBeforeConfirmations } from '../app/runtime/scheduler';

const AUTH_BODY_LIMIT = 32 * 1024;
const noStore = { 'Cache-Control': 'no-store' };

export async function handleRegistrationRoutes(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean,
  portal: RequestPortalContext,
): Promise<Response | null> {
  if (request.method !== 'POST') return null;

  if (url.pathname === '/api/auth/register/code' || url.pathname === '/api/auth/register/verify') {
    if (portal.kind !== 'main') {
      return jsonResponse({ error: 'Cadastro indisponível neste portal.' }, 404);
    }
    const schema =
      url.pathname === '/api/auth/register/verify' ? registrationVerifyBody : authEmailBody;
    const body = await readJsonBody(request, schema, AUTH_BODY_LIMIT);
    return jsonResponse(await handleRegistrationVerification(body, env, url.pathname));
  }

  if (url.pathname === '/api/auth/register') {
    if (portal.kind !== 'main') {
      return jsonResponse({ error: 'Cadastro indisponível neste portal.' }, 404);
    }
    const body = await readJsonBody(request, registrationBody, AUTH_BODY_LIMIT);
    const result = await registerAccount(body, env);
    return jsonResponse(result.payload, 201, {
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
  if (url.pathname === '/api/auth/login' && request.method === 'POST') {
    const result = await loginAccount(request, env, portal, () =>
      readJsonBody(request, loginBody, AUTH_BODY_LIMIT),
    );
    return jsonResponse(result.payload, 200, {
      'Set-Cookie': makeSessionCookie(result.sessionToken, isSecure),
    });
  }

  if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
    return jsonResponse({ success: true }, 200, { 'Set-Cookie': makeLogoutCookie(isSecure) });
  }

  if (url.pathname === '/api/auth/logout-all' && request.method === 'POST') {
    const result = await logoutAllSessions(request, env, portal);
    return jsonResponse(result, 200, { 'Set-Cookie': makeLogoutCookie(isSecure) });
  }

  if (url.pathname === '/api/auth/forgot-password' && request.method === 'POST') {
    const result = await requestPasswordReset(request, env, url, portal, () =>
      readJsonBody(request, authEmailBody, AUTH_BODY_LIMIT),
    );
    return jsonResponse(result);
  }

  if (url.pathname === '/api/auth/reset-password' && request.method === 'POST') {
    const result = await confirmPasswordReset(request, env, () =>
      readJsonBody(request, passwordResetBody, AUTH_BODY_LIMIT),
    );
    return jsonResponse(result);
  }

  if (url.pathname === '/api/auth/me') {
    const result = await inspectAuthSession(request, env, portal, {
      authorizeWorkspace,
      loadWorkspaceAccess,
    });
    if (!result.authenticated) {
      return jsonResponse(result, 401, { 'Set-Cookie': makeLogoutCookie(isSecure) });
    }
    return jsonResponse(result, 200, noStore);
  }

  return null;
}

export async function handleAdminRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<Response | null> {
  if (url.pathname === '/api/admin/overview' && request.method === 'GET') {
    await requireSuperAdmin(request, env, portal);
    try {
      return jsonResponse(await adminOverview(env.DB), 200, noStore);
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
      return handleAdminBillingRoutes(request, env);
    }
    return jsonResponse({ error: 'Painel de monitoramento somente leitura.' }, 405);
  }

  return null;
}

export async function handleAccountRoutes(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean,
  portal: RequestPortalContext,
): Promise<Response | null> {
  return (
    (await handleRegistrationRoutes(request, env, url, isSecure, portal)) ??
    (await handleAuthRoutes(request, env, url, isSecure, portal)) ??
    (await handleAdminRoutes(request, env, url, portal))
  );
}
