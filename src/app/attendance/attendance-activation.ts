import { businessKindSnapshot } from '../../account';
import {
  type AttendanceActivationInput,
  type AttendanceActivationResult,
  type AttendanceActivationReview,
  enableAccountAttendance,
  pauseAccountAttendance,
} from '../../attendance';
import { catalogSelection } from '../../catalog';
import {
  instagramAccountFrom,
  loadConnection,
  type ResolvedChannelConnection,
  type SupportedChannel,
  whatsappAccountFrom,
} from '../../channels';
import { ruleReference } from '../../rules';
import { AppError } from '../../shared/errors';
import type { Tenant } from '../../shared/types';
import {
  attendanceSelectionJsonSql,
  readProfileSelectionSnapshot,
} from './attendance-selection-repo';
import { loadEffectiveAccountAttendance } from './connection-impact';
import { loadWorkspaceAccess } from '../workspace/onboarding';
import { getTenantById } from '../workspace/tenant-repo';
import { commercialAccess } from '../workspace/workspace-readiness';

const noStore = { 'cache-control': 'no-store' };

function resolvedConnectionSnapshot(conn: ResolvedChannelConnection): unknown[] {
  const { account } = conn;
  const wa = whatsappAccountFrom(conn);
  if (wa) {
    return [
      wa.account_id,
      wa.generation,
      wa.access_token_enc,
      wa.ai_version,
      account.username,
      account.display_name,
      wa.diagnosed_at,
      wa.health_status,
      wa.waba_id,
      account.metadata_json,
    ];
  }
  return [
    account.id,
    account.connection_version,
    account.access_token_enc,
    account.ai_version,
    account.username,
    account.display_name,
    null,
    'unknown',
    null,
    account.metadata_json,
  ];
}

function connectionLabel(conn: ResolvedChannelConnection): string {
  const { account } = conn;
  const wa = whatsappAccountFrom(conn);
  if (wa) return wa.display_phone || wa.verified_name || 'Número ' + wa.phone_number_id;
  return account.username
    ? '@' + account.username
    : account.display_name || 'Conta ' + account.external_account_id;
}

