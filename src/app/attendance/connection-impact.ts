import { listProfessionals } from '../../agenda';
import {
  asAttendanceRule,
  attendanceWriteGuard,
  attendanceConflict,
  DEFAULT_ATTENDANCE_PROFILE_ID,
  getAttendanceBindingForAccount,
  getAttendanceProfile,
  listAttendanceProfiles,
  listBoundAccountsForTenant,
  parseBehaviorOverrides,
  readAttendanceSelection,
  type AttendanceImpactInput,
  type BoundAccountRow,
} from '../../attendance';
import { loadConnection } from '../../channels';
import { catalogReady, catalogSelection } from '../../catalog';
import {
  findRule,
  readConsultiveProfileRule,
  type ResolvedRule,
  type RuleBehavior,
} from '../../rules';
import { AppError } from '../../shared/errors';
import type { SupportedChannel, Tenant } from '../../shared/types';
import { verticalUsesChannelRules } from '../../shared/vertical-contract';
import { getVertical } from '../runtime/verticals-registry';
import { readProfileSelectionSnapshot } from './attendance-selection-repo';

export interface AffectedAccountImpact {
  channelAccountId: number;
  channel: SupportedChannel;
  label: string;
  currentAiEnabled: boolean;
  willPause: boolean;
  consequence: 'pause' | 'stays_paused' | 'invalidate_review' | 'none';
  connectionVersion: number;
  aiVersion: number;
  bindingRevision: number | null;
}

export interface AttendanceImpactPreview {
  impactId: string;
  action: AttendanceImpactInput['action'];
  requiresPause: boolean;
  affectedAccounts: AffectedAccountImpact[];
}

export interface EffectiveAccountAttendance {
  profileId: string | null;
  profileName: string | null;
  profileRevision: number | null;
  bindingRevision: number | null;
  overrides: Partial<RuleBehavior>;
  rule: ResolvedRule | null;
}

const CONFLICT_MESSAGE = 'Isso mudou em outra tela. Confira antes de continuar.';

export function accountDisplayLabel(row: BoundAccountRow): string {
  if (row.metadata_json) {
    try {
      const meta = JSON.parse(row.metadata_json) as Record<string, unknown>;
      if (typeof meta.display_phone === 'string' && meta.display_phone.trim()) {
        return meta.display_phone.trim();
      }
      if (typeof meta.verified_name === 'string' && meta.verified_name.trim()) {
        return meta.verified_name.trim();
      }
    } catch {
      // ignora metadado inválido
    }
  }
  if (row.channel === 'instagram' && row.username) {
    return `@${row.username.replace(/^@+/, '')}`;
  }
  return row.display_name || row.username || row.external_account_id;
}

