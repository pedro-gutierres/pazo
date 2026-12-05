import { pauseChannelAiAfterStatement } from '../../attendance';
import {
  allRuleClosersActiveSql,
  sameAttendanceSnapshot,
  type attendanceSnapshot,
} from '../../rules';
import { AppError } from '../../shared/errors';
import type { ChannelAttendanceConfig, SupportedChannel } from '../../shared/types';
import { validateChannelPatch } from './config';

// Configurações de atendimento por canal em `channel_settings` (dono: channels): regra vinculada,
// permissão de vender/agendar fora da regra e indicador de digitação do WhatsApp.

interface ChannelSettingsRow {
  channel: SupportedChannel;
  rule_id: string | null;
  allow_catalog_actions: number;
  typing_indicator_phone_id: string | null;
}

export interface ChannelConfigGuard {
  snapshot: ReturnType<typeof attendanceSnapshot>;
  ruleId: string | null;
  ruleVersion: string | null;
  closersActive: boolean;
  pauseWhatsApp: boolean;
  pauseInstagramId: number | null;
}

export class ConfigChangedError extends AppError {
  constructor() {
    super(409, undefined, 'A configuração ou a regra mudou. Revise a seleção antes de salvar.');
  }
}

/** Coluna JSON com as configurações de canais, para ler junto com o negócio e travas otimistas. */
export function channelSettingsJsonSql(tenantExpr: string) {
  return `(SELECT json_group_array(json_object(
    'channel',cs.channel,'rule_id',cs.rule_id,
    'allow_catalog_actions',cs.allow_catalog_actions,
    'typing_indicator_phone_id',cs.typing_indicator_phone_id
  ) ORDER BY cs.channel) FROM channel_settings cs WHERE cs.tenant_id=${tenantExpr})`;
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

export function channelRuleIdSql(channelExpr: string, tenantIdExpr = 't.id') {
  return `(SELECT cs.rule_id FROM channel_settings cs
    WHERE cs.tenant_id=${tenantIdExpr} AND cs.channel=${channelExpr})`;
}

export function channelAllowCatalogSql(channelExpr: string, tenantIdExpr = 't.id') {
  return `EXISTS (SELECT 1 FROM channel_settings cs
    WHERE cs.tenant_id=${tenantIdExpr} AND cs.channel=${channelExpr} AND cs.allow_catalog_actions=1)`;
}

/**
 * Peça de gravação do canal: limpa o vínculo com uma regra já excluída no mesmo lote.
 * Só age quando a regra realmente deixou de existir, preservando a atomicidade do `db.batch`.
 */
export function unlinkChannelRuleStatement(
  db: D1Database,
  tenantId: string,
  ruleId: string,
): D1PreparedStatement {
  return db
    .prepare(`UPDATE channel_settings SET rule_id=NULL,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE tenant_id=?1 AND rule_id=?2
        AND NOT EXISTS (SELECT 1 FROM rules WHERE tenant_id=?1 AND id=?2)`)
    .bind(tenantId, ruleId);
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
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await db
      .prepare(`SELECT t.id,
        (SELECT phone_number_id FROM whatsapp_accounts w WHERE w.tenant_id=t.id) AS phone_number_id,
        cs.channel AS has_row,cs.rule_id,cs.allow_catalog_actions,cs.typing_indicator_phone_id
        FROM tenants t
        LEFT JOIN channel_settings cs ON cs.tenant_id=t.id AND cs.channel=?2
        WHERE t.id=?1`)
      .bind(tenantId, channel)
      .first<{
        id: string;
        phone_number_id: string | null;
        has_row: string | null;
        rule_id: string | null;
        allow_catalog_actions: number | null;
        typing_indicator_phone_id: string | null;
      }>();
    if (!row) throw new Error('Negócio não encontrado.');

    const ruleId =
      patch.rule_id === undefined
        ? (row.rule_id ?? null)
        : ((patch.rule_id as string | null) ?? null);
    const allow =
      patch.allow_catalog_actions === undefined
        ? row.allow_catalog_actions === 1
        : patch.allow_catalog_actions === true;
    const typingPhone =
      channel === 'whatsapp'
        ? patch.typing_indicator === true
          ? row.phone_number_id
          : patch.typing_indicator === false
            ? null
            : (row.typing_indicator_phone_id ?? null)
        : null;

    const next: ChannelAttendanceConfig = {
      ...(ruleId ? { rule_id: ruleId } : {}),
      ...(allow ? { allow_catalog_actions: true } : {}),
      ...(typingPhone ? { typing_indicator_phone_id: typingPhone } : {}),
    };

    if (guard) {
      const statements = [
        db
          .prepare(`INSERT INTO channel_settings(
              tenant_id,channel,rule_id,allow_catalog_actions,typing_indicator_phone_id,updated_at
            )
            SELECT ?1,?2,?3,?4,?5,strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE EXISTS (
              SELECT 1 FROM tenants t WHERE t.id=?1
                AND (?6 IS NULL OR EXISTS (
                  SELECT 1 FROM rules r WHERE r.tenant_id=?1 AND r.id=?6 AND r.updated_at=?7
                    AND (?8=0 OR ${allRuleClosersActiveSql('r.steps_json', '?1')})))
                AND ${sameAttendanceSnapshot(9)}
            )
            ON CONFLICT(tenant_id,channel) DO UPDATE SET
              rule_id=excluded.rule_id,
              allow_catalog_actions=excluded.allow_catalog_actions,
              typing_indicator_phone_id=excluded.typing_indicator_phone_id,
              updated_at=excluded.updated_at`)
          .bind(
            tenantId,
            channel,
            ruleId,
            allow ? 1 : 0,
            typingPhone,
            guard.ruleId,
            guard.ruleVersion,
            +guard.closersActive,
            ...guard.snapshot,
          ),
      ];
      if (guard.pauseWhatsApp || guard.pauseInstagramId !== null)
        statements.push(
          pauseChannelAiAfterStatement(db, tenantId, {
            whatsapp: guard.pauseWhatsApp,
            instagram: guard.pauseInstagramId,
          }),
        );
      const [result] = await db.batch(statements);
      if (!result?.meta.changes) throw new ConfigChangedError();
      return next;
    }

    const samePrevious = row.has_row
      ? `EXISTS (SELECT 1 FROM channel_settings prev
          WHERE prev.tenant_id=?1 AND prev.channel=?2
            AND prev.rule_id IS ?6 AND prev.allow_catalog_actions IS ?7
            AND prev.typing_indicator_phone_id IS ?8)`
      : `NOT EXISTS (SELECT 1 FROM channel_settings prev
          WHERE prev.tenant_id=?1 AND prev.channel=?2)`;
    const prevBinds = row.has_row
      ? [row.rule_id ?? null, row.allow_catalog_actions ?? 0, row.typing_indicator_phone_id ?? null]
      : [];
    const result = await db
      .prepare(`INSERT INTO channel_settings(
          tenant_id,channel,rule_id,allow_catalog_actions,typing_indicator_phone_id,updated_at
        )
        SELECT ?1,?2,?3,?4,?5,strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE EXISTS (SELECT 1 FROM tenants WHERE id=?1) AND ${samePrevious}
        ON CONFLICT(tenant_id,channel) DO UPDATE SET
          rule_id=excluded.rule_id,
          allow_catalog_actions=excluded.allow_catalog_actions,
          typing_indicator_phone_id=excluded.typing_indicator_phone_id,
          updated_at=excluded.updated_at`)
      .bind(tenantId, channel, ruleId, allow ? 1 : 0, typingPhone, ...prevBinds)
      .run();
    if ((result.meta?.changes ?? 0) === 1) return next;
  }
  throw new Error('Configuração alterada por outra sessão. Tente novamente.');
}
