import { commercialAccess } from '../account/access';
import type { SupportedChannel } from '../channels/core/channels';
import type { RuleImpact, ResolvedRule } from './contract';
import type { InstagramAccount } from '../channels/instagram/instagram-accounts-repo';
import type { Tenant } from '../shared/types';

export const attendanceChannels = ['whatsapp', 'instagram'] as const;

export function liveRuleImpact(
  tenant: Tenant,
  instagram: InstagramAccount | null,
  channel: SupportedChannel,
  rule: ResolvedRule | null,
): RuleImpact[] {
  const enabled =
    channel === 'whatsapp'
      ? tenant.whatsapp_ai_enabled === 1
      : instagram?.status === 'connected' && instagram.ai_enabled === 1;
  if (!enabled) return [];
  return [
    { channel, pauses: !commercialAccess(tenant, Date.now(), channel, instagram, rule).ready },
  ];
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export async function ruleConfirmation(values: unknown[]) {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonicalJson(values)),
  );
  return Array.from(new Uint8Array(hash), (part) => part.toString(16).padStart(2, '0')).join('');
}

// Compare the same inputs used for preview and recheck them inside the write.
export function attendanceSnapshot(tenant: Tenant, instagram: InstagramAccount | null) {
  const account = instagram?.status === 'connected' ? instagram : null;
  return [
    tenant.bot_config,
    tenant.modules_json ?? null,
    tenant.agenda_ready_at ?? null,
    tenant.schedule_mode ?? null,
    tenant.whatsapp_ai_version ?? 0,
    tenant.whatsapp_ai_enabled ?? 0,
    tenant.whatsapp_diagnosed_at ?? null,
    tenant.phone_number_id ?? null,
    tenant.wa_health_status ?? null,
    tenant.access_token_enc ?? null,
    account
      ? JSON.stringify([
          account.id,
          account.ai_version,
          account.ai_enabled,
          account.connection_version,
          account.access_token_enc,
        ])
      : null,
  ] as const;
}

export function sameAttendanceSnapshot(start: number) {
  const parameter = (offset: number) => '?' + (start + offset);
  return `t.bot_config IS ${parameter(0)} AND t.modules_json IS ${parameter(1)}
    AND t.agenda_ready_at IS ${parameter(2)} AND t.schedule_mode IS ${parameter(3)}
    AND t.whatsapp_ai_version IS ${parameter(4)} AND t.whatsapp_ai_enabled IS ${parameter(5)}
    AND t.whatsapp_diagnosed_at IS ${parameter(6)} AND t.phone_number_id IS ${parameter(7)}
    AND t.wa_health_status IS ${parameter(8)} AND t.access_token_enc IS ${parameter(9)}
    AND (SELECT json_array(a.id,a.ai_version,a.ai_enabled,a.connection_version,a.access_token_enc)
      FROM channel_accounts a WHERE a.tenant_id=t.id AND a.channel='instagram' AND a.status='connected'
      ORDER BY a.updated_at DESC,a.id DESC LIMIT 1) IS ${parameter(10)}`;
}
