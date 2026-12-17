import { teamEntryTab } from '../shared/team-roles';
import { publishedOffers } from '../billing';
import {
  ACCOUNT_PAGES,
  accountPath,
  connectionTab,
  tabForPage,
  WORKSPACE_PAGES,
  workspacePath,
} from '../shared/dashboard-navigation';
import { AppError } from '../shared/errors';
import { isReservedWorkspaceSlug } from '../shared/slug';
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

export type PageAction =
  | { kind: 'redirect'; location: string; clearCookie?: boolean }
  | { kind: 'html'; html: string; status: number }
  | { kind: 'not_found' };

export type InboxPageResolution = PageAction | { kind: 'render'; context: InboxPageContext };

export type LoginPageResolution =
  | PageAction
  | { kind: 'team_login'; team: AccountTeamRecord }
  | { kind: 'main_login' };

export type RegisterPageResolution = PageAction | { kind: 'render' };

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

function redirectToLoginClearingCookie(url: URL): PageAction {
  return { kind: 'redirect', location: `${url.origin}/login`, clearCookie: true };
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

export function resolveCheckoutRedirect(url: URL, portal: RequestPortalContext): PageAction {
  if (portal.kind !== 'main') return { kind: 'not_found' };
  const target = new URL('/inbox', url.origin);
  const workspace = url.searchParams.get('workspace');
  const plan = url.searchParams.get('plan');
  const cycle = url.searchParams.get('cycle');
  if (workspace) target.searchParams.set('w', workspace);
  if (plan && /^[a-z][a-z0-9-]{0,38}$/.test(plan)) target.searchParams.set('checkout_plan', plan);
  if (cycle === 'monthly' || cycle === 'yearly') target.searchParams.set('checkout_cycle', cycle);
  target.searchParams.set('tab', 'plan');
  return { kind: 'redirect', location: target.toString() };
}

export async function resolveTeamRootRedirect(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<PageAction> {
  const auth = await resolvePageSession(request, env, portal);
  if (auth) {
    await ensureUserSlug(env.DB, auth.dbUser);
    const dest = await resolvePortalLandingPath(env.DB, auth.dbUser, portal);
    return { kind: 'redirect', location: url.origin + dest };
  }
  return { kind: 'redirect', location: `${url.origin}/login` };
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
      return { kind: 'redirect', location: `${url.origin}/admin` };
    }
    await ensureUserSlug(env.DB, auth.dbUser);
    const dest = await resolvePortalLandingPath(env.DB, auth.dbUser, portal);
    return { kind: 'redirect', location: url.origin + dest };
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
  if (portal.kind !== 'main') return { kind: 'not_found' };
  const auth = await resolvePageSession(request, env, portal);
  if (auth) {
    if (isSuperAdminAuthorized(auth.dbUser.email, auth.dbUser.role, env)) {
      return { kind: 'redirect', location: `${url.origin}/admin` };
    }
    const userSlug = await ensureUserSlug(env.DB, auth.dbUser);
    return { kind: 'redirect', location: url.origin + accountPath(userSlug) };
  }
  return { kind: 'render' };
}

export async function resolveHomeRedirect(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
): Promise<PageAction> {
  const auth = await resolvePageSession(request, env, portal);
  if (!auth) return redirectToLoginClearingCookie(url);
  if (portal.kind === 'main' && isSuperAdminAuthorized(auth.dbUser.email, auth.dbUser.role, env)) {
    return { kind: 'redirect', location: `${url.origin}/admin` };
  }
  await ensureUserSlug(env.DB, auth.dbUser);
  const dest = await resolvePortalLandingPath(env.DB, auth.dbUser, portal);
  return { kind: 'redirect', location: url.origin + dest };
}

export type WorkspaceAuthorizer = (
  db: D1Database,
  identifier: string,
  userId: number,
  activePortal?: RequestPortalContext,
) => Promise<{
  tenant: Tenant;
  workspaceRole: WorkspaceRole;
  canManageWorkspace: boolean;
  canManageBilling: boolean;
}>;

export async function resolveLegacyInboxRedirect(
  request: Request,
  env: Env,
  url: URL,
  portal: RequestPortalContext,
  authorize: WorkspaceAuthorizer,
): Promise<PageAction> {
  const auth = await resolvePageSession(request, env, portal);
  if (!auth) return redirectToLoginClearingCookie(url);
  if (portal.kind === 'main' && isSuperAdminAuthorized(auth.dbUser.email, auth.dbUser.role, env)) {
    return { kind: 'redirect', location: `${url.origin}/admin` };
  }
  const userSlug = await ensureUserSlug(env.DB, auth.dbUser);

  const targetWsIdentifier =
    url.searchParams.get('w') || auth.session.activeWorkspaceSlug || auth.session.tenantId;
  let targetWs: Tenant | null = null;
  if (targetWsIdentifier) {
    try {
      const context = await authorize(env.DB, targetWsIdentifier, auth.dbUser.id, portal);
      targetWs = context.tenant;
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
    }
  }
  if (targetWs?.active !== 1) {
    if (portal.kind === 'team') {
      const firstSlug = await findFirstAccessibleWorkspaceSlugInTeam(
        env.DB,
        portal.team,
        auth.dbUser.id,
      );
      if (firstSlug) {
        try {
          const ctx = await authorize(env.DB, firstSlug, auth.dbUser.id, portal);
          targetWs = ctx.tenant;
        } catch (err) {
          if (!(err instanceof AppError)) throw err;
        }
      }
    } else {
      targetWs = await firstOwnedWorkspace(env.DB, auth.dbUser.id);
    }
  }

  if (targetWs && targetWs.active === 1) {
    const workspaceSlug = targetWs.slug || targetWs.id;
    const open = (tab?: string) => new URL(workspacePath(userSlug, workspaceSlug, tab), url.origin);
    // O Plano mora na Conta: a volta da Stripe e os links de plano abrem lá.
    const openPlan = () => new URL(accountPath(userSlug, 'plan'), url.origin);
    const instagramResult = url.searchParams.get('instagram_connection');
    const checkoutSessionId = url.searchParams.get('checkout_session_id');
    const checkoutPlan = url.searchParams.get('checkout_plan');
    const checkoutCycle = url.searchParams.get('checkout_cycle');
    let target = open();
    const teamEntry = portal.kind === 'team' ? teamEntryTab(auth.teamRole) : null;
    if (teamEntry) {
      target = open(teamEntry);
    } else if (instagramResult && /^[a-z_]{1,30}$/.test(instagramResult)) {
      target = open(connectionTab('instagram'));
      target.searchParams.set('instagram_connection', instagramResult);
    } else if (
      portal.kind === 'main' &&
      checkoutSessionId &&
      /^cs_[A-Za-z0-9_]+$/.test(checkoutSessionId)
    ) {
      target = openPlan();
      target.searchParams.set('checkout_session_id', checkoutSessionId);
    } else if (
      portal.kind === 'main' &&
      checkoutPlan &&
      /^[a-z][a-z0-9-]{0,38}$/.test(checkoutPlan)
    ) {
      target = openPlan();
      target.searchParams.set('checkout_plan', checkoutPlan);
      if (checkoutCycle === 'monthly' || checkoutCycle === 'yearly') {
        target.searchParams.set('checkout_cycle', checkoutCycle);
      }
    } else if (portal.kind === 'main' && url.searchParams.get('tab') === 'plan') {
      target = openPlan();
    }
    return { kind: 'redirect', location: target.toString() };
  }
  const dest = await resolvePortalLandingPath(env.DB, auth.dbUser, portal);
  return { kind: 'redirect', location: url.origin + dest };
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
  if (!auth) return redirectToLoginClearingCookie(url);
  if (portal.kind === 'main' && isSuperAdminAuthorized(auth.dbUser.email, auth.dbUser.role, env)) {
    return { kind: 'redirect', location: `${url.origin}/admin` };
  }
  const userSlug = await ensureUserSlug(env.DB, auth.dbUser);

  // Quem atende ou só acompanha vai direto para o primeiro negócio; da Conta, só abre os próprios
  // dados.
  const ownData = url.pathname.split('/')[2] === ACCOUNT_PAGES.account;
  const teamEntry = portal.kind === 'team' ? teamEntryTab(auth.teamRole) : null;
  if (portal.kind === 'team' && teamEntry && !ownData) {
    const firstWs = await findFirstAccessibleWorkspaceSlugInTeam(
      env.DB,
      portal.team,
      auth.dbUser.id,
    );
    if (firstWs) {
      return {
        kind: 'redirect',
        location: url.origin + workspacePath(userSlug, firstWs, teamEntry),
      };
    }
    return {
      kind: 'html',
      status: 200,
      html: `<!DOCTYPE html><html lang="pt-BR"><body style="font-family:sans-serif;background:#0b0f17;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center;padding:2rem;"><div><h2>Nenhum negócio liberado no momento</h2><p style="color:#94a3b8">Peça ao responsável da equipe para liberar acesso a pelo menos um negócio.</p></div></body></html>`,
    };
  }

  if (routeUserSlug !== userSlug) {
    const page = url.pathname.split('/')[2];
    return { kind: 'redirect', location: `${url.origin}/${userSlug}/${page}${url.search}` };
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
  page: string | undefined,
  authorize: WorkspaceAuthorizer,
): Promise<InboxPageResolution | null> {
  if (
    RESERVED_PAGE_PREFIXES.has(routeUserSlug.toLowerCase()) ||
    isReservedWorkspaceSlug(routeWsSlug)
  ) {
    return null;
  }

  const auth = await resolvePageSession(request, env, portal);
  if (!auth) return redirectToLoginClearingCookie(url);
  if (portal.kind === 'main' && isSuperAdminAuthorized(auth.dbUser.email, auth.dbUser.role, env)) {
    return { kind: 'redirect', location: `${url.origin}/admin` };
  }
  const userSlug = await ensureUserSlug(env.DB, auth.dbUser);

  let workspace: Tenant;
  try {
    const context = await authorize(env.DB, routeWsSlug, auth.dbUser.id, portal);
    workspace = context.tenant;
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    const message =
      err.status === 404 ? 'Negócio não encontrado ou inativo' : 'Acesso não autorizado';
    const fallbackHref =
      portal.kind === 'team' && teamEntryTab(auth.teamRole)
        ? await resolvePortalLandingPath(env.DB, auth.dbUser, portal)
        : accountPath(userSlug);
    return {
      kind: 'html',
      status: err.status,
      html: `<!DOCTYPE html><html lang="pt-BR"><body><h2>${message}</h2><a href="${fallbackHref}">Voltar ao painel</a></body></html>`,
    };
  }
  const activeWorkspaceSlug = workspace.slug || workspace.id;

  if (routeUserSlug !== userSlug || page === 'inbox') {
    const tab = tabForPage(WORKSPACE_PAGES, page) ?? undefined;
    const target = new URL(workspacePath(userSlug, activeWorkspaceSlug, tab), url.origin);
    target.search = url.search;
    return { kind: 'redirect', location: target.toString() };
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
