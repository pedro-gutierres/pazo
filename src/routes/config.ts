import { isSupportedChannel } from '../channels';
import type { Env } from '../shared/types';
import { requireSession } from '../account/api-auth';
import type { RequestPortalContext } from '../account/portal-host';
import {
  ConfigChangedError,
  getTenantConfig,
  patchTenantConfig,
  type ChannelConfigGuard,
} from '../db';
import { channelConfig, validateConfigPatch } from '../channels';
import { jsonResponse } from '../shared/http';
import { tenantConfig } from '../account/access';
import { parseWorkspaceModules } from '../account/workspace-modules';
import { SoloTransitionError, syncSoloProfessional, validateSoloTransition } from '../agenda/solo';
import { attendanceSnapshot, liveRuleImpact, ruleConfirmation } from '../rules/changes';
import { findRule, ruleReference } from '../rules';
import { instagramAccountForWorkspace } from '../channels';

export async function handleConfigRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
): Promise<Response | null> {
  // -------------------------------------------------------------------------
  // APIS DE CONFIGURAÇÃO & TREINAMENTO DA IA (AUTENTICADAS)
  // -------------------------------------------------------------------------
  const channelConfigMatch = url.pathname.match(/^\/api\/channels\/([a-z][a-z0-9_-]*)\/config$/);
  if (url.pathname === '/api/business/config' || channelConfigMatch) {
    const auth = await requireSession(request, env, portal);
    if ('response' in auth) return auth.response;
    if (!auth.canManageWorkspace)
      return jsonResponse({ error: 'Acesso exclusivo à administração do workspace.' }, 403);
    const tenantId = auth.session.tenantId;
    const area = url.pathname === '/api/business/config' ? 'business' : 'channel';
    const channel = channelConfigMatch?.[1] || 'whatsapp';
    if (!isSupportedChannel(channel)) return jsonResponse({ error: 'Canal indisponível.' }, 404);
    if (request.method === 'GET') {
      const cfg = (await getTenantConfig(env.DB, tenantId)) || { clinic_name: '' };
      return area === 'business'
        ? jsonResponse({ config: cfg })
        : jsonResponse({ config: channelConfig(cfg, channel, auth.tenant.phone_number_id) });
    }
    if (request.method !== 'PATCH') return jsonResponse({ error: 'Método não permitido' }, 405);
    try {
      const patch = (await request.json()) as Record<string, unknown>;
      if (!patch || typeof patch !== 'object' || Array.isArray(patch))
        return jsonResponse({ error: 'Configuração inválida.' }, 400);
      if (area === 'business') {
        const currentCfg = tenantConfig(auth.tenant);
        const nextTeamStructure = patch.team_structure ?? currentCfg.team_structure;
        if (nextTeamStructure === 'solo') {
          await validateSoloTransition(env.DB, tenantId);
        }
        if (patch.hours_mode === 'always') {
          patch.hours = 'Todos os dias, 24 horas';
          delete patch.schedule_days;
        } else if (patch.schedule_days !== undefined) {
          const days = patch.schedule_days;
          if (
            !Array.isArray(days) ||
            days.length !== 7 ||
            new Set(days.map((d) => d?.day)).size !== 7 ||
            days.some(
              (d) =>
                !d ||
                !Number.isInteger(d.day) ||
                d.day < 0 ||
                d.day > 6 ||
                typeof d.enabled !== 'boolean' ||
                ![d.startHour, d.endHour].every(
                  (h) => typeof h === 'string' && /^([01]\d|2[0-3])$/.test(h),
                ) ||
                ![d.startMinute, d.endMinute].every((m) =>
                  ['00', '10', '20', '30', '40', '50'].includes(m),
                ) ||
                (d.enabled && d.startHour + ':' + d.startMinute >= d.endHour + ':' + d.endMinute),
            )
          )
            return jsonResponse({ error: 'Dias ou horários inválidos.' }, 400);
          const labels = [
            'Domingo',
            'Segunda-feira',
            'Terça-feira',
            'Quarta-feira',
            'Quinta-feira',
            'Sexta-feira',
            'Sábado',
          ];
          patch.hours = [...days]
            .sort((a, b) => a.day - b.day)
            .filter((d) => d.enabled)
            .map(
              (d) =>
                `${labels[d.day]}: ${d.startHour}:${d.startMinute} às ${d.endHour}:${d.endMinute}`,
            )
            .join(' | ');
        }
      }
      let guard: ChannelConfigGuard | undefined;
      if (area === 'channel') {
        const { confirmation, previous_rule_id: previousRuleId } = patch;
        delete patch.confirmation;
        delete patch.previous_rule_id;
        validateConfigPatch(patch, area);
        if (channel !== 'whatsapp' && Object.hasOwn(patch, 'typing_indicator'))
          return jsonResponse(
            { error: 'O indicador de digitação está disponível no WhatsApp.' },
            400,
          );
        const cfg = tenantConfig(auth.tenant);
        const selected = channelConfig(cfg, channel).rule_id ?? null;
        if (previousRuleId !== undefined && previousRuleId !== selected) {
          return jsonResponse(
            { error: 'O vínculo mudou. Atualize a página Ativação antes de salvar.' },
            409,
          );
        }
        if (Object.hasOwn(patch, 'rule_id') && patch.rule_id !== selected) {
          const id = patch.rule_id as string | null;
          const [rule, instagram] = await Promise.all([
            id ? findRule(env.DB, tenantId, id) : null,
            instagramAccountForWorkspace(env.DB, tenantId),
          ]);
          if (id && !rule) return jsonResponse({ error: 'Regra não encontrada.' }, 404);
          const snapshot = attendanceSnapshot(auth.tenant, instagram);
          const impact = liveRuleImpact(auth.tenant, instagram, channel, rule);
          const expected = impact.length
            ? await ruleConfirmation([
                tenantId,
                channel,
                snapshot,
                patch,
                ruleReference(rule),
                impact,
              ])
            : null;
          if (confirmation && !expected)
            return jsonResponse(
              { error: 'A situação do canal mudou. Revise o vínculo do canal em Ativação.' },
              409,
            );
          if (expected && confirmation !== expected)
            return jsonResponse(
              {
                error: 'Revise o impacto da troca de regra antes de salvar.',
                code: 'RULE_CONFIRMATION',
                confirmation: expected,
                impact,
              },
              409,
            );
          const pauses = impact.some((item) => item.pauses);
          guard = {
            snapshot,
            ruleId: id,
            ruleVersion: rule?.updated_at ?? null,
            closersActive: rule?.professional_active ?? false,
            pauseWhatsApp: pauses && channel === 'whatsapp',
            pauseInstagramId: pauses && channel === 'instagram' ? (instagram?.id ?? null) : null,
          };
        } else {
          // Omitting an unchanged selection avoids overwriting a concurrent channel change.
          if (confirmation)
            return jsonResponse(
              { error: 'O vínculo mudou. Revise o vínculo do canal em Ativação.' },
              409,
            );
          delete patch.rule_id;
        }
      }
      const config = await patchTenantConfig(env.DB, tenantId, area, patch, channel, guard);
      let soloProfessionalId: number | undefined;
      if (area === 'business' && config.team_structure === 'solo') {
        const isHealth = parseWorkspaceModules(auth.tenant).health === true;
        soloProfessionalId = await syncSoloProfessional(env.DB, tenantId, config, isHealth);
      }
      return jsonResponse({
        success: true,
        config:
          area === 'business'
            ? config
            : channelConfig(config, channel, auth.tenant.phone_number_id),
        ...(soloProfessionalId !== undefined ? { solo_professional_id: soloProfessionalId } : {}),
      });
    } catch (err) {
      const status =
        err instanceof ConfigChangedError || err instanceof SoloTransitionError ? 409 : 400;
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Configuração inválida.' },
        status,
      );
    }
  }

  return null;
}
