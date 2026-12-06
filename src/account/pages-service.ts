import { publishedOffers } from '../billing';
import { accountOverviewPath, connectionTab } from '../shared/dashboard-navigation';
import { SECURITY_HEADERS, htmlResponse } from '../shared/http';
import type {
  AccountTeamRecord,
  Env,
  PortalContextSummary,
  Tenant,
  WorkspaceRole,
} from '../shared/types';
import {
  createSessionToken,
  getSessionFromRequest,
  isSessionVersionValid,
  isSuperAdminAuthorized,
  makeLogoutCookie,
  makeSessionCookie,
  type SessionUser,
} from './auth';
import type { RequestPortalContext } from './portal-host';
import {
  findFirstAccessibleWorkspaceSlugInTeam,
  resolvePortalLandingPath,
  resolveUserTeamRole,
} from './team-access';
import { ensureUserSlug, getUserById, type UserRecord } from './users-repo';
import { firstOwnedWorkspace } from './workspace';

export type PublishedPageOffers = Awaited<ReturnType<typeof publishedOffers>>;

export type InboxPageContext = {
  offers: PublishedPageOffers;
  userSlug: string;
  activeWorkspaceSlug: string;
  userName: string;
  portalSummary: PortalContextSummary;
  sessionCookie: string;
};

export type InboxPageResolution =
  | { kind: 'response'; response: Response }
  | { kind: 'render'; context: InboxPageContext };

export type LoginPageResolution =
  | { kind: 'response'; response: Response }
  | { kind: 'team_login'; team: AccountTeamRecord }
  | { kind: 'main_login' };

export type RegisterPageResolution = { kind: 'response'; response: Response } | { kind: 'render' };

type ResolvedPageSession = {
  session: SessionUser;
  dbUser: UserRecord;
  teamRole: WorkspaceRole | null;
};

const RESERVED_PAGE_PREFIXES = new Set([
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
]);

function pageNotFoundHtmlResponse(): Response {
  return htmlResponse(
    '<!DOCTYPE html><html lang="pt-BR"><body><h2>Página não encontrada</h2></body></html>',
    404,
  );
}

export async function resolvePageSession(
  request: Request,
  env: Env,
  portal: RequestPortalContext,
): Promise<ResolvedPageSession | null> {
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
    ) {
      return null;
    }
    return { session, dbUser, teamRole: null };
  }

  if (session.teamId !== portal.team.id) return null;
  const teamRole = await resolveUserTeamRole(env.DB, portal.team, dbUser.id);
  if (!teamRole) return null;
  return { session, dbUser, teamRole };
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

async function buildInboxPageContext(
  env: Env,
  portal: RequestPortalContext,
  auth: ResolvedPageSession,
  userSlug: string,
  tenantId: string,
  activeWorkspaceSlug: string,
  isSecure: boolean,
): Promise<InboxPageContext> {
  const newToken = await createSessionToken(
    {
      userId: auth.dbUser.id,
      userSlug,
      tenantId,
      activeWorkspaceSlug,
      ...(portal.kind === 'team' ? { teamId: portal.team.id } : {}),
      email: auth.dbUser.email,
      name: auth.dbUser.name,
      role: auth.dbUser.role,
      sessionVersion: auth.dbUser.session_version ?? 1,
    },
    env.AUTH_SECRET,
  );
  return {
    offers: await publishedOffers(env.DB),
    userSlug,
    activeWorkspaceSlug,
    userName: auth.dbUser.name,
    portalSummary: buildPortalSummary(portal, auth.teamRole),
    sessionCookie: makeSessionCookie(newToken, isSecure),
  };
}

export function loadPublishedPageOffers(db: D1Database): Promise<PublishedPageOffers> {
  return publishedOffers(db);
}

