import { accountOverviewPath, connectionTab } from '../shared/dashboard-navigation';
import { publishedOffers } from '../billing/plans';
import type { Env, PortalContextSummary, Tenant, WorkspaceRole } from '../shared/types';
import { getUserById, type UserRecord } from '../db';
import {
  getSessionFromRequest,
  createSessionToken,
  isSessionVersionValid,
  makeSessionCookie,
  makeLogoutCookie,
  isSuperAdminAuthorized,
  type SessionUser,
} from '../account/auth';
import { SECURITY_HEADERS, htmlResponse } from '../shared/http';
import { landingHtml } from '../views/landing';
import { legalPageHtml } from '../views/legal';
import { LOGIN_HTML } from '../views/login';
import { REGISTER_HTML } from '../views/register';
import { inboxHtml } from '../views/inbox';
import { ADMIN_HTML } from '../views/admin';
import { teamInviteHtml, teamLoginHtml } from '../views/team-auth';
import { authorizeWorkspace, requireSuperAdmin } from '../account/api-auth';
import { generateUserSlug } from '../shared/slug';
import type { RequestPortalContext } from '../account/portal-host';
import {
  findFirstAccessibleWorkspaceSlugInTeam,
  resolvePortalLandingPath,
  resolveUserTeamRole,
} from '../account/team-access';

async function resolvePageSession(
  request: Request,
  env: Env,
  portal: RequestPortalContext,
): Promise<{ session: SessionUser; dbUser: UserRecord; teamRole: WorkspaceRole | null } | null> {
  if (portal.kind === 'unknown_subdomain') return null;
  const session = await getSessionFromRequest(request, env.AUTH_SECRET);
  if (!session) return null;
  const dbUser = await getUserById(env.DB, session.userId);
  if (!dbUser || dbUser.active === 0 || !isSessionVersionValid(session, dbUser)) return null;

  if (portal.kind === 'main') {
    if (session.teamId) return null;
    if (
      dbUser.account_kind === 'team_only' &&
      !isSuperAdminAuthorized(dbUser.email, dbUser.role, env)
    )
      return null;
    return { session, dbUser, teamRole: null };
  }

  if (session.teamId !== portal.team.id) return null;
  const teamRole = await resolveUserTeamRole(env.DB, portal.team, dbUser.id);
  if (!teamRole) return null;
  return { session, dbUser, teamRole };
}

async function ensureUserSlug(db: D1Database, dbUser: UserRecord): Promise<string> {
  if (dbUser.slug) return dbUser.slug;
  const slug = generateUserSlug();
  await db.prepare('UPDATE users SET slug = ?1 WHERE id = ?2').bind(slug, dbUser.id).run();
  dbUser.slug = slug;
  return slug;
}

function buildPortalSummary(
  portal: RequestPortalContext,
  teamRole: WorkspaceRole | null,
): PortalContextSummary {
  if (portal.kind === 'team') {
    return {
      kind: 'team',
      teamId: portal.team.id,
      teamName: portal.team.name,
      teamSlug: portal.team.slug,
      teamRole,
    };
  }
  return { kind: 'main' };
}

