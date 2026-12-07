import {
  activationConnectionFields,
  enableChannelAttendance,
  loadWorkspaceAttendance,
  pauseChannelAttendance,
  type AttendanceActivationInput,
} from '../attendance';
import {
  instagramAccountForWorkspace,
  type InstagramAccount,
  type SupportedChannel,
} from '../channels';
import { ruleReference } from '../rules';
import { AppError } from '../shared/errors';
import type { Tenant } from '../shared/types';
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

function activationConflictError(access: unknown) {
  return new AppError(
    409,
    undefined,
    'A configuração do canal mudou. Confira os requisitos e tente ativar novamente.',
    noStore,
    { access },
  );
}

function buildConfigurationSnapshot(tenant: Tenant, userId: number) {
  return [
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
}

export async function reviewChannelActivation(
  db: D1Database,
  tenant: Tenant,
  userId: number,
  channel: string | null,
) {
  if (channel !== 'whatsapp' && channel !== 'instagram') {
    throw new AppError(400, undefined, 'Informe um canal e uma ação válidos.');
  }
  const [instagram, rules] = await Promise.all([
    instagramAccountForWorkspace(db, tenant.id),
    loadWorkspaceAttendance(db, tenant),
  ]);
  const access = publicWorkspaceAccess(tenant, instagram, rules);
  const state = access.channels[channel];
  const rule = rules[channel];
  if (!access.can_prepare || !state.ready || state.enabled || !rule) {
    throw activationConflictError(access);
  }
  const configuration = buildConfigurationSnapshot(tenant, userId);
  const connection = connectionSnapshot(tenant, instagram, channel);
  const id = await reviewId(channel, [...configuration, ruleReference(rule)], connection);
  return { access, review: { channel, id } };
}

export async function toggleChannelActivation(
  db: D1Database,
  tenant: Tenant,
  userId: number,
  body: AttendanceActivationInput,
) {
  const channel = body.channel;
  if ((channel !== 'whatsapp' && channel !== 'instagram') || body.enabled === undefined) {
    throw new AppError(400, undefined, 'Informe um canal e uma ação válidos.');
  }
  const [instagram, rules] = await Promise.all([
    instagramAccountForWorkspace(db, tenant.id),
    loadWorkspaceAttendance(db, tenant),
  ]);
  const access = publicWorkspaceAccess(tenant, instagram, rules);
  const state = access.channels[channel];
  const refreshAccess = async () =>
    loadWorkspaceAccess(db, (await getTenantById(db, tenant.id)) ?? tenant);

  if (body.enabled === false) {
    const paused = await pauseChannelAttendance(db, channel, tenant.id, userId);
    const updated = await refreshAccess();
    if (!paused && updated.channels[channel].enabled) throw activationConflictError(updated);
    return { success: true, access: updated };
  }

  const rule = rules[channel];
  if (!access.can_prepare || !state.ready || state.enabled || !rule) {
    throw activationConflictError(access);
  }
  const configuration = buildConfigurationSnapshot(tenant, userId);
  const connection = connectionSnapshot(tenant, instagram, channel);
  const id = await reviewId(channel, [...configuration, ruleReference(rule)], connection);
  if (body.reviewId !== id) throw activationConflictError(access);

  const enabled = await enableChannelAttendance(db, {
    channel,
    configuration,
    connection,
    ruleId: rule.id,
    ruleUpdatedAt: rule.updated_at,
    attendanceSelectionSql: attendanceSelectionJsonSql('t.id', 't.vertical'),
  });
  const updated = await refreshAccess();
  if (!enabled) throw activationConflictError(updated);
  return { success: true, access: updated };
}
