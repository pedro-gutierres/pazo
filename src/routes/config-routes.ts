import {
  attendanceSettingsBody,
  emptyAttendanceSettings,
  readAttendanceSettings,
  upsertAttendanceSettings,
  validateAttendanceSettings,
} from '../attendance';
import {
  channelConfigPatchBody,
  getAccountChannelSettings,
  isSupportedChannel,
  patchAccountChannelSettings,
} from '../channels';
import { requireSession } from '../app/workspace-session';
import type { Env } from '../shared/types';
import {
  businessConfigPatchBody,
  computeProfileRevision,
  getTenantProfileRevision,
  normalizeBusinessSchedule,
  patchTenantConfig,
  settleNicheAnswers,
  splitWorkspaceFields,
  tenantConfig,
  type BusinessConfigResponse,
  type ChannelConfigResponse,
  type RequestPortalContext,
} from '../account';
import { AppError } from '../shared/errors';
import { jsonResponse, readJsonBody } from '../shared/http';

const configBodyLimit = 32 * 1024;
const noStore = { 'cache-control': 'no-store' };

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
      return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403, noStore);
    const { tenant } = auth;
    if (request.method === 'GET') {
      const settings = readAttendanceSettings(tenant.attendance_settings_snapshot, tenant.id);
      return jsonResponse({ settings: settings ?? emptyAttendanceSettings }, 200, noStore);
    }
    if (request.method !== 'PUT')
      return jsonResponse({ error: 'Método não permitido.' }, 405, noStore);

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
        noStore,
      );
    return jsonResponse({ settings }, 200, noStore);
  }

  const channelConfigMatch = url.pathname.match(/^\/api\/channels\/([a-z][a-z0-9_-]*)\/config$/);
  if (url.pathname === '/api/business/config' || channelConfigMatch) {
    const auth = await requireSession(request, env, portal);
    if (!auth.canManageWorkspace)
      return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403, noStore);
    const tenantId = auth.session.tenantId;
    const area = url.pathname === '/api/business/config' ? 'business' : 'channel';
    const channel = channelConfigMatch?.[1] || 'whatsapp';
    if (!isSupportedChannel(channel))
      return jsonResponse({ error: 'Canal indisponível.' }, 404, noStore);

    if (area === 'business') {
      if (request.method === 'GET') {
        const cfg = tenantConfig(auth.tenant);
        const profileRevision = await computeProfileRevision(
          auth.tenant.name,
          auth.tenant.business_profile,
        );
        return jsonResponse(
          { config: cfg, profileRevision } satisfies BusinessConfigResponse,
          200,
          noStore,
        );
      }
      if (request.method !== 'PATCH')
        return jsonResponse({ error: 'Método não permitido' }, 405, noStore);
      const business = splitWorkspaceFields(
        await readJsonBody(request, businessConfigPatchBody, configBodyLimit),
      );
      try {
        normalizeBusinessSchedule(business.config);
        if (business.config.niche_answers)
          business.config.niche_answers = await settleNicheAnswers(
            env.DB,
            auth.tenant,
            auth.session.userId,
            business.config.niche_answers,
            tenantConfig(auth.tenant).niche_answers,
          );
        const config = await patchTenantConfig(
          env.DB,
          tenantId,
          business.config,
          business.workspace,
          auth.tenant.catalog,
          business.expectedRevision,
        );
        const profileRevision = await getTenantProfileRevision(env.DB, tenantId);
        return jsonResponse(
          {
            success: true,
            config,
            profileRevision,
          } satisfies BusinessConfigResponse,
          200,
          noStore,
        );
      } catch (err) {
        if (err instanceof AppError) throw err;
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Configuração inválida.' },
          400,
          noStore,
        );
      }
    }

    if (request.method === 'GET') {
      const rawAccountId = url.searchParams.get('channelAccountId');
      const channelAccountId = rawAccountId !== null ? Number(rawAccountId) : NaN;
      if (!Number.isSafeInteger(channelAccountId) || channelAccountId < 1) {
        return jsonResponse({ error: 'Informe uma conexão válida.' }, 400, noStore);
      }
      const settings = await getAccountChannelSettings(env.DB, tenantId, channel, channelAccountId);
      if (!settings) return jsonResponse({ error: 'Conexão não encontrada.' }, 404, noStore);
      return jsonResponse({ config: settings } satisfies ChannelConfigResponse, 200, noStore);
    }
    if (request.method !== 'PATCH')
      return jsonResponse({ error: 'Método não permitido' }, 405, noStore);
    const body = await readJsonBody(request, channelConfigPatchBody, configBodyLimit);
    const settings = await patchAccountChannelSettings(env.DB, {
      tenantId,
      channel,
      channelAccountId: body.channelAccountId,
      typingIndicator: body.typing_indicator,
      expectedRevision: body.expectedRevision,
    });
    return jsonResponse(
      { success: true, config: settings } satisfies ChannelConfigResponse,
      200,
      noStore,
    );
  }

  return null;
}
