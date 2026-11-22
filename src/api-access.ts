import type { Env } from './types';
import { authenticatedBusiness, handleOnboarding } from './onboarding';
import { handleAttendanceSimulation } from './attendance-simulation';
import { handleSupport } from './support-chat';
import { handleBilling } from './billing';
import { agendaImport } from './agenda-import';
import { agendaBlocks } from './agenda-blocks';
import { handleChannelConversationApi } from './channel-conversations';
import { jsonResponse } from './http';
import { loadCommercialAccess } from './access';

export async function preflightApi(request: Request, env: Env, url: URL, ctx?: ExecutionContext): Promise<Response | null> {
  const path = url.pathname;
  if (!path.startsWith('/api/') || path.startsWith('/api/auth/') || path.startsWith('/api/admin/')
    || ['/api/time','/api/clinic/email','/api/clinic/password'].includes(path)) return null;

  if (path === '/api/support' || path.startsWith('/api/support/')) return handleSupport(request, env, url, ctx);

  const business = await authenticatedBusiness(request, env);
  if ('response' in business) return business.response;
  const { tenant, access, canManageWorkspace, canManageBilling } = business;
  const conversations = path.match(/^\/api\/channels\/([a-z][a-z0-9_-]*)\/conversations(?:\/(.*))?$/);
  const readOnly = request.method === 'GET' || request.method === 'HEAD';
  const adminOnly = () => jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);

  if (path.startsWith('/api/billing')) {
    return handleBilling(request, env, tenant, canManageBilling, tenant.owner_user_id ?? business.user.id);
  }
  if (path === '/api/attendance/simulation') return handleAttendanceSimulation(request, env, business);

  const agendaRoute = path === '/api/professionals' || path.startsWith('/api/appointments')
    || path.startsWith('/api/agenda/') || path === '/api/onboarding/agenda';
  if (agendaRoute && !access.modules.agenda) {
    return jsonResponse({ error: 'A Agenda está desativada.', code: 'MODULE_DISABLED' }, 403);
  }
  if (!canManageWorkspace) {
    const allowed = Boolean(conversations) || path === '/api/media' || path === '/api/appointments'
      || (readOnly && ['/api/onboarding','/api/professionals','/api/agenda/blocks'].includes(path));
    if (!allowed) return adminOnly();
  }

  if (path.startsWith('/api/agenda/import/')) return agendaImport(request, env, tenant, canManageWorkspace);
  if (path === '/api/agenda/blocks') return agendaBlocks(request, env, tenant, canManageWorkspace);
  if (path.startsWith('/api/onboarding')) return handleOnboarding(request, env, tenant, canManageWorkspace);

  if (path === '/api/appointments/run-confirmations' && !(await loadCommercialAccess(env.DB, tenant)).can_operate) {
    return jsonResponse({ error: 'Ative o atendimento automático para enviar confirmações.' }, 403);
  }
  if (['/api/clinic/whatsapp/manual','/api/clinic/whatsapp/embedded-signup'].includes(path) && request.method === 'POST') {
    let payload: { numberScenario?: unknown } | null;
    try { payload = await request.clone().json(); } catch { return jsonResponse({ error: 'JSON inválido.' }, 400); }
    if (payload?.numberScenario !== 'new_dedicated') {
      return jsonResponse({ error: 'Conecte um número novo e dedicado.', code: 'EXISTING_NUMBER_REVIEW_REQUIRED' }, 409);
    }
  }
  if (conversations) {
    return handleChannelConversationApi(request, env, tenant.id, conversations[1],
      conversations[2]?.split('/').filter(Boolean) || [], { actor: business.user, ...access.modules, ctx });
  }
  return null;
}
