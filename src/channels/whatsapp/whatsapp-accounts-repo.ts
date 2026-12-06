import type { WhatsAppAccount } from '../../shared/types';

// Conexão do WhatsApp em `channel_accounts` (dono: channels). A linha com status 'connected' é a
// conexão atual do negócio; números antigos ficam como 'disconnected' para manter o histórico.
// Leitura pela view `whatsapp_accounts`; gravação só por este arquivo e pelos repos do WhatsApp.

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

/** Geração atual do WhatsApp do negócio: maior `connection_version` entre as contas dele. */
export function whatsappGenerationSql(tenantExpr: string) {
  return `(SELECT coalesce(max(connection_version),0) FROM channel_accounts
    WHERE tenant_id=${tenantExpr} AND channel='whatsapp')`;
}

/** Coluna JSON com a conexão atual, para ler junto com o negócio numa consulta só. */
export function whatsappAccountJsonSql(tenantExpr: string) {
  const fields = accountFields.map((field) => `'${field}',w.${field}`).join(',');
  return `(SELECT json_object(${fields}) FROM whatsapp_accounts w WHERE w.tenant_id=${tenantExpr})`;
}

export function parseWhatsAppAccount(json: unknown): WhatsAppAccount | null {
  if (typeof json !== 'string' || !json) return null;
  return JSON.parse(json) as WhatsAppAccount;
}

export function loadWhatsAppAccount(db: D1Database, tenantId: string) {
  return db
    .prepare(`SELECT ${accountFields.join(',')} FROM whatsapp_accounts WHERE tenant_id=?1`)
    .bind(tenantId)
    .first<WhatsAppAccount>();
}

export async function getActiveTenantWhatsApp(db: D1Database, tenantId: string) {
  const row = await db
    .prepare(
      `SELECT t.active, ${whatsappAccountJsonSql('t.id')} AS whatsapp FROM tenants t WHERE t.id=?1`,
    )
    .bind(tenantId)
    .first<{ active: number; whatsapp: string | null }>();
  if (!row) return null;
  return { active: row.active, whatsapp: parseWhatsAppAccount(row.whatsapp) };
}

export function findWhatsAppAccountByPhone(db: D1Database, phoneNumberId: string) {
  return db
    .prepare(`SELECT ${accountFields.join(',')} FROM whatsapp_accounts WHERE phone_number_id=?1`)
    .bind(phoneNumberId)
    .first<WhatsAppAccount>();
}

/** Conta WhatsApp do negócio para um número, conectada ou antiga (histórico). */
export function findWhatsAppAccountId(db: D1Database, tenantId: string, phoneNumberId: string) {
  return db
    .prepare(`SELECT id FROM channel_accounts
    WHERE tenant_id=?1 AND channel='whatsapp' AND external_account_id=?2`)
    .bind(tenantId, phoneNumberId)
    .first<number>('id');
}

/** Desconecta o número atual: nova geração, sem token e sem PIN. */
export function disconnectWhatsAppAccountStatement(db: D1Database, tenantId: string) {
  return db
    .prepare(`UPDATE channel_accounts SET status='disconnected',access_token_enc=NULL,
      registration_pin_enc=NULL,diagnosed_at=NULL,connection_version=connection_version+1,
      health_status='disconnected',health_error='manual_disconnect',health_failures=0,
      health_updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),updated_at=datetime('now')
    WHERE tenant_id=?1 AND channel='whatsapp' AND status='connected'`)
    .bind(tenantId);
}

/** Desconexão pedida no painel: aposenta o número, descarta cadastros e cancela a sincronização. */
export async function disconnectWhatsApp(db: D1Database, tenantId: string): Promise<boolean> {
  const [result] = await db.batch([
    disconnectWhatsAppAccountStatement(db, tenantId),
    db.prepare('DELETE FROM whatsapp_signup_attempts WHERE tenant_id=?1').bind(tenantId),
    db
      .prepare(`UPDATE whatsapp_sync SET status='canceled',updated_at=?2 WHERE tenant_id=?1
      AND status IN ('pending','requesting','syncing')`)
      .bind(tenantId, Date.now()),
  ]);
  return (result?.meta?.changes ?? 0) > 0;
}
