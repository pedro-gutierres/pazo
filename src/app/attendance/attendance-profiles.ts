import {
  archiveAttendanceProfileStatement,
  DEFAULT_ATTENDANCE_PROFILE_ID,
  findAttendanceProfileByRequestId,
  getAttendanceProfile,
  insertAttendanceProfileStatement,
  listAttendanceProfiles,
  listBoundAccountsForTenant,
  mergeBehaviorOverrides,
  parseBehaviorOverrides,
  pauseAccountIdsStatement,
  pauseAllAccountsAtomicStatement,
  updateAttendanceProfileStatement,
  upsertAttendanceBindingStatement,
  type AttendanceProfileRow,
  type CreateAttendanceProfileInput,
  type PatchAttendanceProfileInput,
  type PauseAllAttendanceInput,
  type PutAttendanceBindingInput,
  type PutProfileRuleInput,
} from '../../attendance';
import { catalogSelection } from '../../catalog';
import { listConnectionSummaries, type ManagedConnectionBinding } from '../../channels';
import {
  deleteConsultiveProfileRuleStatement,
  findRule,
  upsertConsultiveProfileRuleStatement,
  validateEffectiveRule,
} from '../../rules';
import { AppError } from '../../shared/errors';
import type { SupportedChannel, Tenant } from '../../shared/types';
import { businessAttendanceId, verticalUsesChannelRules } from '../../shared/vertical-contract';
import {
  commitAttendanceChanges,
  copyProfileSelectionStatements,
} from './attendance-selection-repo';
import {
  accountDisplayLabel,
  computeAttendanceImpact,
  guardedAttendanceImpact,
  loadProfileRule,
  sha256Hex,
} from './connection-impact';

const CONFLICT_MESSAGE = 'Isso mudou em outra tela. Confira antes de continuar.';
const SINGLE_PROFILE_VERTICALS = new Set(['orders', 'quotes']);

export interface AttendanceProfileSummary {
  id: string;
  name: string;
  isDefault: boolean;
  revision: number;
  overrides: ReturnType<typeof parseBehaviorOverrides>;
  validOfferIds: string[];
  allowCatalogActions: boolean;
  ruleId: string | null;
  ready: boolean;
  boundAccounts: Array<{
    channelAccountId: number;
    channel: SupportedChannel;
    label: string;
    aiEnabled: boolean;
    status: string;
    connectionVersion: number;
    aiVersion: number;
    bindingRevision: number | null;
  }>;
  reach: {
    connectedCount: number;
    enabledCount: number;
  };
}

function formatProfileSummary(
  row: AttendanceProfileRow,
  boundAccounts: Awaited<ReturnType<typeof listBoundAccountsForTenant>>,
  rule: Awaited<ReturnType<typeof loadProfileRule>>,
): AttendanceProfileSummary {
  const mine = boundAccounts.filter((acc) => acc.attendance_id === row.id);
  const connected = mine.filter((acc) => acc.status === 'connected');
  const enabled = connected.filter((acc) => acc.ai_enabled === 1);
  return {
    id: row.id,
    name: row.name,
    isDefault: row.is_default === 1,
    revision: row.revision,
    overrides: parseBehaviorOverrides(row.behavior_overrides_json),
    validOfferIds: catalogSelection(rule) ?? [],
    allowCatalogActions: rule?.allow_catalog_actions === true,
    ruleId: rule && rule.id !== businessAttendanceId ? rule.id : null,
    ready: Boolean(rule && rule.catalog_ready !== false),
    boundAccounts: mine.map((acc) => ({
      channelAccountId: acc.channel_account_id,
      channel: acc.channel,
      label: accountDisplayLabel(acc),
      aiEnabled: acc.ai_enabled === 1,
      status: acc.status,
      connectionVersion: acc.connection_version,
      aiVersion: acc.ai_version,
      bindingRevision: acc.binding_revision,
    })),
    reach: {
      connectedCount: connected.length,
      enabledCount: enabled.length,
    },
  };
}