export function resolveCheckoutRedirect(url: URL, portal: RequestPortalContext): Response {
  if (portal.kind !== 'main') return pageNotFoundHtmlResponse();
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

export async function resolveTeamRootRedirect(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<Response> {
  const auth = await resolvePageSession(request, env, portal);
  if (auth) {
    await ensureUserSlug(env.DB, auth.dbUser);
    const dest = await resolvePortalLandingPath(env.DB, auth.dbUser, portal);
    return Response.redirect(url.origin + dest, 302);
  }
  return Response.redirect(`${url.origin}/login`, 302);
}

export async function resolveLoginPage(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<LoginPageResolution> {
  const auth = await resolvePageSession(request, env, portal);
  if (auth) {
    if (
      portal.kind === 'main' &&
      isSuperAdminAuthorized(auth.dbUser.email, auth.dbUser.role, env)
    ) {
      return { kind: 'response', response: Response.redirect(`${url.origin}/admin`, 302) };
    }
    await ensureUserSlug(env.DB, auth.dbUser);
    const dest = await resolvePortalLandingPath(env.DB, auth.dbUser, portal);
    return { kind: 'response', response: Response.redirect(url.origin + dest, 302) };
  }
  if (portal.kind === 'team') return { kind: 'team_login', team: portal.team };
  return { kind: 'main_login' };
}

export async function resolveRegisterPage(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<RegisterPageResolution> {
  if (portal.kind !== 'main') {
    return { kind: 'response', response: pageNotFoundHtmlResponse() };
  }
  const auth = await resolvePageSession(request, env, portal);
  if (auth) {
    if (isSuperAdminAuthorized(auth.dbUser.email, auth.dbUser.role, env)) {
      return { kind: 'response', response: Response.redirect(`${url.origin}/admin`, 302) };
    }
    const userSlug = await ensureUserSlug(env.DB, auth.dbUser);
    return {
      kind: 'response',
      response: Response.redirect(url.origin + accountOverviewPath(userSlug), 302),
    };
  }
  return { kind: 'render' };
}

export async function resolveHomeRedirect(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean,
  portal: RequestPortalContext,
): Promise<Response> {
  const auth = await resolvePageSession(request, env, portal);
  if (!auth) return redirectToLoginClearingCookie(url, isSecure);
  if (portal.kind === 'main' && isSuperAdminAuthorized(auth.dbUser.email, auth.dbUser.role, env)) {
    return Response.redirect(`${url.origin}/admin`, 302);
  }
  await ensureUserSlug(env.DB, auth.dbUser);
  const dest = await resolvePortalLandingPath(env.DB, auth.dbUser, portal);
  return Response.redirect(url.origin + dest, 302);
}

export type WorkspaceAuthorizer = (
  db: D1Database,
  identifier: string,
  userId: number,
  activePortal?: RequestPortalContext,
) => Promise<
  | {
      tenant: Tenant;
      workspaceRole: WorkspaceRole;
      canManageWorkspace: boolean;
      canManageBilling: boolean;
    }
  | { response: Response }
>;

export async function resolveLegacyInboxRedirect(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean,
  portal: RequestPortalContext,
  authorize: WorkspaceAuthorizer,
): Promise<Response> {
  const auth = await resolvePageSession(request, env, portal);
  if (!auth) return redirectToLoginClearingCookie(url, isSecure);
  if (portal.kind === 'main' && isSuperAdminAuthorized(auth.dbUser.email, auth.dbUser.role, env)) {
    return Response.redirect(`${url.origin}/admin`, 302);
  }
  const userSlug = await ensureUserSlug(env.DB, auth.dbUser);

  const targetWsIdentifier =
    url.searchParams.get('w') || auth.session.activeWorkspaceSlug || auth.session.tenantId;
  let targetWs: Tenant | null = null;
  if (targetWsIdentifier) {
    const context = await authorize(env.DB, targetWsIdentifier, auth.dbUser.id, portal);
    if (!('response' in context)) targetWs = context.tenant;
  }
  if (targetWs?.active !== 1) {
    if (portal.kind === 'team') {
      const firstSlug = await findFirstAccessibleWorkspaceSlugInTeam(
        env.DB,
        portal.team,
        auth.dbUser.id,
      );
      if (firstSlug) {
        const ctx = await authorize(env.DB, firstSlug, auth.dbUser.id, portal);
        if (!('response' in ctx)) targetWs = ctx.tenant;
      }
    } else {
      targetWs = await firstOwnedWorkspace(env.DB, auth.dbUser.id);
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

export async function resolveOverviewPage(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean,
  portal: RequestPortalContext,
  routeUserSlug: string,
): Promise<InboxPageResolution> {
  const auth = await resolvePageSession(request, env, portal);
  if (!auth) return { kind: 'response', response: redirectToLoginClearingCookie(url, isSecure) };
  if (portal.kind === 'main' && isSuperAdminAuthorized(auth.dbUser.email, auth.dbUser.role, env)) {
    return { kind: 'response', response: Response.redirect(`${url.origin}/admin`, 302) };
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
      return {
        kind: 'response',
        response: Response.redirect(
          `${url.origin}/${encodeURIComponent(userSlug)}/${encodeURIComponent(firstWs)}#conversas`,
          302,
        ),
      };
    }
    return {
      kind: 'response',
      response: htmlResponse(
        `<!DOCTYPE html><html lang="pt-BR"><body style="font-family:sans-serif;background:#0b0f17;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center;padding:2rem;"><div><h2>Nenhum negócio liberado no momento</h2><p style="color:#94a3b8">Peça ao responsável da equipe para liberar acesso a pelo menos um negócio.</p></div></body></html>`,
        200,
      ),
    };
  }

  if (routeUserSlug !== userSlug) {
    return {
      kind: 'response',
      response: Response.redirect(url.origin + accountOverviewPath(userSlug), 302),
    };
  }

  return {
    kind: 'render',
    context: await buildInboxPageContext(env, portal, auth, userSlug, '', '', isSecure),
  };
}

export async function resolveWorkspacePage(
  request: Request,
  env: Env,
  url: URL,
  isSecure: boolean,
  portal: RequestPortalContext,
  routeUserSlug: string,
  routeWsSlug: string,
  authorize: WorkspaceAuthorizer,
): Promise<InboxPageResolution | null> {
  if (
    RESERVED_PAGE_PREFIXES.has(routeUserSlug.toLowerCase()) ||
    ['home', 'dashboard'].includes(routeWsSlug.toLowerCase())
  ) {
    return null;
  }

  const auth = await resolvePageSession(request, env, portal);
  if (!auth) return { kind: 'response', response: redirectToLoginClearingCookie(url, isSecure) };
  if (portal.kind === 'main' && isSuperAdminAuthorized(auth.dbUser.email, auth.dbUser.role, env)) {
    return { kind: 'response', response: Response.redirect(`${url.origin}/admin`, 302) };
  }
  const userSlug = await ensureUserSlug(env.DB, auth.dbUser);

  const context = await authorize(env.DB, routeWsSlug, auth.dbUser.id, portal);
  if ('response' in context) {
    const message =
      context.response.status === 404
        ? 'Negócio não encontrado ou inativo'
        : 'Acesso não autorizado';
    const fallbackHref =
      portal.kind === 'team' && auth.teamRole === 'member'
        ? await resolvePortalLandingPath(env.DB, auth.dbUser, portal)
        : accountOverviewPath(userSlug);
    return {
      kind: 'response',
      response: htmlResponse(
        `<!DOCTYPE html><html lang="pt-BR"><body><h2>${message}</h2><a href="${fallbackHref}">Voltar ao painel</a></body></html>`,
        context.response.status,
      ),
    };
  }
  const { tenant: workspace } = context;
  const activeWorkspaceSlug = workspace.slug || workspace.id;

  if (
    routeUserSlug !== userSlug ||
    url.pathname.endsWith('/inbox') ||
    url.pathname.endsWith('/inbox/')
  ) {
    const target = new URL(`/${userSlug}/${activeWorkspaceSlug}`, url.origin);
    target.search = url.search;
    return { kind: 'response', response: Response.redirect(target.toString(), 302) };
  }

  return {
    kind: 'render',
    context: await buildInboxPageContext(
      env,
      portal,
      auth,
      userSlug,
      workspace.id,
      activeWorkspaceSlug,
      isSecure,
    ),
  };
}
