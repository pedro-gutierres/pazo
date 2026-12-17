import {
  authenticateAccount,
  isSuperAdminAuthorized,
  type AuthenticatedAccount,
  type RequestPortalContext,
} from '../account';
import { authenticatedBusiness } from '../app/workspace/workspace-session';
import { AppError } from '../shared/errors';
import type { Env } from '../shared/types';

export type WorkspaceRouteContext = Awaited<ReturnType<typeof authenticatedBusiness>>;

export async function requireAccountAuth(
  request: Request,
  env: Env,
  portal?: RequestPortalContext,
): Promise<AuthenticatedAccount> {
  const account = await authenticateAccount(request, env, portal);
  if (isSuperAdminAuthorized(account.user.email, account.user.role, env))
    throw new AppError(403, 'FORBIDDEN', 'Acesso exclusivo à administração da plataforma.');
  return account;
}

export const requireWorkspaceAuth = authenticatedBusiness;

export async function requireWorkspaceManager(
  request: Request,
  env: Env,
  portal?: RequestPortalContext,
): Promise<WorkspaceRouteContext> {
  const context = await requireWorkspaceAuth(request, env, portal);
  if (!context.canManageWorkspace)
    throw new AppError(403, 'FORBIDDEN', 'Acesso exclusivo à administração do negócio.');
  return context;
}

/** O Início é de quem cuida do negócio e de quem só acompanha; quem atende entra em Conversas. */
export async function requireHomeAccess(
  request: Request,
  env: Env,
  portal?: RequestPortalContext,
): Promise<WorkspaceRouteContext> {
  const context = await requireWorkspaceAuth(request, env, portal);
  if (!context.canManageWorkspace && context.workspaceRole !== 'viewer')
    throw new AppError(403, 'FORBIDDEN', 'Acesso exclusivo à administração do negócio.');
  return context;
}

export async function requireBillingOwner(
  request: Request,
  env: Env,
  portal?: RequestPortalContext,
): Promise<WorkspaceRouteContext> {
  const context = await requireWorkspaceAuth(request, env, portal);
  if (context.portal.kind === 'team' || !context.canManageBilling)
    throw new AppError(
      403,
      'FORBIDDEN',
      'Só quem criou a conta pode fazer isso, entrando por pazo.dev.',
    );
  return context;
}

export function assertModuleEnabled(enabled: boolean, message: string): void {
  if (!enabled) throw new AppError(403, 'MODULE_DISABLED', message);
}
