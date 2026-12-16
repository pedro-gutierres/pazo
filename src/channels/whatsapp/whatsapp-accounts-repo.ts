import { AppError } from '../../shared/errors';
import type { WhatsAppAccount } from '../../shared/types';
import type { ResolvedChannelConnection } from '../core/connection';

// Conexões do WhatsApp em `channel_accounts` (dono: channels).
// Leitura individual por `channel_account_id` ou `(tenant_id, external_account_id)`.
// Números antigos ficam como 'disconnected' para preservar histórico.

const accountFields = [
  'account_id',
  'tenant_id',
  'phone_number_id',
  'waba_id',
  'access_token_enc',
  'display_phone',
  'verified_name',
  'connected_at',
  'diagnosed_at',
  'connection_mode',
  'registration_pin_enc',
  'generation',
  'health_status',
  'health_error',
  'health_updated_at',
  'health_failures',
  'alert_sent_at',
  'ai_enabled',
  'ai_version',
] as const;

const channelAccountRowSelect = `SELECT id AS account_id, tenant_id, external_account_id AS phone_number_id,
  waba_id, access_token_enc, username AS display_phone, display_name AS verified_name,
  connected_at, diagnosed_at, connection_mode, registration_pin_enc,
  connection_version AS generation, health_status, health_error, health_updated_at,
  health_failures, alert_sent_at, ai_enabled, ai_version, status
  FROM channel_accounts`;

export type WhatsAppAccountRow = WhatsAppAccount & {
  status: 'connected' | 'disconnected' | 'error';
};

/** Coluna JSON com a conexão conectada única (usada enquanto houver uma conexão WhatsApp). */
export function whatsappAccountJsonSql(tenantExpr: string) {
  const fields = accountFields.map((field) => `'${field}',w.${field}`).join(',');
  return `(SELECT json_object(${fields}) FROM whatsapp_accounts w WHERE w.tenant_id=${tenantExpr} ORDER BY w.account_id ASC LIMIT 1)`;
}

export function parseWhatsAppAccount(json: unknown): WhatsAppAccount | null {
  if (typeof json !== 'string' || !json) return null;
  return JSON.parse(json) as WhatsAppAccount;
}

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

/** Conta do WhatsApp de uma conexão; `null` se ela é de outro canal. */
export function whatsappAccountFrom(connection: ResolvedChannelConnection): WhatsAppAccount | null {
  if (connection.channel !== 'whatsapp') return null;
  const row = connection.account;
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

export function loadWhatsAppAccountById(
  db: D1Database,
  tenantId: string,
  channelAccountId: number,
) {
  return db
    .prepare(`${channelAccountRowSelect} WHERE tenant_id=?1 AND id=?2 AND channel='whatsapp'`)
    .bind(tenantId, channelAccountId)
    .first<WhatsAppAccountRow>();
}

export function loadWhatsAppAccountByPhoneForTenant(
  db: D1Database,
  tenantId: string,
  phoneNumberId: string,
) {
  return db
    .prepare(
      `${channelAccountRowSelect} WHERE tenant_id=?1 AND channel='whatsapp' AND external_account_id=?2`,
    )
    .bind(tenantId, phoneNumberId)
    .first<WhatsAppAccountRow>();
}

export async function listConnectedWhatsAppAccounts(
  db: D1Database,
  tenantId: string,
): Promise<WhatsAppAccount[]> {
  const { results } = await db
    .prepare(
      `SELECT ${accountFields.join(',')} FROM whatsapp_accounts WHERE tenant_id=?1 ORDER BY account_id ASC`,
    )
    .bind(tenantId)
    .all<WhatsAppAccount>();
  return results;
}

/** Desconecta uma conta WhatsApp específica: nova versão, sem token e sem PIN. */
export function disconnectWhatsAppAccountStatement(
  db: D1Database,
  tenantId: string,
  channelAccountId?: number,
  expectedConnectionVersion?: number,
) {
  if (channelAccountId !== undefined) {
    return db
      .prepare(`UPDATE channel_accounts SET status='disconnected',access_token_enc=NULL,
        registration_pin_enc=NULL,diagnosed_at=NULL,connection_version=connection_version+1,
        health_status='disconnected',health_error='manual_disconnect',health_failures=0,
        health_updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),updated_at=datetime('now')
      WHERE tenant_id=?1 AND id=?2 AND channel='whatsapp' AND status<>'disconnected'
        AND (?3 IS NULL OR connection_version=?3)`)
      .bind(tenantId, channelAccountId, expectedConnectionVersion ?? null);
  }
  return db
    .prepare(`UPDATE channel_accounts SET status='disconnected',access_token_enc=NULL,
      registration_pin_enc=NULL,diagnosed_at=NULL,connection_version=connection_version+1,
      health_status='disconnected',health_error='manual_disconnect',health_failures=0,
      health_updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),updated_at=datetime('now')
    WHERE tenant_id=?1 AND channel='whatsapp' AND status='connected'`)
    .bind(tenantId);
}

/** Desconexão pedida no painel: aposenta somente a conta alvo, descarta tentativas dela e cancela a sincronização dela. */
export async function disconnectWhatsApp(
  db: D1Database,
  tenantId: string,
  options?: { channelAccountId?: number; expectedConnectionVersion?: number },
): Promise<boolean> {
  let targetId = options?.channelAccountId;
  if (targetId === undefined) {
    const connected = await listConnectedWhatsAppAccounts(db, tenantId);
    if (connected.length > 1) {
      throw new AppError(
        400,
        'CONNECTION_ID_REQUIRED',
        'Informe qual conexão do WhatsApp deseja desconectar.',
      );
    }
    targetId = connected[0]?.account_id;
    if (targetId === undefined) {
      await db
        .prepare('DELETE FROM whatsapp_signup_attempts WHERE tenant_id=?1')
        .bind(tenantId)
        .run();
      return false;
    }
  } else {
    const existing = await loadWhatsAppAccountById(db, tenantId, targetId);
    if (!existing) {
      throw new AppError(404, 'CONNECTION_NOT_FOUND', 'Conexão do WhatsApp não encontrada.');
    }
    if (
      options?.expectedConnectionVersion !== undefined &&
      existing.generation !== options.expectedConnectionVersion
    ) {
      throw new AppError(
        409,
        'CONNECTION_CONFLICT',
        'Isso mudou em outra tela. Confira antes de continuar.',
      );
    }
  }
  const [result] = await db.batch([
    disconnectWhatsAppAccountStatement(db, tenantId, targetId, options?.expectedConnectionVersion),
    db
      .prepare(
        `DELETE FROM whatsapp_signup_attempts
         WHERE tenant_id=?1 AND (target_account_id IS NULL OR target_account_id=?2)`,
      )
      .bind(tenantId, targetId),
    db
      .prepare(
        `UPDATE whatsapp_sync SET status='canceled',updated_at=?3
         WHERE tenant_id=?1 AND channel_account_id=?2 AND status IN ('pending','requesting','syncing')`,
      )
      .bind(tenantId, targetId, Date.now()),
  ]);
  return (result?.meta?.changes ?? 0) > 0;
}
