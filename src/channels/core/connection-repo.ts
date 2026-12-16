import type { SupportedChannel } from '../../shared/types';

/** Linha completa de `channel_accounts`: a conta de qualquer canal, com a chave criptografada. */
export interface ChannelAccountRow {
  id: number;
  tenant_id: string;
  channel: SupportedChannel;
  external_account_id: string;
  access_token_enc: string | null;
  business_portfolio_id: string | null;
  display_name: string | null;
  username: string | null;
  status: 'connected' | 'disconnected' | 'error';
  last_error: string | null;
  connected_at: string | null;
  updated_at: string | null;
  metadata_json: string | null;
  connection_version: number;
  ai_enabled: number;
  ai_version: number;
  waba_id: string | null;
  connection_mode: 'cloud' | 'coexistence' | null;
  registration_pin_enc: string | null;
  diagnosed_at: string | null;
  health_status: 'unknown' | 'connected' | 'disconnected' | 'error';
  health_error: string | null;
  health_updated_at: string | null;
  health_failures: number;
  alert_sent_at: string | null;
}

export interface ChannelConnectionSummaryRow {
  id: number;
  channel: SupportedChannel;
  external_account_id: string;
  display_name: string | null;
  username: string | null;
  status: 'connected' | 'disconnected' | 'error';
  last_error: string | null;
  connected_at: string | null;
  connection_version: number;
  ai_enabled: number;
  ai_version: number;
  waba_id: string | null;
  connection_mode: 'cloud' | 'coexistence' | null;
  diagnosed_at: string | null;
  health_status: 'unknown' | 'connected' | 'disconnected' | 'error';
  health_error: string | null;
  health_updated_at: string | null;
  metadata_json: string | null;
}

const fullAccountColumns = `a.id,a.tenant_id,a.channel,a.external_account_id,a.access_token_enc,a.business_portfolio_id,
  a.display_name,a.username,a.status,a.last_error,a.connected_at,a.updated_at,a.metadata_json,
  a.connection_version,a.ai_enabled,a.ai_version,a.waba_id,a.connection_mode,a.registration_pin_enc,
  a.diagnosed_at,a.health_status,a.health_error,a.health_updated_at,a.health_failures,a.alert_sent_at`;

const summaryColumns = `a.id,a.channel,a.external_account_id,a.display_name,a.username,a.status,a.last_error,
  a.connected_at,a.connection_version,a.ai_enabled,a.ai_version,a.waba_id,a.connection_mode,
  a.diagnosed_at,a.health_status,a.health_error,a.health_updated_at,a.metadata_json`;

/**
 * Busca a conta conectada correspondente a um evento externo de webhook.
 * Nunca usa LIMIT 1 para desempatar: se houver conflito ou falta, devolve lista diferente de 1.
 */
export async function findConnectedAccountsByExternalId(
  db: D1Database,
  channel: SupportedChannel,
  externalAccountId: string,
): Promise<ChannelAccountRow[]> {
  const { results } = await db
    .prepare(
      `SELECT ${fullAccountColumns}
       FROM channel_accounts a
       JOIN tenants t ON t.id = a.tenant_id
       WHERE a.channel = ?1 AND a.external_account_id = ?2 AND a.status = 'connected' AND t.active = 1`,
    )
    .bind(channel, externalAccountId)
    .all<ChannelAccountRow>();
  return results;
}

/** Carrega uma conexão exata por negócio, conta e canal (com versão esperada opcional). */
export async function findConnectionRow(
  db: D1Database,
  tenantId: string,
  channelAccountId: number,
  channel: SupportedChannel,
): Promise<ChannelAccountRow | null> {
  return db
    .prepare(
      `SELECT ${fullAccountColumns}
       FROM channel_accounts a
       JOIN tenants t ON t.id = a.tenant_id
       WHERE a.id = ?1 AND a.tenant_id = ?2 AND a.channel = ?3 AND t.active = 1`,
    )
    .bind(channelAccountId, tenantId, channel)
    .first<ChannelAccountRow>();
}

/** Carrega a conexão dona de uma conversa do negócio (JOIN exato por negócio, conta e canal). */
export async function findConversationConnectionRow(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  channel?: SupportedChannel,
): Promise<ChannelAccountRow | null> {
  return db
    .prepare(
      `SELECT ${fullAccountColumns}
       FROM conversations c
       JOIN channel_accounts a
         ON a.id = c.channel_account_id AND a.tenant_id = c.tenant_id AND a.channel = c.channel
       JOIN tenants t ON t.id = c.tenant_id
       WHERE c.id = ?1 AND c.tenant_id = ?2 AND t.active = 1
         AND (?3 IS NULL OR c.channel = ?3)`,
    )
    .bind(conversationId, tenantId, channel ?? null)
    .first<ChannelAccountRow>();
}

/** Lista resumos de conexões do negócio sem nenhum segredo (nem token nem PIN). */
export async function listConnectionSummaryRows(
  db: D1Database,
  tenantId: string,
  channel?: SupportedChannel,
): Promise<ChannelConnectionSummaryRow[]> {
  const { results } = await db
    .prepare(
      `SELECT ${summaryColumns}
       FROM channel_accounts a
       WHERE a.tenant_id = ?1 AND (?2 IS NULL OR a.channel = ?2)
       ORDER BY (a.status = 'connected') DESC, a.channel ASC, a.id ASC`,
    )
    .bind(tenantId, channel ?? null)
    .all<ChannelConnectionSummaryRow>();
  return results;
}