export async function listConnectionsWithBindings(
  db: D1Database,
  tenant: Tenant,
  options: { channel?: SupportedChannel; canManage: boolean },
) {
  const [summaries, boundAccounts, profiles] = await Promise.all([
    listConnectionSummaries(db, tenant.id, options),
    listBoundAccountsForTenant(db, tenant.id),
    listAttendanceProfiles(db, tenant.id, false),
  ]);
  if (!options.canManage) return summaries;
  const profileNames = new Map(profiles.map((p) => [p.id, p.name]));
  const boundMap = new Map(boundAccounts.map((b) => [b.channel_account_id, b]));
  return summaries.map((conn) => {
    const bound = boundMap.get(conn.id);
    const attendanceId = bound?.attendance_id ?? null;
    return {
      ...conn,
      attendanceId,
      profileName: attendanceId ? (profileNames.get(attendanceId) ?? null) : null,
      bindingRevision: bound?.binding_revision ?? null,
    } satisfies typeof conn & ManagedConnectionBinding;
  });
}

export async function listProfilesWithBindings(
  db: D1Database,
  tenant: Tenant,
): Promise<AttendanceProfileSummary[]> {
  const [profiles, boundAccounts] = await Promise.all([
    listAttendanceProfiles(db, tenant.id, false),
    listBoundAccountsForTenant(db, tenant.id),
  ]);
  const summaries: AttendanceProfileSummary[] = [];
  for (const profile of profiles) {
    const rule = await loadProfileRule(db, tenant, profile.id);
    summaries.push(formatProfileSummary(profile, boundAccounts, rule));
  }
  return summaries;
}

