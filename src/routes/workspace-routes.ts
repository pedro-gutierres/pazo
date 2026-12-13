import {
  authenticateAccount,
  getWorkspaceDetails,
  growWorkspace,
  isSuperAdminAuthorized,
  listUserWorkspaces,
  updateWorkspace,
  workspaceGrowBody,
  workspaceSettingsBody,
  type RequestPortalContext,
} from '../account';
import { attendanceActivationBody } from '../attendance';
import { reviewAccountActivation, toggleAccountActivation } from '../app/attendance-activation';
import { createBusinessFromNiche, rebuildBusinessFromNiche } from '../app/business-creation';
import { creationBody } from '../app/business-creation-contract';
import { loadWorkspaceHome } from '../app/workspace-home';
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
  if (path !== '/api/workspaces' && !path.startsWith('/api/workspace/')) return null;
  const method = request.method;
  try {
    if (path === '/api/workspaces') {
      const account = await authenticateAccount(request, env, portal);
      const { user } = account;
      if (isSuperAdminAuthorized(user.email, user.role, env)) {
        return jsonResponse({ error: 'Acesso exclusivo à administração da plataforma.' }, 403);
      }
      if (method === 'GET') {
        const workspaces = await listUserWorkspaces(env.DB, user.id, account.portal);
        return jsonResponse({ workspaces, userSlug: user.slug });
      }
      if (method === 'POST') {
        if (account.portal.kind === 'team') {
          return jsonResponse(
            { error: 'Novos negócios só podem ser criados pelo titular no painel principal.' },
            403,
          );
        }
        const body = await readJsonBody(request, creationBody, WORKSPACE_BODY_LIMIT);
        return jsonResponse(await createBusinessFromNiche(env, user.id, body), 201);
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
    if (path === '/api/workspace/rebuild') {
      if (method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
      const body = await readJsonBody(request, creationBody, WORKSPACE_BODY_LIMIT);
      return jsonResponse(await rebuildBusinessFromNiche(env, tenant, user.id, body), 200, noStore);
    }
    if (path === '/api/workspace/home') {
      if (method !== 'GET') return jsonResponse({ error: 'Método não permitido.' }, 405);
      return jsonResponse(
        await loadWorkspaceHome(env, tenant, user.id, context.canManageWorkspace),
        200,
        noStore,
      );
    }
    if (path === '/api/workspace/grow') {
      if (method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
      const body = await readJsonBody(request, workspaceGrowBody, WORKSPACE_BODY_LIMIT);
      return jsonResponse(
        await growWorkspace(env.DB, tenant, user.id, body.preset_id),
        200,
        noStore,
      );
    }
    const tracking = await handleTrackingRoutes(request, env, path, tenant);
    if (tracking) return tracking;
    if (path === '/api/workspace/settings') {
      if (method === 'GET')
        return jsonResponse(await getWorkspaceDetails(env.DB, tenant, context.canManageBilling));
      if (method === 'PATCH') {
        const body = await readJsonBody(request, workspaceSettingsBody, WORKSPACE_BODY_LIMIT);
        return jsonResponse(await updateWorkspace(env.DB, tenant, body));
      }
    }
    if (path === '/api/workspace/operational') {
      if (method === 'GET') {
        const rawAccountId = url.searchParams.get('channelAccountId');
        const parsedAccountId = rawAccountId !== null ? Number(rawAccountId) : NaN;
        if (!Number.isSafeInteger(parsedAccountId) || parsedAccountId < 1) {
          return jsonResponse({ error: 'Conexão inválida.' }, 400, noStore);
        }
        return jsonResponse(
          await reviewAccountActivation(env.DB, tenant, user.id, parsedAccountId),
          200,
          noStore,
        );
      }
      if (method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
      const body = await readJsonBody(request, attendanceActivationBody, WORKSPACE_BODY_LIMIT);
      return jsonResponse(
        await toggleAccountActivation(env.DB, tenant, user.id, body),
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
