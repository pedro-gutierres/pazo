import { activePeopleCountSql, businessKindJsonSql, businessKindSnapshot } from '../../account';
import {
  attendanceSettingsJsonSql,
  listBoundAccountsForTenant,
  type BoundAccountRow,
} from '../../attendance';
import { catalogItemsJsonSql } from '../../catalog';
import { channelSettingsJsonSql, loadConnection } from '../../channels';
import {
  consultiveProfileRulesJsonSql,
  type ConsultiveProfileRuleRow,
  type ResolvedRule,
  type RuleChannel,
  type RuleImpact,
} from '../../rules';
import type { SupportedChannel, Tenant } from '../../shared/types';
import {
  accountsAndBindingsJsonSql,
  attendanceSelectionJsonSql,
  readAttendanceRuleAccountsSnapshot,
} from './attendance-selection-repo';
import { commercialAccess } from '../workspace/workspace-readiness';

export interface AccountRuleImpact extends RuleImpact {
  channelAccountId: number;
}

export function ruleChannelUses(
  ruleId: string,
  profileRules: readonly ConsultiveProfileRuleRow[],
  boundAccounts: readonly BoundAccountRow[],
  pausedIds?: ReadonlySet<number>,
): RuleChannel[] {
  const entries = profileRules.filter((entry) => entry.rule_id === ruleId);
  if (!entries.length) return [];
  const byProfile = new Map(entries.map((entry) => [entry.attendance_id, entry]));
  const out: RuleChannel[] = [];
  for (const acc of boundAccounts) {
    if (acc.status !== 'connected' || !acc.attendance_id) continue;
    const entry = byProfile.get(acc.attendance_id);
    if (!entry) continue;
    out.push({
      channel: acc.channel,
      enabled: acc.ai_enabled === 1 && !pausedIds?.has(acc.channel_account_id),
      allow_catalog_actions: entry.allow_catalog_actions,
    });
  }
  return out;
}

export async function liveRuleAccountImpact(
  db: D1Database,
  tenant: Tenant,
  affectedProfileIds: ReadonlySet<string>,
  rule: ResolvedRule | null,
): Promise<AccountRuleImpact[]> {
  const bound = await listBoundAccountsForTenant(db, tenant.id);
  const impacts: AccountRuleImpact[] = [];
  const now = Date.now();
  for (const acc of bound) {
    if (
      acc.status !== 'connected' ||
      acc.ai_enabled !== 1 ||
      !acc.attendance_id ||
      !affectedProfileIds.has(acc.attendance_id)
    ) {
      continue;
    }
    const conn = await loadConnection(db, {
      tenantId: tenant.id,
      channelAccountId: acc.channel_account_id,
      channel: acc.channel,
    });
    if (!conn) continue;
    const ready = commercialAccess(
      tenant,
      now,
      acc.channel as SupportedChannel,
      conn.instagram,
      rule,
      conn.whatsapp,
    ).ready;
    impacts.push({
      channel: acc.channel,
      channelAccountId: acc.channel_account_id,
      pauses: !ready,
    });
  }
  return impacts;
}

// Compare the same inputs used for preview and recheck them inside the write.
export async function attendanceSnapshot(db: D1Database, tenant: Tenant) {
  const row = await readAttendanceRuleAccountsSnapshot(
    db,
    tenant.id,
    consultiveProfileRulesJsonSql('?1'),
  );
  return [
    tenant.business_profile,
    tenant.catalog_snapshot,
    tenant.channels_snapshot,
    businessKindSnapshot(tenant),
    tenant.agenda_ready_at ?? null,
    tenant.schedule_mode ?? null,
    row?.profile_rules_json ?? '[]',
    row?.accounts_json ?? '[]',
    tenant.attendance_settings_snapshot ?? null,
    tenant.attendance_selection_snapshot ?? null,
    tenant.active_people_count,
  ] as const;
}

export type AttendanceSnapshot = Awaited<ReturnType<typeof attendanceSnapshot>>;

export function sameAttendanceSnapshot(start: number) {
  const parameter = (offset: number) => '?' + (start + offset);
  return `t.business_profile IS ${parameter(0)}
    AND ${catalogItemsJsonSql('t.id')} IS ${parameter(1)}
    AND ${channelSettingsJsonSql('t.id')} IS ${parameter(2)}
    AND ${businessKindJsonSql('t')} IS ${parameter(3)}
    AND (SELECT ac.agenda_ready_at FROM agenda_config ac WHERE ac.tenant_id=t.id) IS ${parameter(4)}
    AND (SELECT ac.schedule_mode FROM agenda_config ac WHERE ac.tenant_id=t.id) IS ${parameter(5)}
    AND ${consultiveProfileRulesJsonSql('t.id')} IS ${parameter(6)}
    AND ${accountsAndBindingsJsonSql('t.id')} IS ${parameter(7)}
    AND ${attendanceSettingsJsonSql('t.id')} IS ${parameter(8)}
    AND (${attendanceSelectionJsonSql('t.id', 't.vertical')}) IS ${parameter(9)}
    AND ${activePeopleCountSql('t.id')} IS ${parameter(10)}`;
}