async function reviewId(
  channel: SupportedChannel,
  configuration: unknown[],
  connection: unknown[],
  extra: unknown[],
) {
  const bytes = new TextEncoder().encode(
    JSON.stringify([channel, configuration, connection, ...extra]),
  );
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function activationConflictError(access?: unknown) {
  return new AppError(
    409,
    undefined,
    'A configuração do canal mudou. Confira os requisitos e tente ativar novamente.',
    noStore,
    access ? { access } : undefined,
  );
}

function buildConfigurationSnapshot(
  tenant: Tenant,
  userId: number,
  selectionSnapshot?: string | null,
) {
  return [
    tenant.id,
    userId,
    tenant.business_profile,
    tenant.catalog_snapshot,
    tenant.channels_snapshot,
    businessKindSnapshot(tenant),
    tenant.agenda_ready_at ?? null,
    tenant.schedule_mode ?? null,
    tenant.attendance_settings_snapshot ?? null,
    selectionSnapshot !== undefined
      ? selectionSnapshot
      : (tenant.attendance_selection_snapshot ?? null),
    tenant.active_people_count,
  ];
}

async function loadAnyChannelConnection(
  db: D1Database,
  tenantId: string,
  channelAccountId: number,
) {
  return (
    (await loadConnection(db, { tenantId, channelAccountId, channel: 'whatsapp' })) ??
    (await loadConnection(db, { tenantId, channelAccountId, channel: 'instagram' }))
  );
}

export async function reviewAccountActivation(
  db: D1Database,
  tenant: Tenant,
  userId: number,
  channelAccountId: number,
): Promise<AttendanceActivationReview> {
  const conn = await loadAnyChannelConnection(db, tenant.id, channelAccountId);
  if (!conn) {
    throw new AppError(404, 'CONNECTION_NOT_FOUND', 'Conexão não encontrada.');
  }
  const effective = await loadEffectiveAccountAttendance(
    db,
    tenant,
    conn.channel,
    conn.channelAccountId,
  );
  const access = commercialAccess(
    tenant,
    Date.now(),
    conn.channel,
    instagramAccountFrom(conn),
    effective.rule,
    whatsappAccountFrom(conn),
  );
  if (
    !access.can_prepare ||
    !access.ready ||
    access.enabled ||
    !effective.rule ||
    !effective.profileId ||
    effective.profileRevision === null ||
    effective.bindingRevision === null
  ) {
    throw activationConflictError(await loadWorkspaceAccess(db, tenant));
  }
  const selectionSnapshot = await readProfileSelectionSnapshot(
    db,
    tenant.id,
    tenant.vertical,
    effective.profileId,
  );
  const configuration = buildConfigurationSnapshot(tenant, userId, selectionSnapshot);
  const connection = resolvedConnectionSnapshot(conn);
  const id = await reviewId(
    conn.channel,
    [...configuration, ruleReference(effective.rule)],
    connection,
    [
      conn.channelAccountId,
      effective.profileId,
      effective.profileRevision,
      effective.bindingRevision,
    ],
  );
  return {
    channelAccountId: conn.channelAccountId,
    channel: conn.channel,
    label: connectionLabel(conn),
    connectionVersion: conn.connectionVersion,
    aiVersion: conn.aiVersion,
    aiEnabled: conn.aiEnabled,
    profile: {
      id: effective.profileId,
      name: effective.profileName,
      revision: effective.profileRevision,
    },
    validOfferIds: catalogSelection(effective.rule) ?? [],
    review: { channel: conn.channel, channelAccountId: conn.channelAccountId, id },
    access: await loadWorkspaceAccess(db, tenant),
  };
}

export async function toggleAccountActivation(
  db: D1Database,
  tenant: Tenant,
  userId: number,
  body: AttendanceActivationInput,
): Promise<AttendanceActivationResult> {
  const conn = await loadAnyChannelConnection(db, tenant.id, body.channelAccountId);
  if (!conn) {
    throw new AppError(404, 'CONNECTION_NOT_FOUND', 'Conexão não encontrada.');
  }
  if (
    conn.connectionVersion !== body.expectedConnectionVersion ||
    conn.aiVersion !== body.expectedAiVersion
  ) {
    throw activationConflictError(await loadWorkspaceAccess(db, tenant));
  }

  const refreshAccess = async () =>
    loadWorkspaceAccess(db, (await getTenantById(db, tenant.id)) ?? tenant);

  if (body.enabled === false) {
    const paused = await pauseAccountAttendance(
      db,
      tenant.id,
      userId,
      conn.channelAccountId,
      body.expectedConnectionVersion,
      body.expectedAiVersion,
    );
    const updated = await loadAnyChannelConnection(db, tenant.id, conn.channelAccountId);
    if (!paused && updated?.aiEnabled) throw activationConflictError(await refreshAccess());
    return {
      success: true,
      account: updated
        ? {
            channelAccountId: updated.channelAccountId,
            channel: updated.channel,
            aiEnabled: updated.aiEnabled,
            aiVersion: updated.aiVersion,
            connectionVersion: updated.connectionVersion,
          }
        : null,
      access: await refreshAccess(),
    };
  }

  const effective = await loadEffectiveAccountAttendance(
    db,
    tenant,
    conn.channel,
    conn.channelAccountId,
  );
  const access = commercialAccess(
    tenant,
    Date.now(),
    conn.channel,
    instagramAccountFrom(conn),
    effective.rule,
    whatsappAccountFrom(conn),
  );
  if (
    !access.can_prepare ||
    !access.ready ||
    access.enabled ||
    !effective.rule ||
    !effective.profileId ||
    effective.profileRevision === null ||
    effective.bindingRevision === null
  ) {
    throw activationConflictError(await loadWorkspaceAccess(db, tenant));
  }
  const selectionSnapshot = await readProfileSelectionSnapshot(
    db,
    tenant.id,
    tenant.vertical,
    effective.profileId,
  );
  const configuration = buildConfigurationSnapshot(tenant, userId, selectionSnapshot);
  const connection = resolvedConnectionSnapshot(conn);
  const id = await reviewId(
    conn.channel,
    [...configuration, ruleReference(effective.rule)],
    connection,
    [
      conn.channelAccountId,
      effective.profileId,
      effective.profileRevision,
      effective.bindingRevision,
    ],
  );
  if (!body.reviewId || body.reviewId !== id) {
    throw activationConflictError(await loadWorkspaceAccess(db, tenant));
  }

  const escapedProfileId = `'${effective.profileId.replace(/'/g, "''")}'`;
  const enabled = await enableAccountAttendance(db, {
    channel: conn.channel,
    channelAccountId: conn.channelAccountId,
    attendanceId: effective.profileId,
    profileRevision: effective.profileRevision,
    bindingRevision: effective.bindingRevision,
    configuration,
    connection,
    ruleId: effective.rule.id,
    ruleUpdatedAt: effective.rule.updated_at,
    attendanceSelectionSql: attendanceSelectionJsonSql('t.id', 't.vertical', escapedProfileId),
  });
  if (!enabled) throw activationConflictError(await refreshAccess());
  const updated = await loadAnyChannelConnection(db, tenant.id, conn.channelAccountId);
  return {
    success: true,
    account: updated
      ? {
          channelAccountId: updated.channelAccountId,
          channel: updated.channel,
          aiEnabled: updated.aiEnabled,
          aiVersion: updated.aiVersion,
          connectionVersion: updated.connectionVersion,
        }
      : null,
    access: await refreshAccess(),
  };
}
