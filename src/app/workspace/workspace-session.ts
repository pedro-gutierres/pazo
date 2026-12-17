import {
  authenticateAccount,
  findWorkspaceStatusByIdentifier,
  isSuperAdminAuthorized,
  selectedWorkspace,
  workspacePermissions,
  type AuthenticatedAccount,
  type RequestPortalContext,
  type SessionUser,
} from '../../account';
import { AppError } from '../../shared/errors';
import type { Env, Tenant, WorkspaceRole } from '../../shared/types';
import { getTenantById } from './tenant-repo';
import { parseWorkspaceModules } from '../../account';

export type AuthorizedWorkspace = {
  tenant: Tenant;
  workspaceRole: WorkspaceRole;
  canManageWorkspace: boolean;
  canManageBilling: boolean;
};

export async function authorizeWorkspace(
  db: D1Database,
  identifier: string,
  userId: number,
  portal?: RequestPortalContext,
): Promise<AuthorizedWorkspace> {
  const workspace = await findWorkspaceStatusByIdentifier(db, identifier);
  if (workspace?.active !== 1) {
    throw new AppError(404, 'WORKSPACE_NOT_FOUND', 'Negócio inativo ou não encontrado.');
  }
  const tenant = await getTenantById(db, workspace.id);
  if (tenant?.active !== 1) {
    throw new AppError(404, 'WORKSPACE_NOT_FOUND', 'Negócio inativo ou não encontrado.');
  }
  const permissions = await workspacePermissions(db, tenant, userId, portal);
  if (!permissions.workspaceRole) {
    throw new AppError(403, 'ACCESS_DENIED', 'Você não possui acesso a este negócio.');
  }
  return { tenant, ...permissions, workspaceRole: permissions.workspaceRole };
}

/** Carrega o negócio já autorizado pela sessão; some no meio do caminho vira "não encontrado". */
export async function requireBusiness(db: D1Database, tenantId: string): Promise<Tenant> {
  const tenant = await getTenantById(db, tenantId);
  if (!tenant) throw new AppError(404, 'WORKSPACE_NOT_FOUND', 'Negócio não encontrado.');
  return tenant;
}

export async function requireSession(
  request: Request,
  env: Env,
  portalArg?: RequestPortalContext,
): Promise<
  AuthorizedWorkspace & AuthenticatedAccount & { session: SessionUser & { tenantId: string } }
> {
  const account = await authenticateAccount(request, env, portalArg);
  if (isSuperAdminAuthorized(account.user.email, account.user.role, env)) {
    throw new AppError(403, undefined, 'Acesso exclusivo à administração da plataforma.');
  }
  const identifier = selectedWorkspace(request, account.session);
  if (!identifier) {
    throw new AppError(400, 'NO_WORKSPACE', 'Nenhum negócio selecionado.');
  }
  const context = await authorizeWorkspace(env.DB, identifier, account.user.id, account.portal);
  // Quem só acompanha nunca grava nada do negócio, seja qual for a rota.
  if (context.workspaceRole === 'viewer' && !['GET', 'HEAD'].includes(request.method)) {
    throw new AppError(403, 'VIEW_ONLY', 'Seu acesso é só para acompanhar este negócio.');
  }
  return { ...account, ...context, session: { ...account.session, tenantId: context.tenant.id } };
}

export async function authenticatedBusiness(
  request: Request,
  env: Env,
  portal?: RequestPortalContext,
) {
  const context = await requireSession(request, env, portal);
  return { ...context, access: { modules: parseWorkspaceModules(context.tenant) } };
}
