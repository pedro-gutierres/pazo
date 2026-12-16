import type { SupportedChannel } from '../../shared/types';
import { channelCapabilities } from './channel-registry';
import type { ConnectionSummary } from './connection-contract';
import {
  findConnectedAccountsByExternalId,
  findConnectionRow,
  findConversationConnectionRow,
  listConnectionSummaryRows,
  type ChannelAccountRow,
  type ChannelConnectionSummaryRow,
} from './connection-repo';

/**
 * Conexão de qualquer canal. `account` é a conta como está no banco; cada canal a lê no formato
 * dele (`whatsappAccountFrom`, `instagramAccountFrom`).
 */
export interface ResolvedChannelConnection {
  channel: SupportedChannel;
  tenantId: string;
  channelAccountId: number;
  connectionVersion: number;
  externalAccountId: string;
  status: ChannelAccountRow['status'];
  aiEnabled: boolean;
  aiVersion: number;
  account: ChannelAccountRow;
}

function toResolvedConnection(row: ChannelAccountRow): ResolvedChannelConnection {
  return {
    channel: row.channel,
    tenantId: row.tenant_id,
    channelAccountId: row.id,
    connectionVersion: row.connection_version,
    externalAccountId: row.external_account_id,
    status: row.status,
    aiEnabled: row.ai_enabled === 1,
    aiVersion: row.ai_version,
    account: row,
  };
}

/** Canal que só funciona com a chave da própria conta, e ela não está salva. */
const missingAccountToken = (row: ChannelAccountRow) =>
  channelCapabilities(row.channel).requiresAccountToken && !row.access_token_enc?.trim();

function summaryLabel(row: ChannelConnectionSummaryRow): {
  label: string;
  displayPhone: string | null;
  verifiedName: string | null;
} {
  let displayPhone: string | null = row.username ?? row.display_name ?? null;
  let verifiedName: string | null = row.display_name ?? null;
  if (row.metadata_json) {
    try {
      const meta = JSON.parse(row.metadata_json) as Record<string, unknown>;
      if (typeof meta.display_phone === 'string' && meta.display_phone.trim()) {
        displayPhone = meta.display_phone.trim();
      }
      if (typeof meta.verified_name === 'string' && meta.verified_name.trim()) {
        verifiedName = meta.verified_name.trim();
      }
    } catch {
      // ignora metadado inválido
    }
  }
  if (channelCapabilities(row.channel).labeledByUsername) {
    const label = row.username
      ? `@${row.username.replace(/^@+/, '')}`
      : (row.display_name ?? row.external_account_id);
    return { label, displayPhone: null, verifiedName };
  }
  const label = displayPhone || verifiedName || row.external_account_id;
  return { label, displayPhone, verifiedName };
}

/**
 * Resolve a conta conectada na entrada de webhook (canal, conta externa e WABA opcional).
 * Exige conta conectada única e negócio ativo; falta ou conflito nunca autoriza entrega.
 */
export async function resolveInboundConnection(
  db: D1Database,
  input: {
    channel: SupportedChannel;
    externalAccountId: string;
    wabaId?: string | null;
  },
): Promise<ResolvedChannelConnection | null> {
  const externalId = input.externalAccountId?.trim();
  if (!externalId) return null;
  const rows = await findConnectedAccountsByExternalId(db, input.channel, externalId);
  if (rows.length !== 1) return null;
  const row = rows[0]!;
  if (channelCapabilities(input.channel).requiresAccountToken) {
    return missingAccountToken(row) ? null : toResolvedConnection(row);
  }
  if (row.health_status === 'disconnected') return null;
  if (input.wabaId && row.waba_id && row.waba_id !== input.wabaId) return null;
  return toResolvedConnection(row);
}

/**
 * Carrega a identidade exata de uma conexão do negócio, conferindo versão esperada quando
 * informada e separando saúde de permissão de IA.
 */
export async function loadConnection(
  db: D1Database,
  input: {
    tenantId: string;
    channelAccountId: number;
    channel: SupportedChannel;
    expectedVersion?: number;
    requireConnected?: boolean;
  },
): Promise<ResolvedChannelConnection | null> {
  if (!Number.isSafeInteger(input.channelAccountId) || input.channelAccountId < 1) return null;
  const row = await findConnectionRow(db, input.tenantId, input.channelAccountId, input.channel);
  if (!row) return null;
  if (input.requireConnected !== false && row.status !== 'connected') return null;
  if (input.expectedVersion !== undefined && row.connection_version !== input.expectedVersion) {
    return null;
  }
  if (input.requireConnected !== false && missingAccountToken(row)) return null;
  return toResolvedConnection(row);
}

/**
 * Carrega a conexão dona de uma conversa do negócio.
 * A origem da conversa sempre prevalece; divergência com conta ou versão esperada falha fechado.
 */
export async function loadConversationConnection(
  db: D1Database,
  input: {
    tenantId: string;
    conversationId: string;
    channel?: SupportedChannel;
    expectedAccountId?: number;
    expectedVersion?: number;
    requireConnected?: boolean;
  },
): Promise<ResolvedChannelConnection | null> {
  if (!input.conversationId?.trim()) return null;
  const row = await findConversationConnectionRow(
    db,
    input.tenantId,
    input.conversationId,
    input.channel,
  );
  if (!row) return null;
  if (input.expectedAccountId !== undefined && row.id !== input.expectedAccountId) return null;
  if (input.expectedVersion !== undefined && row.connection_version !== input.expectedVersion) {
    return null;
  }
  if (input.requireConnected !== false && row.status !== 'connected') return null;
  if (input.requireConnected !== false && missingAccountToken(row)) return null;
  return toResolvedConnection(row);
}

/**
 * Lista resumos das conexões do negócio sem nenhum segredo.
 * Para operadores (canManage=false), omite detalhes administrativos.
 */
export async function listConnectionSummaries(
  db: D1Database,
  tenantId: string,
  options: { channel?: SupportedChannel; canManage?: boolean } = {},
): Promise<ConnectionSummary[]> {
  const rows = await listConnectionSummaryRows(db, tenantId, options.channel);
  const canManage = options.canManage === true;
  return rows.map((row) => {
    const { label, displayPhone, verifiedName } = summaryLabel(row);
    const base: ConnectionSummary = {
      id: row.id,
      channel: row.channel,
      externalAccountId: row.external_account_id,
      label,
      displayPhone,
      verifiedName,
      username: row.username,
      status: row.status,
      healthStatus: row.health_status,
      connectionVersion: row.connection_version,
      aiEnabled: row.ai_enabled === 1,
      aiVersion: row.ai_version,
      connectedAt: row.connected_at,
    };
    if (!canManage) return base;
    return {
      ...base,
      healthError: row.health_error,
      lastError: row.last_error,
      diagnosedAt: row.diagnosed_at,
      connectionMode: row.connection_mode,
      wabaId: row.waba_id,
    };
  });
}
