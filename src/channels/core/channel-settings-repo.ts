import { pauseChannelAiAfterStatement } from '../../attendance';
import { upsertConsultiveChannelRuleStatement, type ChannelConfigGuard } from '../../rules';
import { AppError } from '../../shared/errors';
import type { ChannelAttendanceConfig, SupportedChannel } from '../../shared/types';
import { validateChannelPatch } from './config';

interface ChannelSettingsRow {
  channel: SupportedChannel;
  rule_id: string | null;
  allow_catalog_actions: number;
  typing_indicator_phone_id: string | null;
}

export class ConfigChangedError extends AppError {
  constructor() {
    super(409, undefined, 'A configuração ou a regra mudou. Revise a seleção antes de salvar.');
  }
}

/** Coluna JSON com as configurações de canais, para ler junto com o negócio e travas otimistas. */
export function channelSettingsJsonSql(tenantExpr: string) {
  const consultive = `EXISTS (SELECT 1 FROM tenants business WHERE business.id=${tenantExpr} AND business.vertical='consultive')`;
  return `(SELECT json_group_array(json_object(
    'channel',ch.channel,'rule_id',cr.rule_id,
    'allow_catalog_actions',coalesce(cr.allow_catalog_actions,0),
    'typing_indicator_phone_id',cs.typing_indicator_phone_id
  ) ORDER BY ch.channel)
    FROM (SELECT channel FROM channel_settings WHERE tenant_id=${tenantExpr}
          UNION SELECT channel FROM consultive_channel_rules WHERE tenant_id=${tenantExpr} AND ${consultive}) ch
    LEFT JOIN channel_settings cs ON cs.tenant_id=${tenantExpr} AND cs.channel=ch.channel
    LEFT JOIN consultive_channel_rules cr ON cr.tenant_id=${tenantExpr} AND cr.channel=ch.channel AND ${consultive})`;
}

export function parseChannelSettings(
  json: unknown,
): Partial<Record<SupportedChannel, ChannelAttendanceConfig>> {
  if (typeof json !== 'string' || !json) return {};
  const rows = JSON.parse(json) as ChannelSettingsRow[];
  if (!Array.isArray(rows)) return {};
  const out: Partial<Record<SupportedChannel, ChannelAttendanceConfig>> = {};
  for (const row of rows) {
    if (row.channel !== 'whatsapp' && row.channel !== 'instagram') continue;
    out[row.channel] = {
      ...(typeof row.rule_id === 'string' && row.rule_id ? { rule_id: row.rule_id } : {}),
      ...(row.allow_catalog_actions === 1 ? { allow_catalog_actions: true } : {}),
      ...(typeof row.typing_indicator_phone_id === 'string' && row.typing_indicator_phone_id
        ? { typing_indicator_phone_id: row.typing_indicator_phone_id }
        : {}),
    };
  }
  return out;
}

export async function getChannelSettings(
  db: D1Database,
  tenantId: string,
): Promise<Partial<Record<SupportedChannel, ChannelAttendanceConfig>>> {
  const json = await db
    .prepare(`SELECT ${channelSettingsJsonSql('?1')} AS channels_json`)
    .bind(tenantId)
    .first<string>('channels_json');
  return parseChannelSettings(json);
}

export async function patchChannelConfig(
  db: D1Database,
  tenantId: string,
  channel: SupportedChannel,
  patch: Record<string, unknown>,
  guard?: ChannelConfigGuard,
): Promise<ChannelAttendanceConfig> {
  validateChannelPatch(patch);
  const statements: D1PreparedStatement[] = [];
  if (patch.rule_id !== undefined || patch.allow_catalog_actions !== undefined || guard)
    statements.push(
      upsertConsultiveChannelRuleStatement(
        db,
        tenantId,
        channel,
        patch.rule_id as string | null | undefined,
        patch.allow_catalog_actions as boolean | undefined,
        guard,
      ),
    );

  if (patch.typing_indicator !== undefined) {
    statements.push(
      db
        .prepare(`INSERT INTO channel_settings(tenant_id,channel,typing_indicator_phone_id,updated_at)
          SELECT ?1,?2,
            (SELECT phone_number_id FROM whatsapp_accounts WHERE tenant_id=?1 AND ?3=1),
            strftime('%Y-%m-%dT%H:%M:%fZ','now')
          FROM tenants WHERE id=?1 ${statements.length ? 'AND changes()=1' : ''}
          ON CONFLICT(tenant_id,channel) DO UPDATE SET
            typing_indicator_phone_id=excluded.typing_indicator_phone_id,updated_at=excluded.updated_at`)
        .bind(tenantId, channel, Number(channel === 'whatsapp' && patch.typing_indicator === true)),
    );
  }

  if (guard && (guard.pauseWhatsApp || guard.pauseInstagramId !== null))
    statements.push(
      pauseChannelAiAfterStatement(db, tenantId, {
        whatsapp: guard.pauseWhatsApp,
        instagram: guard.pauseInstagramId,
      }),
    );
  if (statements.length) {
    const [result] = await db.batch(statements);
    if (!result?.meta.changes) throw new ConfigChangedError();
  }
  return (await getChannelSettings(db, tenantId))[channel] ?? {};
}
