import {
  authenticateAccount,
  createWorkspace,
  getWorkspaceDetails,
  hasActiveTeamDirectory,
  isSuperAdminAuthorized,
  listUserWorkspaces,
  suggestBusinessVertical,
  updateWorkspace,
  workspaceBody,
  workspaceSuggestionBody,
  type RequestPortalContext,
} from '../account';
import { initAgendaConfigStatement } from '../agenda';
import { attendanceActivationBody } from '../attendance';
import { reviewChannelActivation, toggleChannelActivation } from '../app/attendance-activation';
import { seedOrdersAttendanceStatement } from '../app/orders';
import { requireSession } from '../app/workspace-session';
import { AppError } from '../shared/errors';
import { jsonResponse, readJsonBody } from '../shared/http';
import type { Env } from '../shared/types';
import { workspaceCrmRoutes } from './crm-routes';
import { handleTrackingRoutes } from './tracking-routes';

const WORKSPACE_BODY_LIMIT = 32 * 1024;
const noStore = { 'cache-control': 'no-store' };

export async function handleWorkspaceRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
  ctx?: ExecutionContext,
): Promise<Response | null> {
  const path = url.pathname;
  if (
    path !== '/api/workspaces' &&
    path !== '/api/workspaces/suggest' &&
    !path.startsWith('/api/workspace/')
  )
    return null;
  const method = request.method;
  try {
    if (path === '/api/workspaces/suggest') {
      if (method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
      await authenticateAccount(request, env, portal);
      const body = await readJsonBody(request, workspaceSuggestionBody, WORKSPACE_BODY_LIMIT);
      return jsonResponse(await suggestBusinessVertical(env, body.description));
    }
    if (path === '/api/workspaces') {
      const account = await authenticateAccount(request, env, portal);
      const { user } = account;
      if (isSuperAdminAuthorized(user.email, user.role, env)) {
        return jsonResponse({ error: 'Acesso exclusivo à administração da plataforma.' }, 403);
      }
      if (method === 'GET') {
        const [workspaces, hasTeamDirectory] = await Promise.all([
          listUserWorkspaces(env.DB, user.id, account.portal),
          account.portal.kind === 'main'
            ? hasActiveTeamDirectory(env.DB, user.id)
            : Promise.resolve(false),
        ]);
        return jsonResponse({ workspaces, userSlug: user.slug, hasTeamDirectory });
      }
      if (method === 'POST') {
        if (account.portal.kind === 'team') {
          return jsonResponse(
            { error: 'Novos negócios só podem ser criados pelo titular no painel principal.' },
            403,
          );
        }
        const body = await readJsonBody(request, workspaceBody, WORKSPACE_BODY_LIMIT);
        return jsonResponse(
          await createWorkspace(env.DB, user.id, body, ({ tenantId, vertical, addons }) => [
            ...(vertical === 'agenda' || addons.includes('agenda')
              ? [initAgendaConfigStatement(env.DB, tenantId, 'pazo')]
              : []),
            ...(vertical === 'orders' || addons.includes('orders')
              ? [seedOrdersAttendanceStatement(env.DB, tenantId, body.niche_template)]
              : []),
          ]),
          201,
        );
      }
      return jsonResponse({ error: 'Método não permitido.' }, 405);
    }

    const context = await requireSession(request, env, portal);
    const crm = await workspaceCrmRoutes(
      request,
      env,
      url,
      context.tenant,
      context.canManageWorkspace,
      { id: context.user.id, name: context.user.name || 'Equipe' },
      ctx,
    );
    if (crm) return crm;
    if (!context.canManageWorkspace) {
      return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);
    }
    const { tenant, user } = context;
    const tracking = await handleTrackingRoutes(request, env, path, tenant);
    if (tracking) return tracking;
    if (path === '/api/workspace/settings') {
      if (method === 'GET')
        return jsonResponse(await getWorkspaceDetails(env.DB, tenant, context.canManageBilling));
      if (method === 'PATCH') {
        const body = await readJsonBody(request, workspaceBody, WORKSPACE_BODY_LIMIT);
        return jsonResponse(
          await updateWorkspace(env.DB, tenant, body, ({ tenantId, vertical, addonsToEnable }) => [
            ...(vertical === 'agenda' || addonsToEnable.includes('agenda')
              ? [initAgendaConfigStatement(env.DB, tenantId, 'pazo')]
              : []),
            ...(vertical === 'orders' || addonsToEnable.includes('orders')
              ? [
                  seedOrdersAttendanceStatement(
                    env.DB,
                    tenantId,
                    body.niche_template !== undefined ? body.niche_template : tenant.niche_template,
                  ),
                ]
              : []),
          ]),
        );
      }
    }
    if (path === '/api/workspace/operational') {
      if (method === 'GET') {
        return jsonResponse(
          await reviewChannelActivation(env.DB, tenant, user.id, url.searchParams.get('channel')),
          200,
          noStore,
        );
      }
      if (method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
      const body = await readJsonBody(request, attendanceActivationBody, WORKSPACE_BODY_LIMIT);
      return jsonResponse(
        await toggleChannelActivation(env.DB, tenant, user.id, body),
        200,
        noStore,
      );
    }
    return jsonResponse({ error: 'Rota não encontrada.' }, 404);
  } catch (error) {
    if (error instanceof AppError) throw error;
    const message =
      error instanceof Error ? error.message : 'Não foi possível concluir a operação.';
    return jsonResponse({ error: message }, 400);
  }
}