export async function sha256Hex(payload: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function loadProfileRule(
  db: D1Database,
  tenant: Tenant,
  attendanceId: string,
): Promise<ResolvedRule | null> {
  if (verticalUsesChannelRules(tenant.vertical)) {
    const profileRule = await readConsultiveProfileRule(db, tenant.id, attendanceId);
    if (!profileRule) return null;
    const rule = await findRule(db, tenant.id, profileRule.rule_id);
    if (!rule) return null;
    return { ...rule, allow_catalog_actions: profileRule.allow_catalog_actions };
  }
  const snapshot =
    attendanceId === DEFAULT_ATTENDANCE_PROFILE_ID && tenant.attendance_selection_snapshot
      ? tenant.attendance_selection_snapshot
      : await readProfileSelectionSnapshot(db, tenant.id, tenant.vertical, attendanceId);
  const selection = readAttendanceSelection(snapshot);
  if (!selection) return null;
  const rule = asAttendanceRule(selection);
  const professionals =
    selection.vertical === 'agenda' ? await listProfessionals(db, tenant.id, true) : undefined;
  rule.catalog_ready = catalogReady(tenant.catalog, rule, professionals);
  return rule;
}

export async function resolveSimulationProfile(
  db: D1Database,
  tenant: Tenant,
  input: {
    attendanceId?: string;
    channelAccountId?: number;
    channel: SupportedChannel;
  },
) {
  let profileId = input.attendanceId;
  let bindingRevision: number | null = null;
  if (input.channelAccountId !== undefined) {
    const conn = await loadConnection(db, {
      tenantId: tenant.id,
      channelAccountId: input.channelAccountId,
      channel: input.channel,
      requireConnected: false,
    });
    if (!conn) {
      throw new AppError(404, 'CONNECTION_NOT_FOUND', 'Conexão não encontrada.');
    }
    const binding = await getAttendanceBindingForAccount(db, tenant.id, conn.channelAccountId);
    if (!binding) {
      throw new AppError(
        409,
        'CONNECTION_UNBOUND',
        'A conexão selecionada ainda não está vinculada a um atendimento.',
      );
    }
    bindingRevision = binding.revision;
    if (profileId && profileId !== binding.attendance_id) {
      throw new AppError(
        409,
        'CONNECTION_PROFILE_MISMATCH',
        'A conexão selecionada não está vinculada a este atendimento.',
      );
    }
    profileId = binding.attendance_id;
  }
  const targetId = profileId ?? DEFAULT_ATTENDANCE_PROFILE_ID;
  const profile = await getAttendanceProfile(db, tenant.id, targetId);
  if (!profile || profile.archived_at) {
    throw new AppError(404, 'PROFILE_NOT_FOUND', 'Atendimento não encontrado.');
  }
  const rule = await loadProfileRule(db, tenant, profile.id);
  return {
    profileId: profile.id,
    profileRevision: profile.revision,
    overrides: parseBehaviorOverrides(profile.behavior_overrides_json),
    rule,
    channelAccountId: input.channelAccountId ?? null,
    bindingRevision,
  };
}

export async function loadEffectiveAccountAttendance(
  db: D1Database,
  tenant: Tenant,
  _channel: SupportedChannel,
  channelAccountId?: number | null,
): Promise<EffectiveAccountAttendance> {
  if (channelAccountId != null) {
    const binding = await getAttendanceBindingForAccount(db, tenant.id, channelAccountId);
    if (!binding) {
      return {
        profileId: null,
        profileName: null,
        profileRevision: null,
        bindingRevision: null,
        overrides: {},
        rule: null,
      };
    }
    const profile = await getAttendanceProfile(db, tenant.id, binding.attendance_id);
    if (!profile || profile.archived_at) {
      return {
        profileId: null,
        profileName: null,
        profileRevision: null,
        bindingRevision: binding.revision,
        overrides: {},
        rule: null,
      };
    }
    const rule = await loadProfileRule(db, tenant, profile.id);
    return {
      profileId: profile.id,
      profileName: profile.name,
      profileRevision: profile.revision,
      bindingRevision: binding.revision,
      overrides: parseBehaviorOverrides(profile.behavior_overrides_json),
      rule,
    };
  }
  const profile = await getAttendanceProfile(db, tenant.id, DEFAULT_ATTENDANCE_PROFILE_ID);
  if (!profile || profile.archived_at) {
    return {
      profileId: null,
      profileName: null,
      profileRevision: null,
      bindingRevision: null,
      overrides: {},
      rule: null,
    };
  }
  const rule = await loadProfileRule(db, tenant, profile.id);
  return {
    profileId: profile.id,
    profileName: profile.name,
    profileRevision: profile.revision,
    bindingRevision: null,
    overrides: parseBehaviorOverrides(profile.behavior_overrides_json),
    rule,
  };
}

const COMMERCIAL_CATALOG_FIELDS = new Set([
  'currency',
  'kind',
  'professional_ids',
  'duration',
  'modality',
  'payment_methods',
  'price',
  'price_cents',
  'price_type',
  'pricing',
  'checkout_url',
  'no_checkout_url',
  'payment_instructions',
  'fulfillment',
  'checked',
  'deposit_percent',
]);

function mapBoundImpacts(
  accounts: BoundAccountRow[],
  pausesEnabled: boolean,
): AffectedAccountImpact[] {
  return accounts
    .filter((acc) => acc.status === 'connected')
    .sort((a, b) => a.channel_account_id - b.channel_account_id)
    .map((acc) => {
      const enabled = acc.ai_enabled === 1;
      const willPause = pausesEnabled && enabled;
      const consequence: AffectedAccountImpact['consequence'] = pausesEnabled
        ? enabled
          ? 'pause'
          : 'stays_paused'
        : 'invalidate_review';
      return {
        channelAccountId: acc.channel_account_id,
        channel: acc.channel,
        label: accountDisplayLabel(acc),
        currentAiEnabled: enabled,
        willPause,
        consequence,
        connectionVersion: acc.connection_version,
        aiVersion: acc.ai_version,
        bindingRevision: acc.binding_revision,
      };
    });
}

type GuardedAction = Extract<
  AttendanceImpactInput,
  { action: 'binding_put' | 'selection_put' | 'profile_rule_put' }
>;

export async function guardedAttendanceImpact(
  db: D1Database,
  tenant: Tenant,
  input: GuardedAction,
) {
  const guard = await attendanceWriteGuard(
    db,
    tenant,
    input.attendanceId,
    input.action === 'binding_put' ? input.channelAccountId : null,
    input.action === 'profile_rule_put' ? input.ruleId : null,
    getVertical(tenant.vertical).attendance.selectionSql('t.id', '?2'),
  );
  const preview = await calculateImpact(db, tenant, input);
  if (!guard.snapshot) throw attendanceConflict();
  preview.impactId = await sha256Hex([preview.impactId, guard.snapshot]);
  return { preview, assertCurrent: guard.statement };
}

export async function computeAttendanceImpact(
  db: D1Database,
  tenant: Tenant,
  input: AttendanceImpactInput,
) {
  if (
    input.action === 'binding_put' ||
    input.action === 'selection_put' ||
    input.action === 'profile_rule_put'
  ) {
    return (await guardedAttendanceImpact(db, tenant, input)).preview;
  }
  return calculateImpact(db, tenant, input);
}

async function calculateImpact(
  db: D1Database,
  tenant: Tenant,
  input: AttendanceImpactInput,
): Promise<AttendanceImpactPreview> {
  const boundAccounts = await listBoundAccountsForTenant(db, tenant.id);

  if (input.action === 'profile_patch') {
    const profile = await getAttendanceProfile(db, tenant.id, input.attendanceId);
    if (!profile || profile.archived_at) {
      throw new AppError(404, 'PROFILE_NOT_FOUND', 'Atendimento não encontrado.');
    }
    if (profile.revision !== input.expectedRevision) {
      throw new AppError(409, 'PROFILE_CONFLICT', CONFLICT_MESSAGE);
    }
    const profileAccounts = boundAccounts.filter((acc) => acc.attendance_id === profile.id);
    if (input.archive === true) {
      if (profile.is_default === 1) {
        throw new AppError(
          400,
          'CANNOT_ARCHIVE_DEFAULT',
          'O atendimento principal não pode ser arquivado.',
        );
      }
      if (profileAccounts.length > 0) {
        throw new AppError(
          409,
          'PROFILE_IN_USE',
          'Desvincule as conexões antes de arquivar este atendimento.',
        );
      }
      const impactId = await sha256Hex([
        tenant.id,
        input.action,
        profile.id,
        profile.revision,
        'archive',
      ]);
      return { impactId, action: input.action, requiresPause: false, affectedAccounts: [] };
    }
    // Alterar apenas o nome interno não pausa nem invalida nenhuma conta.
    if (input.overrides === undefined) {
      const impactId = await sha256Hex([
        tenant.id,
        input.action,
        profile.id,
        profile.revision,
        'rename',
        input.name ?? null,
      ]);
      return { impactId, action: input.action, requiresPause: false, affectedAccounts: [] };
    }
    // Alterar preferências (tom, espera, instruções) invalida revisão/respostas em curso sem pausar contas ligadas.
    const affected = mapBoundImpacts(profileAccounts, false);
    const impactId = await sha256Hex([
      tenant.id,
      input.action,
      profile.id,
      profile.revision,
      input.name ?? profile.name,
      input.overrides,
      affected.map((a) => [a.channelAccountId, a.connectionVersion, a.aiVersion]),
    ]);
    return { impactId, action: input.action, requiresPause: false, affectedAccounts: affected };
  }

  if (input.action === 'binding_put') {
    const account = boundAccounts.find((acc) => acc.channel_account_id === input.channelAccountId);
    if (!account) {
      throw new AppError(404, 'CONNECTION_NOT_FOUND', 'Conexão não encontrada.');
    }
    const profile = await getAttendanceProfile(db, tenant.id, input.attendanceId);
    if (!profile || profile.archived_at) {
      throw new AppError(404, 'PROFILE_NOT_FOUND', 'Atendimento não encontrado.');
    }
    const actualBindingRevision = account.binding_revision;
    if (
      account.connection_version !== input.expectedConnectionVersion ||
      actualBindingRevision !== input.expectedBindingRevision
    ) {
      throw new AppError(409, 'BINDING_CONFLICT', CONFLICT_MESSAGE);
    }
    const realSwitch = account.attendance_id !== profile.id;
    const affected = realSwitch ? mapBoundImpacts([account], true) : [];
    const requiresPause = affected.some((a) => a.willPause);
    const impactId = await sha256Hex([
      tenant.id,
      input.action,
      account.channel_account_id,
      profile.id,
      profile.revision,
      tenant.catalog_snapshot,
      await loadProfileRule(db, tenant, profile.id),
      actualBindingRevision,
      account.connection_version,
      account.ai_version,
      account.ai_enabled,
    ]);
    return { impactId, action: input.action, requiresPause, affectedAccounts: affected };
  }

  if (input.action === 'selection_put' || input.action === 'profile_rule_put') {
    const profile = await getAttendanceProfile(db, tenant.id, input.attendanceId);
    if (!profile || profile.archived_at) {
      throw new AppError(404, 'PROFILE_NOT_FOUND', 'Atendimento não encontrado.');
    }
    if (input.action === 'profile_rule_put' && profile.revision !== input.expectedRevision) {
      throw new AppError(409, 'PROFILE_CONFLICT', CONFLICT_MESSAGE);
    }
    const profileAccounts = boundAccounts.filter((acc) => acc.attendance_id === profile.id);
    const affected = mapBoundImpacts(profileAccounts, true);
    const requiresPause = affected.some((a) => a.willPause);
    const impactId = await sha256Hex([
      tenant.id,
      input.action,
      profile.id,
      profile.revision,
      tenant.catalog_snapshot,
      input.expectedRevision,
      input.action === 'selection_put'
        ? input.selection
        : [input.ruleId, input.allowCatalogActions ?? false],
      affected.map((a) => [
        a.channelAccountId,
        a.connectionVersion,
        a.aiVersion,
        a.bindingRevision,
        a.willPause,
      ]),
    ]);
    return { impactId, action: input.action, requiresPause, affectedAccounts: affected };
  }

  if (input.action === 'catalog_item_patch') {
    const item = tenant.catalog.find((entry) => entry.id === input.itemId);
    if (!item) {
      throw new AppError(404, 'CATALOG_ITEM_NOT_FOUND', 'Item do catálogo não encontrado.');
    }
    const commercialChange = Object.keys(input.changes).some((key) =>
      COMMERCIAL_CATALOG_FIELDS.has(key),
    );
    const profiles = await listAttendanceProfiles(db, tenant.id, false);
    const affectedProfileIds = new Set<string>();
    for (const profile of profiles) {
      const rule = await loadProfileRule(db, tenant, profile.id);
      if (!rule) continue;
      const selected = catalogSelection(rule) ?? [];
      if (selected.includes(item.id) || rule.allow_catalog_actions === true) {
        affectedProfileIds.add(profile.id);
      }
    }
    const matchingAccounts = boundAccounts.filter(
      (acc) => acc.attendance_id !== null && affectedProfileIds.has(acc.attendance_id),
    );
    const affected = mapBoundImpacts(matchingAccounts, commercialChange);
    const requiresPause = affected.some((a) => a.willPause);
    const impactId = await sha256Hex([
      tenant.id,
      input.action,
      item.id,
      tenant.catalog_snapshot,
      commercialChange,
      input.changes,
      affected.map((a) => [
        a.channelAccountId,
        a.connectionVersion,
        a.aiVersion,
        a.bindingRevision,
        a.willPause,
      ]),
    ]);
    return { impactId, action: input.action, requiresPause, affectedAccounts: affected };
  }

  // pause_all
  const enabledConnected = boundAccounts
    .filter((acc) => acc.status === 'connected' && acc.ai_enabled === 1)
    .sort((a, b) => a.channel_account_id - b.channel_account_id);
  const sortedTargets = [...input.targets].sort((a, b) => a.channelAccountId - b.channelAccountId);
  if (sortedTargets.length !== enabledConnected.length) {
    throw new AppError(409, 'PAUSE_ALL_CONFLICT', CONFLICT_MESSAGE);
  }
  const matched: BoundAccountRow[] = [];
  for (let i = 0; i < sortedTargets.length; i++) {
    const target = sortedTargets[i]!;
    const acc = enabledConnected[i]!;
    if (
      acc.channel_account_id !== target.channelAccountId ||
      acc.connection_version !== target.expectedConnectionVersion ||
      acc.ai_version !== target.expectedAiVersion
    ) {
      throw new AppError(409, 'PAUSE_ALL_CONFLICT', CONFLICT_MESSAGE);
    }
    matched.push(acc);
  }
  const affected = mapBoundImpacts(matched, true);
  const impactId = await sha256Hex([
    tenant.id,
    'pause_all',
    sortedTargets.map((t) => [
      t.channelAccountId,
      t.expectedConnectionVersion,
      t.expectedAiVersion,
    ]),
  ]);
  return {
    impactId,
    action: 'pause_all',
    requiresPause: affected.length > 0,
    affectedAccounts: affected,
  };
}
