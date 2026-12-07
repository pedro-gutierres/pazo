import { AppError } from '../shared/errors';
import type { Env, Tenant, WorkspaceRole } from '../shared/types';
import {
  getSessionFromRequest,
  isSessionVersionValid,
  isSuperAdminAuthorized,
  type SessionUser,
} from './auth';
import { resolvePortalHost, type RequestPortalContext } from './portal-host';
import { resolveUserTeamRole, resolveWorkspaceRole } from './team-access';
import { getUserById, type UserRecord } from './users-repo';

export type AuthenticatedAccount = {
  session: SessionUser;
  user: UserRecord;
  portal: RequestPortalContext;
  teamRole: WorkspaceRole | null;
};

export async function authenticateAccount(
  request: Request,
  env: Env,
  portalArg?: RequestPortalContext,
): Promise<AuthenticatedAccount> {
  const portal = portalArg ?? (await resolvePortalHost(new URL(request.url), env.DB, env));
  if (portal.kind === 'unknown_subdomain') {
    throw new AppError(404, 'TEAM_NOT_FOUND', 'Portal de equipe não encontrado.');
  }

  const session = await getSessionFromRequest(request, env.AUTH_SECRET);
  const user = session && (await getUserById(env.DB, session.userId));
  if (!session || !user || user.active !== 1 || !isSessionVersionValid(session, user)) {
    throw new AppError(401, undefined, 'Não autenticado.');
  }

  if (portal.kind === 'main') {
    if (session.teamId) {
      throw new AppError(401, undefined, 'Sessão inválida para este endereço.');
    }
    if (user.account_kind === 'team_only' && !isSuperAdminAuthorized(user.email, user.role, env)) {
      throw new AppError(
        403,
        'TEAM_ONLY_ACCOUNT',
        'Esta conta pertence a uma equipe. Acesse pelo endereço exclusivo da sua equipe.',
      );
    }
    return { session, user, portal, teamRole: null };
  }

  if (session.teamId !== portal.team.id) {
    throw new AppError(401, undefined, 'Sessão inválida para este portal.');
  }

  const teamRole = await resolveUserTeamRole(env.DB, portal.team, user.id);
  if (!teamRole) {
    throw new AppError(
      401,
      'TEAM_ACCESS_REVOKED',
      'Seu acesso a esta equipe foi revogado ou não está ativo.',
    );
  }

  return { session, user, portal, teamRole };
}

export function selectedWorkspace(request: Request, session: SessionUser) {
  const url = new URL(request.url);
  return (
    request.headers.get('X-Workspace-Slug') ||
    request.headers.get('X-Workspace-Id') ||
    url.searchParams.get('w') ||
    url.searchParams.get('workspace') ||
    session.activeWorkspaceSlug ||
    session.tenantId
  );
}

export async function workspacePermissions(
  db: D1Database,
  tenant: Tenant,
  userId: number,
  portal?: RequestPortalContext,
) {
  const workspaceRole = await resolveWorkspaceRole(db, tenant, userId, portal);
  return {
    workspaceRole,
    canManageWorkspace: workspaceRole === 'owner' || workspaceRole === 'admin',
    canManageBilling: workspaceRole === 'owner' && portal?.kind !== 'team',
  };
}

export async function requireSuperAdmin(
  request: Request,
  env: Env,
  portalArg?: RequestPortalContext,
): Promise<{ session: SessionUser }> {
  const url = new URL(request.url);
  const portal = portalArg ?? (await resolvePortalHost(url, env.DB, env));
  if (portal.kind !== 'main') {
    throw new AppError(404, undefined, 'Rota indisponível neste portal.');
  }
  const session = await getSessionFromRequest(request, env.AUTH_SECRET);
  if (!session || session.teamId) {
    throw new AppError(401, undefined, 'Não autenticado');
  }

  const dbUser = await getUserById(env.DB, session.userId);
  if (!dbUser || dbUser.active === 0 || !isSessionVersionValid(session, dbUser)) {
    throw new AppError(401, undefined, 'Não autenticado');
  }
  if (!isSuperAdminAuthorized(dbUser.email, dbUser.role, env)) {
    throw new AppError(403, undefined, 'Acesso restrito ao Super Admin.');
  }

  return { session: { ...session, email: dbUser.email, role: dbUser.role, name: dbUser.name } };
}
