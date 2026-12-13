import { AppError } from '../../shared/errors';
import type { ChannelAccountSettings, SupportedChannel } from '../../shared/types';

interface ChannelSettingsRow {
  channel_account_id: number;
  typing_indicator: number;
  revision: number;
}

export class ConfigChangedError extends AppError {
  constructor() {
    super(409, 'CHANNEL_CONFIG_CONFLICT', 'Isso mudou em outra tela. Confira antes de continuar.');
  }
}

/** Coluna JSON com as configurações de transporte por conta, para ler junto com o negócio e travas otimistas. */
export function channelSettingsJsonSql(tenantExpr: string) {
  return `(SELECT json_group_array(json_object(
    'channel_account_id',cs.channel_account_id,
    'typing_indicator',cs.typing_indicator,
    'revision',cs.revision
  ) ORDER BY cs.channel_account_id)
    FROM channel_settings cs WHERE cs.tenant_id=${tenantExpr})`;
}

export function parseChannelSettings(json: unknown): Record<number, ChannelAccountSettings> {
  if (typeof json !== 'string' || !json) return {};
  const rows = JSON.parse(json) as ChannelSettingsRow[];
  if (!Array.isArray(rows)) return {};
  const out: Record<number, ChannelAccountSettings> = {};
  for (const row of rows) {
    if (!Number.isSafeInteger(row.channel_account_id) || row.channel_account_id < 1) continue;
    out[row.channel_account_id] = {
      channelAccountId: row.channel_account_id,
      typing_indicator: row.typing_indicator === 1,
      revision: Number.isSafeInteger(row.revision) && row.revision > 0 ? row.revision : 1,
    };
  }
  return out;
}

export async function getAccountChannelSettings(
  db: D1Database,
  tenantId: string,
  channel: SupportedChannel,
  channelAccountId: number,
): Promise<ChannelAccountSettings | null> {
  const row = await db
    .prepare(
      `SELECT a.id AS channel_account_id, cs.typing_indicator, cs.revision
       FROM channel_accounts a
       LEFT JOIN channel_settings cs
         ON cs.tenant_id = a.tenant_id AND cs.channel_account_id = a.id
       WHERE a.tenant_id = ?1 AND a.id = ?2 AND a.channel = ?3`,
    )
    .bind(tenantId, channelAccountId, channel)
    .first<{
      channel_account_id: number;
      typing_indicator: number | null;
      revision: number | null;
    }>();
  if (!row) return null;
  return {
    channelAccountId: row.channel_account_id,
    typing_indicator: row.typing_indicator === 1,
    revision: row.revision ?? null,
  };
}

export async function patchAccountChannelSettings(
  db: D1Database,
  input: {
    tenantId: string;
    channel: SupportedChannel;
    channelAccountId: number;
    typingIndicator: boolean;
    expectedRevision: number | null;
  },
): Promise<ChannelAccountSettings> {
  if (input.channel !== 'whatsapp') {
    throw new AppError(400, undefined, 'O indicador de digitação está disponível no WhatsApp.');
  }
  const existing = await getAccountChannelSettings(
    db,
    input.tenantId,
    input.channel,
    input.channelAccountId,
  );
  if (!existing) {
    throw new AppError(404, 'CONNECTION_NOT_FOUND', 'Conexão não encontrada.');
  }
  if (existing.revision !== input.expectedRevision) {
    throw new ConfigChangedError();
  }
  const result = await db
    .prepare(
      `INSERT INTO channel_settings(tenant_id,channel_account_id,typing_indicator,revision,updated_at)
       SELECT ?1,?2,?3,1,strftime('%Y-%m-%dT%H:%M:%fZ','now')
       FROM channel_accounts a
       JOIN tenants t ON t.id=a.tenant_id AND t.active=1
       WHERE a.tenant_id=?1 AND a.id=?2 AND a.channel='whatsapp'
         AND (
           (?4 IS NULL AND NOT EXISTS (
             SELECT 1 FROM channel_settings cs WHERE cs.tenant_id=?1 AND cs.channel_account_id=?2
           ))
           OR
           (?4 IS NOT NULL AND EXISTS (
             SELECT 1 FROM channel_settings cs
             WHERE cs.tenant_id=?1 AND cs.channel_account_id=?2 AND cs.revision=?4
           ))
         )
       ON CONFLICT(tenant_id,channel_account_id) DO UPDATE SET
         typing_indicator=excluded.typing_indicator,
         revision=channel_settings.revision+1,
         updated_at=excluded.updated_at`,
    )
    .bind(
      input.tenantId,
      input.channelAccountId,
      Number(input.typingIndicator),
      input.expectedRevision,
    )
    .run();
  if (!result.meta.changes) throw new ConfigChangedError();
  const updated = await getAccountChannelSettings(
    db,
    input.tenantId,
    input.channel,
    input.channelAccountId,
  );
  if (!updated) throw new AppError(404, 'CONNECTION_NOT_FOUND', 'Conexão não encontrada.');
  return updated;
}
