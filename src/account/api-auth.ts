import type { Env, Tenant, WorkspaceRole } from '../shared/types';
import { getSessionFromRequest, isSuperAdminAuthorized, type SessionUser } from './auth';
import { getTenantById, getUserById, type UserRecord } from '../db';
import { htmlResponse, jsonResponse } from '../shared/http';

type AuthenticatedAccount = { session: SessionUser; user: UserRecord };
type AuthorizedWorkspace = {
  tenant: Tenant;
  workspaceRole: WorkspaceRole;
  canManageWorkspace: boolean;
  canManageBilling: boolean;
};
type AccessError = { response: Response };

export async function authenticateAccount(request: Request, env: Env): Promise<AuthenticatedAccount | AccessError> {
  const session = await getSessionFromRequest(request, env.AUTH_SECRET);
  const user = session && await getUserById(env.DB, session.userId);
  if (!session || !user || user.active !== 1) {
    return { response: jsonResponse({ error: 'Não autenticado.' }, 401) };
  }
  return { session, user };
}

export function selectedWorkspace(request: Request, session: SessionUser) {
  const url = new URL(request.url);
  return request.headers.get('X-Workspace-Slug') || request.headers.get('X-Workspace-Id')
    || url.searchParams.get('w') || url.searchParams.get('workspace') || session.activeWorkspaceSlug || session.tenantId;
}

export async function workspacePermissions(db: D1Database, tenant: Tenant, userId: number) {
  const workspaceRole = tenant.owner_user_id === userId ? 'owner' :
    await db.prepare('SELECT role FROM workspace_members WHERE workspace_id=?1 AND user_id=?2')
      .bind(tenant.id, userId).first<WorkspaceRole>('role');
  return {
    workspaceRole,
    canManageWorkspace: workspaceRole === 'owner' || workspaceRole === 'admin',
    canManageBilling: workspaceRole === 'owner',
  };
}

export async function authorizeWorkspace(db: D1Database, identifier: string, userId: number): Promise<AuthorizedWorkspace | AccessError> {
  const workspace = await db.prepare('SELECT id,active FROM tenants WHERE slug=?1 OR id=?2 ORDER BY slug=?1 DESC LIMIT 1')
    .bind(identifier.toLowerCase(), identifier).first<{ id: string; active: number }>();
  if (!workspace || workspace.active !== 1) {
    return { response: jsonResponse({ error: 'Negócio inativo ou não encontrado.', code: 'WORKSPACE_NOT_FOUND' }, 404) };
  }
  const tenant = await getTenantById(db, workspace.id);
  if (!tenant || tenant.active !== 1) {
    return { response: jsonResponse({ error: 'Negócio inativo ou não encontrado.', code: 'WORKSPACE_NOT_FOUND' }, 404) };
  }
  const permissions = await workspacePermissions(db, tenant, userId);
  if (!permissions.workspaceRole) {
    return { response: jsonResponse({ error: 'Você não possui acesso a este negócio.', code: 'ACCESS_DENIED' }, 403) };
  }
  return { tenant, ...permissions, workspaceRole: permissions.workspaceRole };
}

export async function requireSession(request: Request, env: Env): Promise<AuthorizedWorkspace & AuthenticatedAccount & { session: { tenantId: string } } | AccessError> {
  const account = await authenticateAccount(request, env);
  if ('response' in account) return { response: account.response };
  if (isSuperAdminAuthorized(account.user.email, account.user.role, env)) {
    return { response: jsonResponse({ error: 'Acesso exclusivo à administração da plataforma.' }, 403) };
  }
  const identifier = selectedWorkspace(request, account.session);
  if (!identifier) {
    return { response: jsonResponse({ error: 'Nenhum negócio selecionado.', code: 'NO_WORKSPACE' }, 400) };
  }
  const context = await authorizeWorkspace(env.DB, identifier, account.user.id);
  if ('response' in context) return { response: context.response };
  return { ...account, ...context, session: { ...account.session, tenantId: context.tenant.id } };
}

export async function requireSuperAdmin(
  request: Request,
  env: Env,
  isHtml = false
): Promise<{ session: SessionUser } | { response: Response }> {
  const url = new URL(request.url);
  const session = await getSessionFromRequest(request, env.AUTH_SECRET);
  if (!session) {
    return {
      response: isHtml
        ? Response.redirect(`${url.origin}/login`, 302)
        : jsonResponse({ error: "Não autenticado" }, 401),
    };
  }

  const dbUser = await getUserById(env.DB, session.userId);
  if (!dbUser || dbUser.active === 0 || !isSuperAdminAuthorized(dbUser.email, dbUser.role, env)) {
    if (isHtml) {
      return {
        response: htmlResponse(
          `<!DOCTYPE html><html lang="pt-BR"><body style="font-family:sans-serif;background:#0b0f17;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center"><div><h2>Acesso restrito ao Super Admin</h2><p style="color:#94a3b8">Sua conta não possui permissão administrativa global.</p><a href="/home" style="color:#34d399">Voltar ao Painel</a></div></body></html>`,
          403
        ),
      };
    }
    return { response: jsonResponse({ error: "Acesso restrito ao Super Admin." }, 403) };
  }

  return { session: { ...session, email: dbUser.email, role: dbUser.role, name: dbUser.name } };
}

