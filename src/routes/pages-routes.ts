import { connectionTab } from '../shared/dashboard-navigation';
import {
  loadPublishedPageOffers,
  makeLogoutCookie,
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
  type PageAction,
  type RequestPortalContext,
} from '../account';
import { authorizeWorkspace } from '../app/workspace/workspace-session';
import { AppError } from '../shared/errors';
import { SECURITY_HEADERS, htmlResponse } from '../shared/http';
import type { Env } from '../shared/types';
import { ADMIN_HTML } from '../views/admin';
import { inboxHtml } from '../views/inbox';
import { landingHtml } from '../views/landing';
import { legalPageHtml } from '../views/legal';
import { LOGIN_HTML } from '../views/login';
import { PAYMENT_RETURN_PATHS, paymentReturnHtml } from '../views/payment-return';
import { REGISTER_HTML } from '../views/register';
import { teamInviteHtml, teamLoginHtml } from '../views/team-auth';

function toPageResponse(action: PageAction, isSecure: boolean): Response {
  if (action.kind === 'not_found') {
    return htmlResponse(
      '<!DOCTYPE html><html lang="pt-BR"><body><h2>Página não encontrada</h2></body></html>',
      404,
    );
  }
  if (action.kind === 'html') return htmlResponse(action.html, action.status);
  if (action.clearCookie) {
    return new Response(null, {
      status: 302,
      headers: {
        ...SECURITY_HEADERS,
        Location: action.location,
        'Set-Cookie': makeLogoutCookie(isSecure),
      },
    });
  }
  return Response.redirect(action.location, 302);
}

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
  const isSecure = url.protocol === 'https:';

  if (url.pathname === '/checkout' && request.method === 'GET') {
    return toPageResponse(resolveCheckoutRedirect(url, portal), isSecure);
  }

  if (url.pathname === '/cadastro' || url.pathname === '/register') {
    const result = await resolveRegisterPage(request, env, url, portal);
    return result.kind === 'render'
      ? htmlResponse(REGISTER_HTML)
      : toPageResponse(result, isSecure);
  }

  if (url.pathname === '/admin') {
    try {
      await requireSuperAdmin(request, env, portal);
      return htmlResponse(ADMIN_HTML);
    } catch (error) {
      if (error instanceof AppError) {
        if (error.status === 404) return toPageResponse({ kind: 'not_found' }, isSecure);
        if (error.status === 401) return Response.redirect(`${url.origin}/login`, 302);
        if (error.status === 403) {
          return htmlResponse(
            `<!DOCTYPE html><html lang="pt-BR"><body style="font-family:sans-serif;background:#0b0f17;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center"><div><h2>Acesso restrito ao Super Admin</h2><p style="color:#94a3b8">Sua conta não possui permissão administrativa global.</p><a href="/home" style="color:#34d399">Voltar ao Painel</a></div></body></html>`,
            403,
          );
        }
      }
      throw error;
    }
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
    // Volta do cliente depois de pagar pelo link; nada do que vem na URL é lido nem mostrado.
    const paymentResult = PAYMENT_RETURN_PATHS[url.pathname];
    if (paymentResult) {
      const response = htmlResponse(paymentReturnHtml(paymentResult));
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
      return toPageResponse(await resolveTeamRootRedirect(request, env, url, portal), isSecure);
    }
    return htmlResponse(landingHtml(await loadPublishedPageOffers(env.DB)));
  }

  if (url.pathname === '/login') {
    const result = await resolveLoginPage(request, env, url, portal);
    if (result.kind === 'team_login') return htmlResponse(teamLoginHtml(result.team));
    if (result.kind === 'main_login') return htmlResponse(LOGIN_HTML);
    return toPageResponse(result, isSecure);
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
    return toPageResponse(await resolveHomeRedirect(request, env, url, portal), isSecure);
  }

  if (url.pathname === '/inbox' || url.pathname === '/painel') {
    return toPageResponse(
      await resolveLegacyInboxRedirect(request, env, url, portal, authorizeWorkspace),
      isSecure,
    );
  }

  // A Conta e as perguntas de criação abrem a mesma página; o painel abre as perguntas pelo endereço.
  const overviewMatch = url.pathname.match(/^\/([a-zA-Z0-9_-]+)\/(?:dashboard|novo-negocio)\/?$/);
  if (overviewMatch?.[1]) {
    const result = await resolveOverviewPage(request, env, url, isSecure, portal, overviewMatch[1]);
    return result.kind === 'render'
      ? renderInboxPage(result.context)
      : toPageResponse(result, isSecure);
  }

  const connections = url.pathname.match(/^\/([a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+)\/conexoes$/);
  const channel = url.searchParams.get('canal');
  if (
    request.method === 'GET' &&
    connections &&
    (channel === 'whatsapp' || channel === 'instagram')
  ) {
    return Response.redirect(
      new URL(`/${connections[1]}#${connectionTab(channel)}`, url).href,
      302,
    );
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
    return result.kind === 'render'
      ? renderInboxPage(result.context)
      : toPageResponse(result, isSecure);
  }

  return null;
}
