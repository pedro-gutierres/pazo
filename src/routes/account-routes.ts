import {
  authEmailBody,
  confirmPasswordReset,
  getAdminOverview,
  handleAdminRequest,
  handleRegistrationVerification,
  inspectAuthSession,
  loginAccount,
  loginBody,
  logoutAllSessions,
  logoutSession,
  passwordResetBody,
  registerAccount,
  registrationBody,
  registrationVerifyBody,
  requestPasswordReset,
  type RequestPortalContext,
} from '../account';
import { loadWorkspaceAccess } from '../app/onboarding';
import { authorizeWorkspace } from '../app/workspace-session';
import { listAdminOverview } from '../app/tenant';
import { jsonResponse, readJsonBody } from '../shared/http';
import type { Env } from '../shared/types';

export { runDayBeforeConfirmations } from '../app/scheduler';

const AUTH_BODY_LIMIT = 32 * 1024;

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
    return handleRegistrationVerification(body, env, url.pathname);
  }

  if (url.pathname === '/api/auth/register') {
    if (portal.kind !== 'main') {
      return jsonResponse({ error: 'Cadastro indisponível neste portal.' }, 404);
    }
    const body = await readJsonBody(request, registrationBody, AUTH_BODY_LIMIT);
    return registerAccount(body, env, isSecure);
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
    return loginAccount(request, env, isSecure, portal, () =>
      readJsonBody(request, loginBody, AUTH_BODY_LIMIT),
    );
  }

  if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
    return logoutSession(isSecure);
  }

  if (url.pathname === '/api/auth/logout-all' && request.method === 'POST') {
    return logoutAllSessions(request, env, isSecure, portal);
  }

  if (url.pathname === '/api/auth/forgot-password' && request.method === 'POST') {
    return requestPasswordReset(request, env, url, portal, () =>
      readJsonBody(request, authEmailBody, AUTH_BODY_LIMIT),
    );
  }

  if (url.pathname === '/api/auth/reset-password' && request.method === 'POST') {
    return confirmPasswordReset(request, env, () =>
      readJsonBody(request, passwordResetBody, AUTH_BODY_LIMIT),
    );
  }

  if (url.pathname === '/api/auth/me') {
    return inspectAuthSession(request, env, isSecure, portal, {
      authorizeWorkspace,
      loadWorkspaceAccess,
    });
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
    return getAdminOverview(request, env, portal, listAdminOverview);
  }

  if (url.pathname.startsWith('/api/admin/')) {
    return handleAdminRequest(request, env, url, portal);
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
