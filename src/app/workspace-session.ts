import {
  authenticateAccount,
  findWorkspaceStatusByIdentifier,
  isSuperAdminAuthorized,
  selectedWorkspace,
  workspacePermissions,
  type AuthenticatedAccount,
  type RequestPortalContext,
  type SessionUser,
} from '../account';
import { jsonResponse } from '../shared/http';
import type { Env, Tenant, WorkspaceRole } from '../shared/types';
import { getTenantById } from './tenant-repo';
import { commercialAccess } from './workspace-readiness';

export type AuthorizedWorkspace = {
  tenant: Tenant;
  workspaceRole: WorkspaceRole;
  canManageWorkspace: boolean;
  canManageBilling: boolean;
};

type AccessError = { response: Response };

export async function authorizeWorkspace(
  db: D1Database,
  identifier: string,
  userId: number,
  portal?: RequestPortalContext,
): Promise<AuthorizedWorkspace | AccessError> {
  const workspace = await findWorkspaceStatusByIdentifier(db, identifier);
  if (workspace?.active !== 1) {
    return {
      response: jsonResponse(
        { error: 'Negócio inativo ou não encontrado.', code: 'WORKSPACE_NOT_FOUND' },
        404,
      ),
    };
  }
  const tenant = await getTenantById(db, workspace.id);
  if (tenant?.active !== 1) {
    return {
      response: jsonResponse(
        { error: 'Negócio inativo ou não encontrado.', code: 'WORKSPACE_NOT_FOUND' },
        404,
      ),
    };
  }
  const permissions = await workspacePermissions(db, tenant, userId, portal);
  if (!permissions.workspaceRole) {
    return {
      response: jsonResponse(
        { error: 'Você não possui acesso a este negócio.', code: 'ACCESS_DENIED' },
        403,
      ),
    };
  }
  return { tenant, ...permissions, workspaceRole: permissions.workspaceRole };
}

export async function requireSession(
  request: Request,
  env: Env,
  portalArg?: RequestPortalContext,
): Promise<
  | (AuthorizedWorkspace & AuthenticatedAccount & { session: SessionUser & { tenantId: string } })
  | AccessError
> {
  const account = await authenticateAccount(request, env, portalArg);
  if ('response' in account) return { response: account.response };
  if (isSuperAdminAuthorized(account.user.email, account.user.role, env)) {
    return {
      response: jsonResponse({ error: 'Acesso exclusivo à administração da plataforma.' }, 403),
    };
  }
  const identifier = selectedWorkspace(request, account.session);
  if (!identifier) {
    return {
      response: jsonResponse({ error: 'Nenhum negócio selecionado.', code: 'NO_WORKSPACE' }, 400),
    };
  }
  const context = await authorizeWorkspace(env.DB, identifier, account.user.id, account.portal);
  if ('response' in context) return { response: context.response };
  return { ...account, ...context, session: { ...account.session, tenantId: context.tenant.id } };
}

export async function authenticatedBusiness(
  request: Request,
  env: Env,
  portal?: RequestPortalContext,
) {
  const context = await requireSession(request, env, portal);
  if ('response' in context) return context;
  return { ...context, access: commercialAccess(context.tenant) };
}