function redirectToLoginClearingCookie(url: URL, isSecure: boolean): Response {
  return new Response(null, {
    status: 302,
    headers: {
      ...SECURITY_HEADERS,
      Location: `${url.origin}/login`,
      'Set-Cookie': makeLogoutCookie(isSecure),
    },
  });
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
  const inviteMatch = /^\/convite\/([^/]+)\/?$/.exec(url.pathname);
  if (inviteMatch) {
    if (portal.kind !== 'team') {
      return htmlResponse(
        '<!DOCTYPE html><html lang="pt-BR"><body><h2>Link de convite inválido</h2></body></html>',
        404,
      );
    }
    return htmlResponse(teamInviteHtml(portal.team, decodeURIComponent(inviteMatch[1])));
  }

  if (url.pathname === '/checkout' && request.method === 'GET') {
    if (portal.kind !== 'main') {
      return htmlResponse(
        '<!DOCTYPE html><html lang="pt-BR"><body><h2>Página não encontrada</h2></body></html>',
        404,
      );
    }
    const target = new URL('/inbox', url.origin);
    const workspace = url.searchParams.get('workspace');
    const plan = url.searchParams.get('plan');
    const cycle = url.searchParams.get('cycle');
    if (workspace) target.searchParams.set('w', workspace);
    if (plan && /^[a-z][a-z0-9-]{0,38}$/.test(plan)) target.searchParams.set('checkout_plan', plan);
    if (cycle === 'monthly' || cycle === 'yearly') target.searchParams.set('checkout_cycle', cycle);
    target.searchParams.set('tab', 'plan');
    target.hash = 'plan';
    return Response.redirect(target.toString(), 302);
  }

  // 1) PÁGINA INICIAL: Landing em pazo.dev; redireciona para login/painel no portal da equipe
  if (url.pathname === '/') {
    if (portal.kind === 'team') {
      const auth = await resolvePageSession(request, env, portal);
      if (auth) {
        await ensureUserSlug(env.DB, auth.dbUser);
        const dest = await resolvePortalLandingPath(env.DB, auth.dbUser, portal);
        return Response.redirect(url.origin + dest, 302);
      }
      return Response.redirect(`${url.origin}/login`, 302);
    }
    return htmlResponse(landingHtml(await publishedOffers(env.DB)));
  }

  // 2) TELA DE LOGIN
  if (url.pathname === '/login') {
    const auth = await resolvePageSession(request, env, portal);
    if (auth) {
      if (
        portal.kind === 'main' &&
        isSuperAdminAuthorized(auth.dbUser.email, auth.dbUser.role, env)
      ) {
        return Response.redirect(`${url.origin}/admin`, 302);
      }
      await ensureUserSlug(env.DB, auth.dbUser);
      const dest = await resolvePortalLandingPath(env.DB, auth.dbUser, portal);
      return Response.redirect(url.origin + dest, 302);
    }
    if (portal.kind === 'team') {
      return htmlResponse(teamLoginHtml(portal.team));
    }
    return htmlResponse(LOGIN_HTML);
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

  // 2.1) TELA DE AUTO-CADASTRO PÚBLICO (/cadastro) — exclusiva do domínio principal
  if (url.pathname === '/cadastro' || url.pathname === '/register') {
    if (portal.kind !== 'main') {
      return htmlResponse(
        '<!DOCTYPE html><html lang="pt-BR"><body><h2>Página não encontrada</h2></body></html>',
        404,
      );
    }
    const auth = await resolvePageSession(request, env, portal);
    if (auth) {
      if (isSuperAdminAuthorized(auth.dbUser.email, auth.dbUser.role, env)) {
        return Response.redirect(`${url.origin}/admin`, 302);
      }
      const userSlug = await ensureUserSlug(env.DB, auth.dbUser);
      return Response.redirect(url.origin + accountOverviewPath(userSlug), 302);
    }
    return htmlResponse(REGISTER_HTML);
  }

  // 2.2) REDIRECIONAMENTO DE CONVENIÊNCIA /home
  if (url.pathname === '/home') {
    const auth = await resolvePageSession(request, env, portal);
    if (!auth) {
      return redirectToLoginClearingCookie(url, isSecure);
    }
    if (
      portal.kind === 'main' &&
      isSuperAdminAuthorized(auth.dbUser.email, auth.dbUser.role, env)
    ) {
      return Response.redirect(`${url.origin}/admin`, 302);
    }
    await ensureUserSlug(env.DB, auth.dbUser);
    const dest = await resolvePortalLandingPath(env.DB, auth.dbUser, portal);
    return Response.redirect(url.origin + dest, 302);
  }

  // 3) PAINEL - REDIRECIONAMENTO DE COMPATIBILIDADE /inbox E /painel
  if (url.pathname === '/inbox' || url.pathname === '/painel') {
    const auth = await resolvePageSession(request, env, portal);
    if (!auth) {
      return redirectToLoginClearingCookie(url, isSecure);
    }
    if (
      portal.kind === 'main' &&
      isSuperAdminAuthorized(auth.dbUser.email, auth.dbUser.role, env)
    ) {
      return Response.redirect(url.origin + '/admin', 302);
    }
    const userSlug = await ensureUserSlug(env.DB, auth.dbUser);

    const queryWs = url.searchParams.get('w');
    const targetWsIdentifier = queryWs || auth.session.activeWorkspaceSlug || auth.session.tenantId;
    let targetWs: Tenant | null = null;
    if (targetWsIdentifier) {
      const context = await authorizeWorkspace(env.DB, targetWsIdentifier, auth.dbUser.id, portal);
      if (!('response' in context)) targetWs = context.tenant;
    }
    if (!targetWs || targetWs.active !== 1) {
      if (portal.kind === 'team') {
        const firstSlug = await findFirstAccessibleWorkspaceSlugInTeam(
          env.DB,
          portal.team,
          auth.dbUser.id,
        );
        if (firstSlug) {
          const ctx = await authorizeWorkspace(env.DB, firstSlug, auth.dbUser.id, portal);
          if (!('response' in ctx)) targetWs = ctx.tenant;
        }
      } else {
        targetWs = await env.DB.prepare(
          'SELECT t.* FROM tenants t WHERE t.owner_user_id = ?1 AND t.active = 1 ORDER BY t.created_at ASC LIMIT 1',
        )
          .bind(auth.dbUser.id)
          .first<Tenant>();
      }
    }

    if (targetWs && targetWs.active === 1) {
      const target = new URL(`/${userSlug}/${targetWs.slug || targetWs.id}`, url.origin);
      const instagramResult = url.searchParams.get('instagram_connection');
      const checkoutSessionId = url.searchParams.get('checkout_session_id');
      const checkoutPlan = url.searchParams.get('checkout_plan');
      const checkoutCycle = url.searchParams.get('checkout_cycle');
      if (portal.kind === 'team' && auth.teamRole === 'member') {
        target.hash = 'conversas';
      } else if (instagramResult && /^[a-z_]{1,30}$/.test(instagramResult)) {
        target.searchParams.set('instagram_connection', instagramResult);
        target.hash = connectionTab('instagram');
      } else if (
        portal.kind === 'main' &&
        checkoutSessionId &&
        /^cs_[A-Za-z0-9_]+$/.test(checkoutSessionId)
      ) {
        target.searchParams.set('checkout_session_id', checkoutSessionId);
        target.hash = 'plan';
      } else if (
        portal.kind === 'main' &&
        checkoutPlan &&
        /^[a-z][a-z0-9-]{0,38}$/.test(checkoutPlan)
      ) {
        target.searchParams.set('checkout_plan', checkoutPlan);
        if (checkoutCycle === 'monthly' || checkoutCycle === 'yearly') {
          target.searchParams.set('checkout_cycle', checkoutCycle);
        }
        target.hash = 'plan';
      } else if (portal.kind === 'main' && url.searchParams.get('tab') === 'plan') {
        target.hash = 'plan';
      }
      return Response.redirect(target.toString(), 302);
    }
    const dest = await resolvePortalLandingPath(env.DB, auth.dbUser, portal);
    return Response.redirect(url.origin + dest, 302);
  }

  // 4) PAINEL GLOBAL SUPER ADMIN (exclusivo do domínio principal)
  if (url.pathname === '/admin') {
    const auth = await requireSuperAdmin(request, env, true, portal);
    if ('response' in auth) return auth.response;
    return htmlResponse(ADMIN_HTML);
  }

  // 4.1) ROTEAMENTO DINÂMICO DE SLUGS: /:userSlug/dashboard E /:userSlug/:workspaceSlug
  const overviewMatch = url.pathname.match(/^\/([a-zA-Z0-9_-]+)\/dashboard\/?$/);
  if (overviewMatch) {
    const routeUserSlug = overviewMatch[1];
    const auth = await resolvePageSession(request, env, portal);
    if (!auth) {
      return redirectToLoginClearingCookie(url, isSecure);
    }
    if (
      portal.kind === 'main' &&
      isSuperAdminAuthorized(auth.dbUser.email, auth.dbUser.role, env)
    ) {
      return Response.redirect(`${url.origin}/admin`, 302);
    }
    const userSlug = await ensureUserSlug(env.DB, auth.dbUser);

    // Atendente no portal da equipe não acessa Visão geral: vai direto para Conversas do primeiro negócio
    if (portal.kind === 'team' && auth.teamRole === 'member') {
      const firstWs = await findFirstAccessibleWorkspaceSlugInTeam(
        env.DB,
        portal.team,
        auth.dbUser.id,
      );
      if (firstWs) {
        return Response.redirect(
          `${url.origin}/${encodeURIComponent(userSlug)}/${encodeURIComponent(firstWs)}#conversas`,
          302,
        );
      }
      return htmlResponse(
        `<!DOCTYPE html><html lang="pt-BR"><body style="font-family:sans-serif;background:#0b0f17;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center;padding:2rem;"><div><h2>Nenhum workspace liberado no momento</h2><p style="color:#94a3b8">Peça ao responsável da equipe para liberar acesso a pelo menos um workspace.</p></div></body></html>`,
        200,
      );
    }

    if (routeUserSlug !== userSlug) {
      return Response.redirect(url.origin + accountOverviewPath(userSlug), 302);
    }
    const newToken = await createSessionToken(
      {
        userId: auth.dbUser.id,
        userSlug,
        tenantId: '',
        activeWorkspaceSlug: '',
        ...(portal.kind === 'team' ? { teamId: portal.team.id } : {}),
        email: auth.dbUser.email,
        name: auth.dbUser.name,
        role: auth.dbUser.role,
        sessionVersion: auth.dbUser.session_version ?? 1,
      },
      env.AUTH_SECRET,
    );
    const inbox = htmlResponse(
      inboxHtml(
        await publishedOffers(env.DB),
        userSlug,
        '',
        auth.dbUser.name,
        buildPortalSummary(portal, auth.teamRole),
      ),
      200,
      { 'Set-Cookie': makeSessionCookie(newToken, isSecure) },
    );
    inbox.headers.set('Cache-Control', 'no-store');
    return inbox;
  }

  const wsMatch = url.pathname.match(/^\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_-]+)(?:\/inbox)?\/?$/);
  if (wsMatch) {
    const routeUserSlug = wsMatch[1];
    const routeWsSlug = wsMatch[2];
    const reservedPrefixes = [
      'api',
      'r',
      'js',
      'css',
      'admin',
      'checkout',
      'webhook',
      'login',
      'cadastro',
      'register',
      'health',
      'esqueci-senha',
      'recuperar-senha',
      'reset-password',
      'convite',
    ];
    if (
      !reservedPrefixes.includes(routeUserSlug.toLowerCase()) &&
      !['home', 'dashboard'].includes(routeWsSlug.toLowerCase())
    ) {
      const auth = await resolvePageSession(request, env, portal);
      if (!auth) {
        return redirectToLoginClearingCookie(url, isSecure);
      }
      if (
        portal.kind === 'main' &&
        isSuperAdminAuthorized(auth.dbUser.email, auth.dbUser.role, env)
      ) {
        return Response.redirect(`${url.origin}/admin`, 302);
      }
      const userSlug = await ensureUserSlug(env.DB, auth.dbUser);

      const context = await authorizeWorkspace(env.DB, routeWsSlug, auth.dbUser.id, portal);
      if ('response' in context) {
        const message =
          context.response.status === 404
            ? 'Negócio não encontrado ou inativo'
            : 'Acesso não autorizado';
        const fallbackHref =
          portal.kind === 'team' && auth.teamRole === 'member'
            ? await resolvePortalLandingPath(env.DB, auth.dbUser, portal)
            : accountOverviewPath(userSlug);
        return htmlResponse(
          `<!DOCTYPE html><html lang="pt-BR"><body><h2>${message}</h2><a href="${fallbackHref}">Voltar ao painel</a></body></html>`,
          context.response.status,
        );
      }
      const { tenant: workspace } = context;

      if (
        routeUserSlug !== userSlug ||
        url.pathname.endsWith('/inbox') ||
        url.pathname.endsWith('/inbox/')
      ) {
        const target = new URL(`/${userSlug}/${workspace.slug || workspace.id}`, url.origin);
        target.search = url.search;
        return Response.redirect(target.toString(), 302);
      }

      const newToken = await createSessionToken(
        {
          userId: auth.dbUser.id,
          userSlug,
          tenantId: workspace.id,
          activeWorkspaceSlug: workspace.slug || workspace.id,
          ...(portal.kind === 'team' ? { teamId: portal.team.id } : {}),
          email: auth.dbUser.email,
          name: auth.dbUser.name,
          role: auth.dbUser.role,
          sessionVersion: auth.dbUser.session_version ?? 1,
        },
        env.AUTH_SECRET,
      );

      const inbox = htmlResponse(
        inboxHtml(
          await publishedOffers(env.DB),
          userSlug,
          workspace.slug || workspace.id,
          auth.dbUser.name,
          buildPortalSummary(portal, auth.teamRole),
        ),
        200,
        { 'Set-Cookie': makeSessionCookie(newToken, isSecure) },
      );
      inbox.headers.set('Cache-Control', 'no-store');
      return inbox;
    }
  }

  return null;
}
