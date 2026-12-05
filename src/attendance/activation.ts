import {
  getTenantById,
  loadWorkspaceAccess,
  publicWorkspaceAccess,
  tenantConfig,
} from '../account';
import {
  instagramAccountForWorkspace,
  type InstagramAccount,
  type SupportedChannel,
} from '../channels';
import { loadWorkspaceRules, ruleReference } from '../rules';
import { jsonResponse, readJsonBody } from '../shared/http';
import type { Env, Tenant } from '../shared/types';
import { attendanceActivationBody } from './activation-contract';
import { enableChannelAttendance, pauseChannelAttendance } from './activation-repo';

const noStore = { 'cache-control': 'no-store' };

function connectionSnapshot(
  tenant: Tenant,
  instagram: InstagramAccount | null,
  channel: SupportedChannel,
) {
  if (channel === 'whatsapp')
    return [
      tenant.phone_number_id,
      tenant.waba_id,
      tenant.access_token_enc,
      tenant.whatsapp_diagnosed_at ?? null,
      tenant.wa_health_status ?? 'unknown',
      tenant.whatsapp_ai_version ?? 0,
      tenant.wa_display_phone ?? null,
      tenant.wa_verified_name ?? null,
    ];
  return instagram
    ? [
        instagram.id,
        instagram.connection_version,
        instagram.access_token_enc,
        instagram.ai_version,
        instagram.username,
        instagram.display_name,
      ]
    : [];
}

async function reviewId(
  channel: SupportedChannel,
  configuration: unknown[],
  connection: unknown[],
) {
  const bytes = new TextEncoder().encode(JSON.stringify([channel, configuration, connection]));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function handleAttendanceActivation(
  request: Request,
  env: Env,
  tenant: Tenant,
  userId: number,
) {
  const reviewing = request.method === 'GET';
  if (!reviewing && request.method !== 'POST')
    return jsonResponse({ error: 'Método não permitido.' }, 405);
  const body = reviewing ? null : await readJsonBody(request, attendanceActivationBody, 32 * 1024);
  const channel = reviewing ? new URL(request.url).searchParams.get('channel') : body?.channel;
  if (
    (channel !== 'whatsapp' && channel !== 'instagram') ||
    (!reviewing && body?.enabled === undefined)
  ) {
    return jsonResponse({ error: 'Informe um canal e uma ação válidos.' }, 400);
  }

  const [instagram, rules] = await Promise.all([
    instagramAccountForWorkspace(env.DB, tenant.id),
    loadWorkspaceRules(env.DB, tenant.id, tenantConfig(tenant)),
  ]);
  const access = publicWorkspaceAccess(tenant, instagram, rules);
  const state = access.channels[channel];
  const conflicts = (updated = access) =>
    jsonResponse(
      {
        error: 'A configuração do canal mudou. Confira os requisitos e tente ativar novamente.',
        access: updated,
      },
      409,
      noStore,
    );
  const refreshAccess = async () =>
    loadWorkspaceAccess(env.DB, (await getTenantById(env.DB, tenant.id)) ?? tenant);

  if (body?.enabled === false) {
    const paused = await pauseChannelAttendance(env.DB, channel, tenant.id, userId);
    const updated = await refreshAccess();
    if (!paused && updated.channels[channel].enabled) return conflicts(updated);
    return jsonResponse({ success: true, access: updated }, 200, noStore);
  }

  const rule = rules[channel];
  if (!access.can_prepare || !state.ready || state.enabled || !rule) return conflicts();
  const configuration = [
    tenant.id,
    userId,
    tenant.bot_config,
    tenant.modules_json ?? null,
    tenant.agenda_ready_at ?? null,
    tenant.schedule_mode ?? null,
  ];
  const connection = connectionSnapshot(tenant, instagram, channel);
  const id = await reviewId(channel, [...configuration, ruleReference(rule)], connection);
  if (reviewing) return jsonResponse({ access, review: { channel, id } }, 200, noStore);
  if (body?.reviewId !== id) return conflicts();

  const enabled = await enableChannelAttendance(env.DB, {
    channel,
    configuration,
    connection,
    ruleId: rule.id,
    ruleUpdatedAt: rule.updated_at,
  });
  const updated = await refreshAccess();
  if (!enabled) return conflicts(updated);
  return jsonResponse({ success: true, access: updated }, 200, noStore);
}
