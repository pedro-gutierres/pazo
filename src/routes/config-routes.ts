import {
  businessConfigRoutes,
  computeProfileRevision,
  getTenantProfileRevision,
  normalizeBusinessSchedule,
  patchTenantConfig,
  settleNicheAnswers,
  splitWorkspaceFields,
  tenantConfig,
  type RequestPortalContext,
} from '../account';
import {
  attendanceSettingsRoutes,
  emptyAttendanceSettings,
  readAttendanceSettings,
  upsertAttendanceSettings,
  validateAttendanceSettings,
} from '../attendance';
import {
  channelConfigRoutes,
  getAccountChannelSettings,
  isSupportedChannel,
  patchAccountChannelSettings,
} from '../channels';
import { AppError } from '../shared/errors';
import { jsonResponse } from '../shared/http';
import type { Env } from '../shared/types';
import { requireWorkspaceManager, type WorkspaceRouteContext } from './route-auth';
import {
  matchRoute,
  readRouteBody,
  readRouteQuery,
  routeResponse,
  unmatchedRoute,
} from './route-io';

const noStore = { 'cache-control': 'no-store' };
const configRoutes = {
  readSettings: attendanceSettingsRoutes.read,
  saveSettings: attendanceSettingsRoutes.save,
  readBusiness: businessConfigRoutes.read,
  updateBusiness: businessConfigRoutes.update,
  readChannel: channelConfigRoutes.read,
  updateChannel: channelConfigRoutes.update,
};

/** Configurações do negócio, do atendimento comum e de cada conexão. */
export async function handleConfigRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
): Promise<Response | null> {
  const unmatched = unmatchedRoute(configRoutes, request, url);
  if (unmatched) return unmatched;
  const { tenant, user } = await requireWorkspaceManager(request, env, portal);

  if (matchRoute(configRoutes.readSettings, request, url)) {
    const settings = readAttendanceSettings(tenant.attendance_settings_snapshot, tenant.id);
    return routeResponse(
      configRoutes.readSettings,
      { settings: settings ?? emptyAttendanceSettings },
      200,
      noStore,
    );
  }
  if (matchRoute(configRoutes.saveSettings, request, url)) {
    const body = await readRouteBody(configRoutes.saveSettings, request);
    const settings = await upsertAttendanceSettings(
      env.DB,
      tenant.id,
      validateAttendanceSettings(body),
    );
    return settings
      ? routeResponse(configRoutes.saveSettings, { settings }, 200, noStore)
      : jsonResponse(
          { error: 'O atendimento mudou. Atualize a página antes de salvar.' },
          409,
          noStore,
        );
  }
  if (matchRoute(configRoutes.readBusiness, request, url)) {
    const profileRevision = await computeProfileRevision(tenant.name, tenant.business_profile);
    return routeResponse(
      configRoutes.readBusiness,
      { config: tenantConfig(tenant), profileRevision },
      200,
      noStore,
    );
  }
  if (matchRoute(configRoutes.updateBusiness, request, url))
    return updateBusinessConfig(request, env, tenant, user.id);
  return handleChannelConfig(request, env, url, tenant.id);
}

async function updateBusinessConfig(
  request: Request,
  env: Env,
  tenant: WorkspaceRouteContext['tenant'],
  userId: number,
): Promise<Response> {
  const business = splitWorkspaceFields(await readRouteBody(configRoutes.updateBusiness, request));
  try {
    normalizeBusinessSchedule(business.config);
    if (business.config.niche_answers)
      business.config.niche_answers = await settleNicheAnswers(
        env.DB,
        tenant,
        userId,
        business.config.niche_answers,
        tenantConfig(tenant).niche_answers,
      );
    const config = await patchTenantConfig(
      env.DB,
      tenant.id,
      business.config,
      business.workspace,
      tenant.catalog,
      business.expectedRevision,
    );
    const profileRevision = await getTenantProfileRevision(env.DB, tenant.id);
    return routeResponse(
      configRoutes.updateBusiness,
      { success: true, config, profileRevision },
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

async function handleChannelConfig(
  request: Request,
  env: Env,
  url: URL,
  tenantId: string,
): Promise<Response | null> {
  const read = matchRoute(configRoutes.readChannel, request, url);
  const update = matchRoute(configRoutes.updateChannel, request, url);
  const channel = (read ?? update)?.channel;
  if (!isSupportedChannel(channel))
    return jsonResponse({ error: 'Canal indisponível.' }, 404, noStore);
  if (read) {
    const { channelAccountId } = readRouteQuery(configRoutes.readChannel, url);
    const config = await getAccountChannelSettings(env.DB, tenantId, channel, channelAccountId);
    return config
      ? routeResponse(configRoutes.readChannel, { config }, 200, noStore)
      : jsonResponse({ error: 'Conexão não encontrada.' }, 404, noStore);
  }
  const body = await readRouteBody(configRoutes.updateChannel, request);
  const config = await patchAccountChannelSettings(env.DB, {
    tenantId,
    channel,
    channelAccountId: body.channelAccountId,
    typingIndicator: body.typing_indicator,
    expectedRevision: body.expectedRevision,
  });
  return routeResponse(configRoutes.updateChannel, { success: true, config }, 200, noStore);
}
