import {
  loadPublishedPageOffers,
  requireSuperAdmin,
  resolveCheckoutRedirect,
  resolveHomeRedirect,
  resolveLegacyInboxRedirect,
  resolveLoginPage,
  resolveOverviewPage,
  resolveRegisterPage,
  resolveTeamRootRedirect,
  resolveWorkspacePage,
  type InboxPageContext,
  type RequestPortalContext,
} from '../account';
import { authorizeWorkspace } from '../app/workspace-session';
import { SECURITY_HEADERS, htmlResponse } from '../shared/http';
import type { Env } from '../shared/types';
import { ADMIN_HTML } from '../views/admin';
import { inboxHtml } from '../views/inbox';
import { landingHtml } from '../views/landing';
import { legalPageHtml } from '../views/legal';
import { LOGIN_HTML } from '../views/login';
import { REGISTER_HTML } from '../views/register';
import { teamInviteHtml, teamLoginHtml } from '../views/team-auth';

function renderInboxPage(context: InboxPageContext): Response {
  return htmlResponse(
    inboxHtml(
      context.offers,
      context.userSlug,
      context.activeWorkspaceSlug,
      context.userName,
      context.portalSummary,
    ),
    200,
    { 'Set-Cookie': context.sessionCookie },
  );
}

export async function handleMainOnlyPageRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<Response | null> {
  if (url.pathname === '/checkout' && request.method === 'GET') {
    return resolveCheckoutRedirect(url, portal);
  }

  if (url.pathname === '/cadastro' || url.pathname === '/register') {
    const result = await resolveRegisterPage(request, env, url, portal);
    if (result.kind === 'response') return result.response;
    return htmlResponse(REGISTER_HTML);
  }

  if (url.pathname === '/admin') {
    const auth = await requireSuperAdmin(request, env, true, portal);
    if ('response' in auth) return auth.response;
    return htmlResponse(ADMIN_HTML);
  }

  return null;
}

export async function handlePageRoutes(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean,
  portal: RequestPortalContext,
): Promise<Response | null> {
  if (url.pathname === '/health') {
    return new Response('ok', { headers: SECURITY_HEADERS });
  }

  if (portal.kind === 'main' && (request.method === 'GET' || request.method === 'HEAD')) {
    const legalHtml = legalPageHtml(url.pathname);
    if (legalHtml !== null) {
      const response = htmlResponse(legalHtml);
      return request.method === 'HEAD' ? new Response(null, response) : response;
    }
  }

  // Convite no subdomínio da equipe (/convite/:token)
  const inviteMatch = url.pathname.match(/^\/convite\/([^/]+)\/?$/);
  if (inviteMatch?.[1]) {
    if (portal.kind !== 'team') {
      return htmlResponse(
        '<!DOCTYPE html><html lang="pt-BR"><body><h2>Link de convite inválido</h2></body></html>',
        404,
      );
    }
    return htmlResponse(teamInviteHtml(portal.team, decodeURIComponent(inviteMatch[1])));
  }

  const mainOnly = await handleMainOnlyPageRoutes(request, env, url, portal);
  if (mainOnly) return mainOnly;

  // Landing em pazo.dev; redireciona para login/painel no portal da equipe
  if (url.pathname === '/') {
    if (portal.kind === 'team') {
      return resolveTeamRootRedirect(request, env, url, portal);
    }
    return htmlResponse(landingHtml(await loadPublishedPageOffers(env.DB)));
  }

  if (url.pathname === '/login') {
    const result = await resolveLoginPage(request, env, url, portal);
    if (result.kind === 'response') return result.response;
    return htmlResponse(result.kind === 'team_login' ? teamLoginHtml(result.team) : LOGIN_HTML);
  }

  if (
    url.pathname === '/esqueci-senha' ||
    url.pathname === '/recuperar-senha' ||
    url.pathname === '/reset-password'
  ) {
    return Response.redirect(
      `${url.origin}/login${url.search ? url.search : '?action=forgot'}`,
      302,
    );
  }

  if (url.pathname === '/home') {
    return resolveHomeRedirect(request, env, url, isSecure, portal);
  }

  if (url.pathname === '/inbox' || url.pathname === '/painel') {
    return resolveLegacyInboxRedirect(request, env, url, isSecure, portal, authorizeWorkspace);
  }

  const overviewMatch = url.pathname.match(/^\/([a-zA-Z0-9_-]+)\/dashboard\/?$/);
  if (overviewMatch?.[1]) {
    const result = await resolveOverviewPage(request, env, url, isSecure, portal, overviewMatch[1]);
    return result.kind === 'response' ? result.response : renderInboxPage(result.context);
  }

  const wsMatch = url.pathname.match(/^\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_-]+)(?:\/inbox)?\/?$/);
  if (wsMatch?.[1] && wsMatch[2]) {
    const result = await resolveWorkspacePage(
      request,
      env,
      url,
      isSecure,
      portal,
      wsMatch[1],
      wsMatch[2],
      authorizeWorkspace,
    );
    if (!result) return null;
    return result.kind === 'response' ? result.response : renderInboxPage(result.context);
  }

  return null;
}
