import type { RequestPortalContext } from '../account';
import { agendaModeBody } from '../agenda';
import { registeredAttendance } from '../app/attendance-registration';
import { resolveSimulationProfile } from '../app/connection-impact';
import { simulatedOnlinePayment } from '../app/online-payments';
import { loadWorkspaceAccess, saveOnboardingAgendaMode } from '../app/onboarding';
import { authenticatedBusiness } from '../app/workspace-session';
import { loadCommercialAccess } from '../app/workspace-readiness';
import { jsonResponse, readJsonBody } from '../shared/http';
import type { Env } from '../shared/types';
import { handleBillingRoutes } from './billing-routes';
import { handleChannelConversationApi } from './conversations-routes';
import { handleAttendanceSimulationRoute } from './simulation-routes';
import { handleSupportRoutes } from './support-routes';

export async function preflightApi(
  request: Request,
  env: Env,
  url: URL,
  ctx?: ExecutionContext,
  portal?: RequestPortalContext,
): Promise<Response | null> {
  const path = url.pathname;
  if (
    !path.startsWith('/api/') ||
    path.startsWith('/api/auth/') ||
    path.startsWith('/api/admin/') ||
    path === '/api/team' ||
    path.startsWith('/api/team/') ||
    ['/api/time', '/api/account/email', '/api/account/password'].includes(path)
  )
    return null;

  if (path === '/api/support' || path.startsWith('/api/support/'))
    return handleSupportRoutes(request, env, url, ctx, portal);

  const business = await authenticatedBusiness(request, env, portal);
  const { tenant, access, canManageWorkspace, canManageBilling } = business;
  const conversations = path.match(
    /^\/api\/channels\/([a-z][a-z0-9_-]*)\/conversations(?:\/(.*))?$/,
  );
  const readOnly = request.method === 'GET' || request.method === 'HEAD';
  const adminOnly = () =>
    jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);

  if (path.startsWith('/api/billing')) {
    if (business.portal.kind === 'team' || !canManageBilling) {
      return jsonResponse(
        { error: 'A cobrança e o plano são gerenciados exclusivamente pelo titular da conta.' },
        403,
      );
    }
    return handleBillingRoutes(
      request,
      env,
      tenant,
      canManageBilling,
      tenant.owner_user_id ?? business.user.id,
    );
  }
  if (path === '/api/attendance/simulation')
    return handleAttendanceSimulationRoute(request, env, business, {
      resolveRegistered: registeredAttendance,
      resolveOnlinePayment: simulatedOnlinePayment,
      resolveProfile: resolveSimulationProfile,
    });

  const agendaRoute =
    path.startsWith('/api/appointments') ||
    path.startsWith('/api/agenda/') ||
    path === '/api/onboarding/agenda';
  if (agendaRoute && !access.modules.agenda) {
    return jsonResponse({ error: 'A Agenda está desativada.', code: 'MODULE_DISABLED' }, 403);
  }
  if (!canManageWorkspace) {
    const allowed =
      Boolean(conversations) ||
      path === '/api/media' ||
      path === '/api/appointments' ||
      (readOnly &&
        [
          '/api/connections',
          '/api/onboarding',
          '/api/professionals',
          '/api/agenda/blocks',
          '/api/appointments/conflict',
        ].includes(path));
    if (!allowed) return adminOnly();
  }

  if (path.startsWith('/api/onboarding')) {
    if (path === '/api/onboarding' && request.method === 'GET') {
      return jsonResponse({ access: await loadWorkspaceAccess(env.DB, tenant) });
    }
    if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
    if (!canManageWorkspace) return adminOnly();
    if (path === '/api/onboarding/agenda') {
      const body = await readJsonBody(request, agendaModeBody, 32 * 1024);
      return jsonResponse(await saveOnboardingAgendaMode(env.DB, tenant, canManageWorkspace, body));
    }
    return jsonResponse({ error: 'Rota não encontrada.' }, 404);
  }

  if (
    path === '/api/appointments/run-confirmations' &&
    !(await loadCommercialAccess(env.DB, tenant)).can_operate
  ) {
    return jsonResponse({ error: 'Ative o atendimento automático para enviar confirmações.' }, 403);
  }
  if (conversations?.[1]) {
    return handleChannelConversationApi(
      request,
      env,
      tenant.id,
      conversations[1],
      conversations[2]?.split('/').filter(Boolean) || [],
      { actor: business.user, ...access.modules, ctx },
    );
  }
  return null;
}
