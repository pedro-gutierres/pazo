import type { DatabaseSync } from 'node:sqlite';

export interface WhatsAppFixture {
  phone: string;
  waba?: string | null;
  token?: string | null;
  health?: 'unknown' | 'connected' | 'disconnected' | 'error';
  healthError?: string | null;
  diagnosedAt?: string | null;
  aiEnabled?: boolean;
  mode?: 'cloud' | 'coexistence' | null;
  displayPhone?: string | null;
  verifiedName?: string | null;
  connectedAt?: string | null;
  generation?: number;
  pinEnc?: string | null;
  /** 'disconnected' cria um número antigo do negócio (histórico), fora da conexão atual. */
  status?: 'connected' | 'disconnected';
  /** Perfil de atendimento a vincular (padrão: 'default' quando conectado; passe null para deixar sem vínculo). */
  bindProfile?: string | null;
}

/** Conecta um número de WhatsApp ao negócio de teste (linha atual em `channel_accounts`). */
export function connectWhatsAppFixture(
  sqlite: DatabaseSync,
  tenantId: string,
  fixture: WhatsAppFixture,
): number {
  const result = sqlite
    .prepare(`INSERT INTO channel_accounts(tenant_id,channel,external_account_id,status,waba_id,
      access_token_enc,username,display_name,connection_mode,registration_pin_enc,connection_version,
      connected_at,diagnosed_at,health_status,health_error,ai_enabled)
      VALUES(?,'whatsapp',?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(
      tenantId,
      fixture.phone,
      fixture.status ?? 'connected',
      fixture.waba ?? null,
      fixture.token ?? null,
      fixture.displayPhone ?? null,
      fixture.verifiedName ?? null,
      fixture.mode ?? null,
      fixture.pinEnc ?? null,
      fixture.generation ?? 0,
      fixture.connectedAt ?? null,
      fixture.diagnosedAt ?? null,
      fixture.health ?? 'unknown',
      fixture.healthError ?? null,
      fixture.aiEnabled ? 1 : 0,
    );
  const accountId = Number(result.lastInsertRowid);
  const profileId =
    fixture.bindProfile === undefined
      ? (fixture.status ?? 'connected') === 'connected'
        ? 'default'
        : null
      : fixture.bindProfile;
  if (profileId) {
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO attendance_bindings(tenant_id,channel_account_id,attendance_id)
         SELECT ?,?,id FROM attendance_profiles WHERE tenant_id=? AND id=?`,
      )
      .run(tenantId, accountId, tenantId, profileId);
  }
  return accountId;
}

/** Liga ou desliga a IA do WhatsApp atual do negócio de teste. */
export function setWhatsAppAiFixture(sqlite: DatabaseSync, tenantId: string, enabled: boolean) {
  sqlite
    .prepare(`UPDATE channel_accounts SET ai_enabled=?,ai_version=ai_version+1
      WHERE tenant_id=? AND channel='whatsapp' AND status='connected'`)
    .run(enabled ? 1 : 0, tenantId);
}