export async function createAttendanceProfile(
  db: D1Database,
  tenant: Tenant,
  input: CreateAttendanceProfileInput,
): Promise<{ profile: AttendanceProfileSummary; created: boolean }> {
  if (SINGLE_PROFILE_VERTICALS.has(tenant.vertical)) {
    throw new AppError(
      400,
      'EXTRA_PROFILE_NOT_SUPPORTED',
      'Pedidos e Orçamentos usam um único atendimento por negócio.',
    );
  }
  const payloadHash = await sha256Hex({
    name: input.name,
    copyFromId: input.copyFromId ?? null,
  });
  const existing = await findAttendanceProfileByRequestId(db, tenant.id, input.requestId);
  if (existing) {
    if (existing.creation_payload_hash !== payloadHash) {
      throw new AppError(409, 'PROFILE_REQUEST_CONFLICT', CONFLICT_MESSAGE);
    }
    const [boundAccounts, rule] = await Promise.all([
      listBoundAccountsForTenant(db, tenant.id),
      loadProfileRule(db, tenant, existing.id),
    ]);
    return { profile: formatProfileSummary(existing, boundAccounts, rule), created: false };
  }

  let overrides = {};
  let sourceId: string | null = null;
  if (input.copyFromId) {
    const source = await getAttendanceProfile(db, tenant.id, input.copyFromId);
    if (!source || source.archived_at) {
      throw new AppError(404, 'PROFILE_NOT_FOUND', 'Atendimento de origem não encontrado.');
    }
    overrides = parseBehaviorOverrides(source.behavior_overrides_json);
    sourceId = source.id;
  }

  const id = `att_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const statements: D1PreparedStatement[] = [
    insertAttendanceProfileStatement(db, {
      tenantId: tenant.id,
      id,
      name: input.name,
      overrides,
      requestId: input.requestId,
      payloadHash,
    }),
  ];
  if (sourceId) {
    statements.push(
      ...copyProfileSelectionStatements(db, tenant.id, tenant.vertical, sourceId, id),
    );
  }
  await commitAttendanceChanges(db, statements);

  const created = await getAttendanceProfile(db, tenant.id, id);
  if (!created)
    throw new AppError(500, 'PROFILE_CREATE_FAILED', 'Não foi possível criar o atendimento.');
  const [boundAccounts, rule] = await Promise.all([
    listBoundAccountsForTenant(db, tenant.id),
    loadProfileRule(db, tenant, created.id),
  ]);
  return { profile: formatProfileSummary(created, boundAccounts, rule), created: true };
}

export async function patchAttendanceProfile(
  db: D1Database,
  tenant: Tenant,
  profileId: string,
  input: PatchAttendanceProfileInput,
): Promise<{ profile: AttendanceProfileSummary | null; archived: boolean }> {
  const existing = await getAttendanceProfile(db, tenant.id, profileId);
  if (!existing || existing.archived_at) {
    throw new AppError(404, 'PROFILE_NOT_FOUND', 'Atendimento não encontrado.');
  }
  if (existing.revision !== input.expectedRevision) {
    throw new AppError(409, 'PROFILE_CONFLICT', CONFLICT_MESSAGE);
  }
  if (input.archive === true) {
    if (existing.is_default === 1) {
      throw new AppError(
        400,
        'CANNOT_ARCHIVE_DEFAULT',
        'O atendimento principal não pode ser arquivado.',
      );
    }
    const result = await archiveAttendanceProfileStatement(
      db,
      tenant.id,
      profileId,
      input.expectedRevision,
    ).run();
    if (!result.meta.changes) {
      const bound = (await listBoundAccountsForTenant(db, tenant.id)).filter(
        (acc) => acc.attendance_id === profileId,
      );
      if (bound.length > 0) {
        throw new AppError(
          409,
          'PROFILE_IN_USE',
          'Desvincule as conexões antes de arquivar este atendimento.',
        );
      }
      throw new AppError(409, 'PROFILE_CONFLICT', CONFLICT_MESSAGE);
    }
    return { profile: null, archived: true };
  }

  const nextName = input.name ?? existing.name;
  const currentOverrides = parseBehaviorOverrides(existing.behavior_overrides_json);
  const nextOverrides = input.overrides
    ? mergeBehaviorOverrides(currentOverrides, input.overrides)
    : currentOverrides;

  const result = await updateAttendanceProfileStatement(db, {
    tenantId: tenant.id,
    id: profileId,
    expectedRevision: input.expectedRevision,
    name: nextName,
    overrides: nextOverrides,
  }).run();
  if (!result.meta.changes) {
    throw new AppError(409, 'PROFILE_CONFLICT', CONFLICT_MESSAGE);
  }
  const updated = await getAttendanceProfile(db, tenant.id, profileId);
  if (!updated) throw new AppError(404, 'PROFILE_NOT_FOUND', 'Atendimento não encontrado.');
  const [boundAccounts, rule] = await Promise.all([
    listBoundAccountsForTenant(db, tenant.id),
    loadProfileRule(db, tenant, updated.id),
  ]);
  return { profile: formatProfileSummary(updated, boundAccounts, rule), archived: false };
}

export async function putAttendanceBinding(
  db: D1Database,
  tenant: Tenant,
  channelAccountId: number,
  input: PutAttendanceBindingInput,
  userId: number,
) {
  if (
    SINGLE_PROFILE_VERTICALS.has(tenant.vertical) &&
    input.attendanceId !== DEFAULT_ATTENDANCE_PROFILE_ID
  ) {
    throw new AppError(
      400,
      'EXTRA_PROFILE_NOT_SUPPORTED',
      'Pedidos e Orçamentos usam um único atendimento por negócio.',
    );
  }
  const { preview, assertCurrent } = await guardedAttendanceImpact(db, tenant, {
    action: 'binding_put',
    channelAccountId,
    attendanceId: input.attendanceId,
    expectedBindingRevision: input.expectedBindingRevision,
    expectedConnectionVersion: input.expectedConnectionVersion,
  });
  if (
    (preview.requiresPause || input.impactId !== undefined) &&
    input.impactId !== preview.impactId
  ) {
    throw new AppError(409, 'IMPACT_REVIEW_REQUIRED', CONFLICT_MESSAGE, undefined, {
      impact: preview,
    });
  }

  const statements: D1PreparedStatement[] = [
    upsertAttendanceBindingStatement(db, {
      tenantId: tenant.id,
      channelAccountId,
      attendanceId: input.attendanceId,
      expectedBindingRevision: input.expectedBindingRevision,
      expectedConnectionVersion: input.expectedConnectionVersion,
    }),
  ];
  const pauseIds = preview.affectedAccounts
    .filter((a) => a.willPause)
    .map((a) => a.channelAccountId);
  if (pauseIds.length > 0) {
    statements.push(pauseAccountIdsStatement(db, tenant.id, pauseIds, true));
  }
  const [, bindingResult] = await commitAttendanceChanges(db, [
    assertCurrent(userId),
    ...statements,
  ]);
  if (!bindingResult?.meta.changes) {
    throw new AppError(409, 'BINDING_CONFLICT', CONFLICT_MESSAGE);
  }
  const accounts = await listBoundAccountsForTenant(db, tenant.id);
  const updated = accounts.find((acc) => acc.channel_account_id === channelAccountId);
  return {
    binding: updated
      ? {
          channelAccountId: updated.channel_account_id,
          attendanceId: updated.attendance_id,
          revision: updated.binding_revision,
          aiEnabled: updated.ai_enabled === 1,
          aiVersion: updated.ai_version,
        }
      : null,
    pausedAccountIds: pauseIds,
  };
}

export async function putProfileConsultiveRule(
  db: D1Database,
  tenant: Tenant,
  profileId: string,
  input: PutProfileRuleInput,
  userId: number,
) {
  if (!verticalUsesChannelRules(tenant.vertical)) {
    throw new AppError(
      400,
      'NOT_CONSULTIVE',
      'Esta operação é exclusiva do atendimento Consultivo.',
    );
  }
  const { preview, assertCurrent } = await guardedAttendanceImpact(db, tenant, {
    action: 'profile_rule_put',
    attendanceId: profileId,
    expectedRevision: input.expectedRevision,
    ruleId: input.ruleId,
    allowCatalogActions: input.allowCatalogActions,
  });
  if (
    (preview.requiresPause || input.impactId !== undefined) &&
    input.impactId !== preview.impactId
  ) {
    throw new AppError(409, 'IMPACT_REVIEW_REQUIRED', CONFLICT_MESSAGE, undefined, {
      impact: preview,
    });
  }
  if (input.ruleId !== null) {
    const rule = await findRule(db, tenant.id, input.ruleId);
    if (!rule) throw new AppError(404, 'RULE_NOT_FOUND', 'Regra não encontrada.');
    await validateEffectiveRule(db, tenant, {
      ...rule,
      allow_catalog_actions: input.allowCatalogActions === true,
    });
  }
  const existing = await getAttendanceProfile(db, tenant.id, profileId);
  if (!existing || existing.archived_at) {
    throw new AppError(404, 'PROFILE_NOT_FOUND', 'Atendimento não encontrado.');
  }
  const statements: D1PreparedStatement[] = [
    input.ruleId === null
      ? deleteConsultiveProfileRuleStatement(db, tenant.id, profileId, input.expectedRevision)
      : upsertConsultiveProfileRuleStatement(db, {
          tenantId: tenant.id,
          attendanceId: profileId,
          ruleId: input.ruleId,
          allowCatalogActions: input.allowCatalogActions === true,
          expectedProfileRevision: input.expectedRevision,
        }),
    updateAttendanceProfileStatement(db, {
      tenantId: tenant.id,
      id: profileId,
      expectedRevision: input.expectedRevision,
      name: existing.name,
      overrides: parseBehaviorOverrides(existing.behavior_overrides_json),
    }),
  ];
  const pauseIds = preview.affectedAccounts
    .filter((a) => a.willPause)
    .map((a) => a.channelAccountId);
  if (pauseIds.length > 0) {
    statements.push(pauseAccountIdsStatement(db, tenant.id, pauseIds, true));
  }
  const results = await commitAttendanceChanges(db, [assertCurrent(userId), ...statements]);
  const profileUpdated = results[2]?.meta.changes ?? 0;
  if (!profileUpdated) {
    throw new AppError(409, 'PROFILE_CONFLICT', CONFLICT_MESSAGE);
  }
  const updated = await getAttendanceProfile(db, tenant.id, profileId);
  const [boundAccounts, rule] = await Promise.all([
    listBoundAccountsForTenant(db, tenant.id),
    loadProfileRule(db, tenant, profileId),
  ]);
  return {
    profile: updated ? formatProfileSummary(updated, boundAccounts, rule) : null,
    pausedAccountIds: pauseIds,
  };
}

export async function pauseAllAccountAttendance(
  db: D1Database,
  tenant: Tenant,
  input: PauseAllAttendanceInput,
  userId: number,
  hooks?: { injectLastStatement?: D1PreparedStatement },
) {
  const preview = await computeAttendanceImpact(db, tenant, {
    action: 'pause_all',
    targets: input.targets,
  });
  if (input.impactId !== preview.impactId) {
    throw new AppError(409, 'IMPACT_REVIEW_REQUIRED', CONFLICT_MESSAGE, undefined, {
      impact: preview,
    });
  }
  const sorted = [...input.targets].sort((a, b) => a.channelAccountId - b.channelAccountId);
  const statements: D1PreparedStatement[] = [
    pauseAllAccountsAtomicStatement(db, tenant.id, sorted, userId),
  ];
  if (hooks?.injectLastStatement) {
    statements.push(hooks.injectLastStatement);
  }
  const [result] = await commitAttendanceChanges(db, statements);
  if ((result?.meta.changes ?? 0) !== sorted.length) {
    throw new AppError(409, 'PAUSE_ALL_CONFLICT', CONFLICT_MESSAGE);
  }
  return {
    success: true,
    pausedAccountIds: sorted.map((t) => t.channelAccountId),
  };
}
