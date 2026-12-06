import { activePeopleCountSql, businessAddonsJsonSql } from '../account';
import { attendanceSettingsJsonSql } from '../attendance';
import { catalogItemsJsonSql } from '../catalog';
import { channelSettingsJsonSql, type InstagramAccount, type SupportedChannel } from '../channels';
import type { ResolvedRule, RuleImpact } from '../rules';
import type { Tenant } from '../shared/types';
import { attendanceSelectionJsonSql } from './attendance-selection-repo';
import { commercialAccess } from './workspace-readiness';

export function liveRuleImpact(
  tenant: Tenant,
  instagram: InstagramAccount | null,
  channel: SupportedChannel,
  rule: ResolvedRule | null,
): RuleImpact[] {
  const enabled =
    channel === 'whatsapp'
      ? tenant.whatsapp?.ai_enabled === 1
      : instagram?.status === 'connected' && instagram.ai_enabled === 1;
  if (!enabled) return [];
  return [
    { channel, pauses: !commercialAccess(tenant, Date.now(), channel, instagram, rule).ready },
  ];
}

// Compare the same inputs used for preview and recheck them inside the write.
export function attendanceSnapshot(tenant: Tenant, instagram: InstagramAccount | null) {
  const account = instagram?.status === 'connected' ? instagram : null;
  const whatsapp = tenant.whatsapp;
  return [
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
    whatsapp
      ? JSON.stringify([
          whatsapp.account_id,
          whatsapp.ai_version,
          whatsapp.ai_enabled,
          whatsapp.generation,
          whatsapp.access_token_enc,
          whatsapp.diagnosed_at,
          whatsapp.health_status,
        ])
      : null,
    account
      ? JSON.stringify([
          account.id,
          account.ai_version,
          account.ai_enabled,
          account.connection_version,
          account.access_token_enc,
        ])
      : null,
    tenant.attendance_settings_snapshot ?? null,
    tenant.attendance_selection_snapshot ?? null,
    tenant.active_people_count,
  ] as const;
}

export type AttendanceSnapshot = ReturnType<typeof attendanceSnapshot>;

export function sameAttendanceSnapshot(start: number) {
  const parameter = (offset: number) => '?' + (start + offset);
  return `t.business_profile IS ${parameter(0)}
    AND ${catalogItemsJsonSql('t.id')} IS ${parameter(1)}
    AND ${channelSettingsJsonSql('t.id')} IS ${parameter(2)}
    AND json_array(t.vertical,t.niche_template,${businessAddonsJsonSql('t.id')}) IS ${parameter(3)}
    AND (SELECT ac.agenda_ready_at FROM agenda_config ac WHERE ac.tenant_id=t.id) IS ${parameter(4)}
    AND (SELECT ac.schedule_mode FROM agenda_config ac WHERE ac.tenant_id=t.id) IS ${parameter(5)}
    AND (SELECT json_array(w.account_id,w.ai_version,w.ai_enabled,w.generation,w.access_token_enc,
      w.diagnosed_at,w.health_status) FROM whatsapp_accounts w WHERE w.tenant_id=t.id) IS ${parameter(6)}
    AND (SELECT json_array(a.id,a.ai_version,a.ai_enabled,a.connection_version,a.access_token_enc)
      FROM channel_accounts a WHERE a.tenant_id=t.id AND a.channel='instagram' AND a.status='connected') IS ${parameter(7)}
    AND ${attendanceSettingsJsonSql('t.id')} IS ${parameter(8)}
    AND (${attendanceSelectionJsonSql('t.id', 't.vertical')}) IS ${parameter(9)}
    AND ${activePeopleCountSql('t.id')} IS ${parameter(10)}`;
}
