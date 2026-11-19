import type { Env } from './types';
import { authenticatedBusiness, handleOnboarding } from './onboarding';
import { handleSupport } from './support-chat';
import { handleBilling } from './billing';
import { agendaImport } from './agenda-import';
import { agendaBlocks } from './agenda-blocks';
import { handleChannelConversationApi } from './channel-conversations';
import { jsonResponse } from './http';

export async function preflightApi(request: Request, env: Env, url: URL): Promise<Response | null> {
  if (url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/auth/')
      && !url.pathname.startsWith('/api/admin/') && url.pathname !== '/api/time') {
      const business = await authenticatedBusiness(request, env);
      if ('response' in business) return business.response!;
      const { tenant, access, canManage } = business;
      const channelConversationMatch = url.pathname.match(/^\/api\/channels\/([a-z][a-z0-9_-]*)\/conversations(?:\/(.*))?$/);
      if (url.pathname === '/api/support' || url.pathname.startsWith('/api/support/')) {
        return handleSupport(request, env, business);
      }
      if (!canManage) {
        const staffPaths = ['/api/onboarding','/api/media','/api/appointments','/api/appointments/run-confirmations','/api/clinic/password'];
        const allowed = staffPaths.includes(url.pathname) || Boolean(channelConversationMatch) || (url.pathname === '/api/professionals' && request.method === 'GET') || (url.pathname === '/api/agenda/blocks' && request.method === 'GET');
        if (!allowed) return jsonResponse({error:'Acesso permitido apenas ao administrador.'},403);
      }
      if (url.pathname.startsWith('/api/billing')) return handleBilling(request,env,tenant,canManage,business.user.id);
      if (url.pathname.startsWith('/api/agenda/import/')) return agendaImport(request,env,tenant,canManage);
      if (url.pathname === '/api/agenda/blocks') return agendaBlocks(request, env, tenant, canManage);
      if (url.pathname.startsWith('/api/onboarding')) return handleOnboarding(request, env, tenant, canManage);
      const writes = !['GET','HEAD'].includes(request.method);
      const operational = ['/api/appointments/run-confirmations'].includes(url.pathname)
        || (url.pathname === '/api/appointments' && writes);
      if (operational && !access.can_operate) return jsonResponse({ error: 'O atendimento real está desativado. Consulte Preparação e plano.', code: 'OPERATION_BLOCKED', access }, 403);
      const prepares = (url.pathname === '/api/professionals' && writes)
        || ['/api/clinic/whatsapp/manual','/api/clinic/whatsapp/embedded-signup','/api/clinic/whatsapp/subscribe'].includes(url.pathname);
      if (prepares && (!access.can_prepare || !canManage)) return jsonResponse({ error: 'Inicie a preparação e utilize o acesso do responsável.', code: 'PREPARATION_REQUIRED' }, 403);
      if (!access.legacy_review_required && ['/api/clinic/whatsapp/manual','/api/clinic/whatsapp/embedded-signup'].includes(url.pathname)) {
        let payload:any;try { payload=await request.clone().json(); } catch { return jsonResponse({error:'JSON inválido.'},400); }
        if (payload?.numberScenario!=='new_dedicated') return jsonResponse({error:'Nesta etapa, conecte um número novo e dedicado. O uso de números existentes depende da validação do procedimento e do histórico.',code:'EXISTING_NUMBER_REVIEW_REQUIRED'},409);
      }
      if (channelConversationMatch) {
        if (!access.can_read_history) return jsonResponse({ error:'Histórico indisponível.' },403);
        if (writes && !access.can_operate) return jsonResponse({ error:'Atendimento real indisponível.' },403);
        return handleChannelConversationApi(request,env,tenant.id,channelConversationMatch[1],
          channelConversationMatch[2]?.split('/').filter(Boolean) || []);
      }
      if (['/api/media'].includes(url.pathname) && !access.can_read_history)
        return jsonResponse({ error: 'O atendimento real será liberado após a ativação.', code: 'OPERATION_BLOCKED' }, 403);
    }  return null;
}
