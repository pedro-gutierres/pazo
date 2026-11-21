import { isSupportedChannel } from '../channels';
import type { Env } from '../types';
import { requireSession } from '../api-auth';
import { ConfigChangedError, getTenantConfig, patchTenantConfig, type ChannelConfigGuard } from '../db';
import { channelConfig, normalizeStudioPatch, resolveAttendance } from '../channel-config';
import { jsonResponse } from '../http';
import { tenantConfig } from '../access';
import { attendanceSnapshot, liveFunnelImpact, funnelConfirmation } from '../funnel-changes';
import { funnelMeeting } from '../funnel-contract';
import { findFunnel, funnelReference } from '../repositories/funnels';
import { instagramAccountForWorkspace } from '../repositories/instagram-accounts';
import { parseWorkspaceModules } from '../workspace-modules';

export async function handleConfigRoutes(request: Request, env: Env, url: URL): Promise<Response | null> {
    // -------------------------------------------------------------------------
    // APIS DE CONFIGURAÇÃO & TREINAMENTO DA IA (AUTENTICADAS)
    // -------------------------------------------------------------------------
    const channelConfigMatch = url.pathname.match(/^\/api\/channels\/([a-z][a-z0-9_-]*)\/config$/);
    if (url.pathname === '/api/business/config' || channelConfigMatch) {
      const auth = await requireSession(request, env);
      if ('response' in auth) return auth.response;
      if (!auth.canManageWorkspace) return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);
      const channelSettings = (cfg: import('../types').BotConfig, channel: string) => {
        const { canSchedule, canHandoff, requiresAgenda, ...settings } = resolveAttendance(cfg, channel, parseWorkspaceModules(auth.tenant).agenda);
        return settings;
      };
      const tenantId = auth.session.tenantId;
      const area = url.pathname === '/api/business/config' ? 'business' : 'channel';
      const channel = channelConfigMatch?.[1] || 'whatsapp';
      if (!isSupportedChannel(channel)) return jsonResponse({ error: 'Canal indisponível.' }, 404);
      if (request.method === 'GET') {
        const cfg = await getTenantConfig(env.DB, tenantId) || { clinic_name: '' };
        return area === 'business'
          ? jsonResponse({ config: cfg })
          : jsonResponse({ config: channelSettings(cfg, channel) });
      }
      if (request.method !== 'PATCH') return jsonResponse({ error: 'Método não permitido' }, 405);
      try {
        const patch = await request.json() as Record<string, unknown>;
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return jsonResponse({ error: 'Configuração inválida.' }, 400);
        if (area === 'business') {
          if (patch.schedule_days !== undefined) {
            const days = patch.schedule_days;
            if (!Array.isArray(days) || days.length !== 7 || new Set(days.map(d => d?.day)).size !== 7
              || days.some(d => !d || !Number.isInteger(d.day) || d.day < 0 || d.day > 6 || typeof d.enabled !== 'boolean'
                || ![d.startHour,d.endHour].every(h => typeof h === 'string' && /^([01]\d|2[0-3])$/.test(h))
                || ![d.startMinute,d.endMinute].every(m => ['00','10','20','30','40','50'].includes(m))
                || d.enabled && (d.startHour+':'+d.startMinute) >= (d.endHour+':'+d.endMinute)))
              return jsonResponse({ error: 'Dias ou horários inválidos.' }, 400);
            const labels = ['Domingo','Segunda-feira','Terça-feira','Quarta-feira','Quinta-feira','Sexta-feira','Sábado'];
            patch.hours = [...days].sort((a,b) => a.day-b.day).filter(d => d.enabled)
              .map(d => `${labels[d.day]}: ${d.startHour}:${d.startMinute} às ${d.endHour}:${d.endMinute}`).join(' | ');
          }
        } else if (patch.voice_replies != null && typeof patch.voice_replies !== 'boolean') {
          return jsonResponse({ error: 'Opção de resposta por voz inválida.' }, 400);
        }
        let guard: ChannelConfigGuard | undefined;
        if (area === 'channel') {
          const { confirmation, previous_funnel_id: previousFunnelId } = patch;
          delete patch.confirmation;
          delete patch.previous_funnel_id;
          normalizeStudioPatch(patch, area);
          const cfg = tenantConfig(auth.tenant);
          const selected = channelConfig(cfg, channel).funnel_id ?? null;
          if (previousFunnelId !== undefined && previousFunnelId !== selected) {
            return jsonResponse({ error: 'O vínculo mudou. Reabra os parâmetros do canal antes de salvar.' }, 409);
          }
          if (Object.hasOwn(patch, 'funnel_id') && patch.funnel_id !== selected) {
            const id = patch.funnel_id as string | null;
            const [funnel, instagram] = await Promise.all([
              id ? findFunnel(env.DB, tenantId, id) : null, instagramAccountForWorkspace(env.DB, tenantId),
            ]);
            if (id && !funnel) return jsonResponse({ error: 'Funil não encontrado.' }, 404);
            if (funnel && !funnel.active) return jsonResponse({ error: 'Selecione um funil ativo.' }, 409);
            const snapshot = attendanceSnapshot(auth.tenant, instagram);
            const impact = liveFunnelImpact(auth.tenant, instagram, channel, funnel);
            const expected = impact.length ? await funnelConfirmation([tenantId, channel, snapshot, patch, funnelReference(funnel), impact]) : null;
            if (confirmation && !expected) return jsonResponse({ error: 'A situação do canal mudou. Revise os parâmetros do canal.' }, 409);
            if (expected && confirmation !== expected) return jsonResponse({
              error: 'Revise o impacto da troca de funil antes de salvar.', code: 'FUNNEL_CONFIRMATION', confirmation: expected, impact,
            }, 409);
            const pauses = impact.some(item => item.pauses);
            guard = { snapshot, funnelId: id, funnelVersion: funnel?.updated_at ?? null,
              closerId: funnelMeeting(funnel)?.professional_id ?? null, closerActive: funnel?.professional_active ?? false,
              pauseWhatsApp: pauses && channel === 'whatsapp', pauseInstagramId: pauses && channel === 'instagram' ? instagram?.id ?? null : null };
          } else {
            // Omitting an unchanged selection avoids overwriting a concurrent channel change.
            if (confirmation) return jsonResponse({ error: 'O vínculo mudou. Revise os parâmetros do canal.' }, 409);
            delete patch.funnel_id;
          }
        }
        const config = await patchTenantConfig(env.DB, tenantId, area, patch, channel, guard);
        return jsonResponse({ success: true, config: area === 'business' ? config : channelSettings(config, channel) });
      } catch (err) {
        return jsonResponse({ error: err instanceof Error ? err.message : 'Configuração inválida.' }, err instanceof ConfigChangedError ? 409 : 400);
      }
    }

  return null;
}
