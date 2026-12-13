import type { SupportedChannel, WhatsAppAccount } from '../../shared/types';
import type { InstagramAccount } from '../instagram/instagram-accounts-repo';

export interface RawChannelAccountRow {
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

function parseMetadata(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function rowToWhatsAppAccount(row: RawChannelAccountRow): WhatsAppAccount {
  const meta = parseMetadata(row.metadata_json);
  const displayPhone =
    typeof meta.display_phone === 'string'
      ? meta.display_phone
      : (row.username ?? row.display_name);
  const verifiedName =
    typeof meta.verified_name === 'string' ? meta.verified_name : row.display_name;
  return {
    account_id: row.id,
    tenant_id: row.tenant_id,
    phone_number_id: row.external_account_id,
    waba_id: row.waba_id,
    access_token_enc: row.access_token_enc,
    display_phone: displayPhone ?? null,
    verified_name: verifiedName ?? null,
    connected_at: row.connected_at,
    diagnosed_at: row.diagnosed_at,
    connection_mode: row.connection_mode,
    registration_pin_enc: row.registration_pin_enc,
    generation: row.connection_version,
    health_status: row.health_status,
    health_error: row.health_error,
    health_updated_at: row.health_updated_at,
    health_failures: row.health_failures,
    alert_sent_at: row.alert_sent_at,
    ai_enabled: row.ai_enabled,
    ai_version: row.ai_version,
  };
}

export function rowToInstagramAccount(row: RawChannelAccountRow): InstagramAccount {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    external_account_id: row.external_account_id,
    access_token_enc: row.access_token_enc,
    username: row.username,
    display_name: row.display_name,
    status: row.status,
    last_error: row.last_error,
    connected_at: row.connected_at,
    connection_version: row.connection_version,
    ai_enabled: row.ai_enabled,
    ai_version: row.ai_version,
    metadata_json: row.metadata_json,
  };
}

/**
 * Busca a conta conectada correspondente a um evento externo de webhook.
 * Nunca usa LIMIT 1 para desempatar: se houver conflito ou falta, devolve lista diferente de 1.
 */
export async function findConnectedAccountsByExternalId(
  db: D1Database,
  channel: SupportedChannel,
  externalAccountId: string,
): Promise<RawChannelAccountRow[]> {
  const { results } = await db
    .prepare(
      `SELECT ${fullAccountColumns}
       FROM channel_accounts a
       JOIN tenants t ON t.id = a.tenant_id
       WHERE a.channel = ?1 AND a.external_account_id = ?2 AND a.status = 'connected' AND t.active = 1`,
    )
    .bind(channel, externalAccountId)
    .all<RawChannelAccountRow>();
  return results;
}

/** Carrega uma conexão exata por negócio, conta e canal (com versão esperada opcional). */
export async function findConnectionRow(
  db: D1Database,
  tenantId: string,
  channelAccountId: number,
  channel: SupportedChannel,
): Promise<RawChannelAccountRow | null> {
  return db
    .prepare(
      `SELECT ${fullAccountColumns}
       FROM channel_accounts a
       JOIN tenants t ON t.id = a.tenant_id
       WHERE a.id = ?1 AND a.tenant_id = ?2 AND a.channel = ?3 AND t.active = 1`,
    )
    .bind(channelAccountId, tenantId, channel)
    .first<RawChannelAccountRow>();
}

/** Carrega a conexão dona de uma conversa do negócio (JOIN exato por negócio, conta e canal). */
export async function findConversationConnectionRow(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  channel?: SupportedChannel,
): Promise<RawChannelAccountRow | null> {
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
    .first<RawChannelAccountRow>();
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
