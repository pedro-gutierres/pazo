import {
  activationConnectionFields,
  attendanceActivationBody,
  enableChannelAttendance,
  loadWorkspaceAttendance,
  pauseChannelAttendance,
} from '../attendance';
import {
  instagramAccountForWorkspace,
  type InstagramAccount,
  type SupportedChannel,
} from '../channels';
import { ruleReference } from '../rules';
import { jsonResponse, readJsonBody } from '../shared/http';
import type { Env, Tenant } from '../shared/types';
import { attendanceSelectionJsonSql } from './attendance-selection-repo';
import { loadWorkspaceAccess, publicWorkspaceAccess } from './onboarding';
import { getTenantById } from './tenant-repo';

const noStore = { 'cache-control': 'no-store' };

/** Mesma ordem de `activationConnectionFields`: a ativação só grava se nada disso mudou. */
function connectionSnapshot(
  tenant: Tenant,
  instagram: InstagramAccount | null,
  channel: SupportedChannel,
): unknown[] {
  const whatsapp = tenant.whatsapp;
  if (channel === 'whatsapp')
    return whatsapp
      ? [
          whatsapp.account_id,
          whatsapp.generation,
          whatsapp.access_token_enc,
          whatsapp.ai_version,
          whatsapp.display_phone,
          whatsapp.verified_name,
          whatsapp.diagnosed_at,
          whatsapp.health_status,
          whatsapp.waba_id,
        ]
      : activationConnectionFields.map(() => null);
  return instagram
    ? [
        instagram.id,
        instagram.connection_version,
        instagram.access_token_enc,
        instagram.ai_version,
        instagram.username,
        instagram.display_name,
        null,
        'unknown',
        null,
      ]
    : activationConnectionFields.map(() => null);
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
    loadWorkspaceAttendance(env.DB, tenant),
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
    tenant.business_profile,
    tenant.catalog_snapshot,
    tenant.channels_snapshot,
    JSON.stringify([
      tenant.vertical ?? 'agenda',
      tenant.niche_template ?? null,
      tenant.addons_snapshot ?? '[]',
    ]),
    tenant.agenda_ready_at ?? null,
    tenant.schedule_mode ?? null,
    tenant.attendance_settings_snapshot ?? null,
    tenant.attendance_selection_snapshot ?? null,
    tenant.active_people_count,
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
    attendanceSelectionSql: attendanceSelectionJsonSql('t.id', 't.vertical'),
  });
  const updated = await refreshAccess();
  if (!enabled) return conflicts(updated);
  return jsonResponse({ success: true, access: updated }, 200, noStore);
}
