import {
  attendanceSettingsBody,
  emptyAttendanceSettings,
  readAttendanceSettings,
  upsertAttendanceSettings,
  validateAttendanceSettings,
} from '../attendance';
import {
  channelConfig,
  channelConfigPatchBody,
  instagramAccountForWorkspace,
  isSupportedChannel,
  patchChannelConfig,
  validateChannelPatch,
} from '../channels';
import {
  attendanceSnapshot,
  liveRuleImpact,
  sameAttendanceSnapshot,
} from '../app/attendance-snapshot';
import { requireSession } from '../app/workspace-session';
import type { Env } from '../shared/types';
import { verticalUsesChannelRules } from '../shared/vertical-contract';
import {
  businessConfigPatchBody,
  normalizeBusinessSchedule,
  parseWorkspaceModules,
  patchTenantConfig,
  settleNicheAnswers,
  splitWorkspaceFields,
  tenantConfig,
  type BusinessConfigPatch,
  type BusinessConfigResponse,
  type BusinessWorkspacePatch,
  type ChannelConfigResponse,
  type RequestPortalContext,
} from '../account';
import { AppError } from '../shared/errors';
import { jsonResponse, readJsonBody } from '../shared/http';
import { syncSoloProfessional } from '../agenda';
import { findRule, ruleConfirmation, ruleReference, type ChannelConfigGuard } from '../rules';

const configBodyLimit = 32 * 1024;

export async function handleConfigRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
): Promise<Response | null> {
  // -------------------------------------------------------------------------
  // APIS DE CONFIGURAÇÃO & TREINAMENTO DA IA (AUTENTICADAS)
  // -------------------------------------------------------------------------
  if (url.pathname === '/api/attendance/settings') {
    const auth = await requireSession(request, env, portal);
    if (!auth.canManageWorkspace)
      return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);
    const { tenant } = auth;
    if (request.method === 'GET') {
      const settings = readAttendanceSettings(tenant.attendance_settings_snapshot, tenant.id);
      return jsonResponse({
        settings: settings ?? emptyAttendanceSettings,
      });
    }
    if (request.method !== 'PUT') return jsonResponse({ error: 'Método não permitido.' }, 405);

    const body = await readJsonBody(request, attendanceSettingsBody, 600_000);
    const settings = await upsertAttendanceSettings(
      env.DB,
      tenant.id,
      validateAttendanceSettings(body),
    );
    if (!settings)
      return jsonResponse(
        { error: 'O atendimento mudou. Atualize a página antes de salvar.' },
        409,
      );
    return jsonResponse({ settings });
  }
  const channelConfigMatch = url.pathname.match(/^\/api\/channels\/([a-z][a-z0-9_-]*)\/config$/);
  if (url.pathname === '/api/business/config' || channelConfigMatch) {
    const auth = await requireSession(request, env, portal);
    if (!auth.canManageWorkspace)
      return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);
    const tenantId = auth.session.tenantId;
    const area = url.pathname === '/api/business/config' ? 'business' : 'channel';
    const channel = channelConfigMatch?.[1] || 'whatsapp';
    if (!isSupportedChannel(channel)) return jsonResponse({ error: 'Canal indisponível.' }, 404);
    if (request.method === 'GET') {
      if (area === 'business') {
        const cfg = tenantConfig(auth.tenant);
        return jsonResponse({ config: cfg } satisfies BusinessConfigResponse);
      }
      return jsonResponse({
        config: channelConfig(auth.tenant.channels, channel, auth.tenant.whatsapp?.phone_number_id),
      } satisfies ChannelConfigResponse);
    }
    if (request.method !== 'PATCH') return jsonResponse({ error: 'Método não permitido' }, 405);
    let business: { config: BusinessConfigPatch; workspace: BusinessWorkspacePatch } | undefined;
    let patch: Record<string, unknown>;
    if (area === 'business') {
      business = splitWorkspaceFields(
        await readJsonBody(request, businessConfigPatchBody, configBodyLimit),
      );
      patch = business.config;
    } else patch = await readJsonBody(request, channelConfigPatchBody, configBodyLimit);
    const workspace = business?.workspace ?? {};
    try {
      if (business) {
        normalizeBusinessSchedule(business.config);
        if (business.config.niche_answers)
          business.config.niche_answers = await settleNicheAnswers(
            env.DB,
            auth.tenant,
            auth.session.userId,
            business.config.niche_answers,
          );
      }
      let guard: ChannelConfigGuard | undefined;
      if (area === 'channel') {
        const { confirmation, previous_rule_id: previousRuleId } = patch;
        delete patch.confirmation;
        delete patch.previous_rule_id;
        validateChannelPatch(patch);
        if (
          !verticalUsesChannelRules(auth.tenant.vertical) &&
          (Object.hasOwn(patch, 'rule_id') || Object.hasOwn(patch, 'allow_catalog_actions'))
        )
          return jsonResponse({ error: 'Escolha as ofertas na página Atendimento.' }, 409);
        if (channel !== 'whatsapp' && Object.hasOwn(patch, 'typing_indicator'))
          return jsonResponse(
            { error: 'O indicador de digitação está disponível no WhatsApp.' },
            400,
          );
        const selected = channelConfig(auth.tenant.channels, channel).rule_id ?? null;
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
            snapshotSql: sameAttendanceSnapshot(10),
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
      if (area === 'business') {
        const config = await patchTenantConfig(
          env.DB,
          tenantId,
          patch,
          workspace,
          auth.tenant.catalog,
        );
        let soloProfessionalId: number | undefined;
        if (
          config.team_structure === 'solo' &&
          (Object.hasOwn(patch, 'hours_mode') || Object.hasOwn(patch, 'schedule_days'))
        ) {
          const isHealth =
            auth.tenant.vertical !== 'store' && parseWorkspaceModules(auth.tenant).health === true;
          soloProfessionalId = await syncSoloProfessional(env.DB, tenantId, config, isHealth);
        }
        return jsonResponse({
          success: true,
          config,
          ...(soloProfessionalId !== undefined ? { solo_professional_id: soloProfessionalId } : {}),
        } satisfies BusinessConfigResponse);
      }
      const settings = await patchChannelConfig(env.DB, tenantId, channel, patch, guard);
      return jsonResponse({
        success: true,
        config: channelConfig(
          { [channel]: settings },
          channel,
          auth.tenant.whatsapp?.phone_number_id,
        ),
      } satisfies ChannelConfigResponse);
    } catch (err) {
      if (err instanceof AppError) throw err;
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Configuração inválida.' },
        400,
      );
    }
  }

  return null;
}
