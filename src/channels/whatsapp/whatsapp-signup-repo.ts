export interface WhatsAppSignupAttempt {
  id: string;
  intent: 'add' | 'reconnect';
  target_account_id: number | null;
  expected_connection_version: number | null;
  generation: number;
  token_enc: string | null;
  messaging_account_ids: string | null;
  phone_number_id: string | null;
  waba_id: string | null;
  is_on_biz_app: number | null;
  subscribed: number;
  registered: number;
}

/** Valida que a conta alvo (quando `reconnect`) ainda está na versão esperada. */
const targetVersionValidSql = (attemptAlias: string, tenantParam: string) => `(
  ${attemptAlias}.target_account_id IS NULL
  OR EXISTS (
    SELECT 1 FROM channel_accounts ca
    WHERE ca.id=${attemptAlias}.target_account_id
      AND ca.tenant_id=${tenantParam}
      AND ca.channel='whatsapp'
      AND ca.connection_version=${attemptAlias}.expected_connection_version
  )
)`;

export async function upsertWhatsAppSignupAttempt(
  db: D1Database,
  params: {
    id: string;
    tenantId: string;
    userId: number;
    intent: 'add' | 'reconnect';
    targetAccountId: number | null;
    expectedConnectionVersion: number | null;
    expiresAt: number;
    now: number;
  },
): Promise<boolean> {
  const version = params.expectedConnectionVersion ?? 0;
  const result = await db
    .prepare(`INSERT INTO whatsapp_signup_attempts
      (id,tenant_id,user_id,intent,target_account_id,expected_connection_version,generation,expires_at)
    SELECT ?1,t.id,?3,?4,?5,?6,?7,?8 FROM tenants t
    WHERE t.id=?2 AND t.active=1
      AND (?5 IS NULL OR EXISTS (
        SELECT 1 FROM channel_accounts ca
        WHERE ca.id=?5 AND ca.tenant_id=t.id AND ca.channel='whatsapp' AND ca.connection_version=?6
      ))
    ON CONFLICT(tenant_id) DO UPDATE SET
      id=excluded.id,
      user_id=excluded.user_id,
      intent=excluded.intent,
      target_account_id=excluded.target_account_id,
      expected_connection_version=excluded.expected_connection_version,
      generation=excluded.generation,
      expires_at=excluded.expires_at,
      lease_until=0,lease_token=NULL,token_enc=NULL,messaging_account_ids=NULL,
      phone_number_id=NULL,waba_id=NULL,is_on_biz_app=NULL,subscribed=0,registered=0
    WHERE whatsapp_signup_attempts.lease_until<=?9
      AND (whatsapp_signup_attempts.token_enc IS NULL
        OR whatsapp_signup_attempts.expires_at<=?9
        OR NOT ${targetVersionValidSql('whatsapp_signup_attempts', '?2')})`)
    .bind(
      params.id,
      params.tenantId,
      params.userId,
      params.intent,
      params.targetAccountId,
      params.expectedConnectionVersion,
      version,
      params.expiresAt,
      params.now,
    )
    .run();
  return Boolean(result.meta.changes);
}

export function findPendingWhatsAppSignupAttemptId(
  db: D1Database,
  tenantId: string,
  userId: number,
  now: number,
) {
  return db
    .prepare(`SELECT a.id FROM whatsapp_signup_attempts a
    WHERE a.tenant_id=?1 AND a.user_id=?2 AND a.expires_at>?3
      AND ${targetVersionValidSql('a', '?1')} AND a.token_enc IS NOT NULL`)
    .bind(tenantId, userId, now)
    .first<string>('id');
}

export function claimWhatsAppSignupAttempt(
  db: D1Database,
  params: {
    attemptId: string;
    tenantId: string;
    userId: number;
    now: number;
    leaseUntil: number;
    leaseToken: string;
  },
) {
  return db
    .prepare(`UPDATE whatsapp_signup_attempts SET lease_until=?5,lease_token=?6
    WHERE id=?1 AND tenant_id=?2 AND user_id=?3 AND expires_at>?4 AND lease_until<=?4
      AND EXISTS (SELECT 1 FROM tenants WHERE id=?2 AND active=1)
      AND ${targetVersionValidSql('whatsapp_signup_attempts', '?2')}
    RETURNING *`)
    .bind(
      params.attemptId,
      params.tenantId,
      params.userId,
      params.now,
      params.leaseUntil,
      params.leaseToken,
    )
    .first<WhatsAppSignupAttempt>();
}

export async function isWhatsAppSignupAttemptBusy(
  db: D1Database,
  attemptId: string,
  tenantId: string,
  userId: number,
  now: number,
): Promise<boolean> {
  const busy = await db
    .prepare(`SELECT 1 AS busy FROM whatsapp_signup_attempts
      WHERE id=?1 AND tenant_id=?2 AND user_id=?3 AND expires_at>?4 AND lease_until>?4`)
    .bind(attemptId, tenantId, userId, now)
    .first();
  return Boolean(busy);
}

export async function saveWhatsAppSignupAttemptAuth(
  db: D1Database,
  params: {
    attemptId: string;
    leaseToken: string;
    tokenEnc: string;
    phoneNumberId: string;
    messagingAccountIdsJson: string;
    isOnBizApp: number;
    expiresAt: number;
  },
): Promise<boolean> {
  const saved = await db
    .prepare(`UPDATE whatsapp_signup_attempts SET token_enc=?3,phone_number_id=?4,
        messaging_account_ids=?5,is_on_biz_app=?6,expires_at=?7 WHERE id=?1 AND lease_token=?2`)
    .bind(
      params.attemptId,
      params.leaseToken,
      params.tokenEnc,
      params.phoneNumberId,
      params.messagingAccountIdsJson,
      params.isOnBizApp,
      params.expiresAt,
    )
    .run();
  return Boolean(saved.meta.changes);
}

export async function purgeExpiredSignupAttemptsForPhone(
  db: D1Database,
  phoneNumberId: string,
  now: number,
) {
  await db
    .prepare(
      'DELETE FROM whatsapp_signup_attempts WHERE phone_number_id=?1 AND expires_at<=?2 AND lease_until<=?2',
    )
    .bind(phoneNumberId, now)
    .run();
}

export async function claimSignupAttemptWaba(
  db: D1Database,
  params: {
    attemptId: string;
    leaseToken: string;
    wabaId: string;
    phoneNumberId: string;
    tenantId: string;
  },
): Promise<boolean> {
  const claimed = await db
    .prepare(`UPDATE whatsapp_signup_attempts SET waba_id=?3
      WHERE id=?1 AND lease_token=?2
        AND NOT EXISTS(SELECT 1 FROM whatsapp_accounts WHERE phone_number_id=?4 AND tenant_id<>?5)`)
    .bind(params.attemptId, params.leaseToken, params.wabaId, params.phoneNumberId, params.tenantId)
    .run();
  return Boolean(claimed.meta.changes);
}

export async function markSignupAttemptSubscribed(
  db: D1Database,
  attemptId: string,
  leaseToken: string,
) {
  await db
    .prepare('UPDATE whatsapp_signup_attempts SET subscribed=1 WHERE id=?1 AND lease_token=?2')
    .bind(attemptId, leaseToken)
    .run();
}

export function findPendingRegistrationPin(
  db: D1Database,
  tenantId: string,
  phoneNumberId: string,
) {
  return db
    .prepare(
      'SELECT pin_enc FROM whatsapp_registration_pins WHERE tenant_id=?1 AND phone_number_id=?2',
    )
    .bind(tenantId, phoneNumberId)
    .first<string>('pin_enc');
}

export async function insertPendingRegistrationPin(
  db: D1Database,
  params: {
    tenantId: string;
    phoneNumberId: string;
    pinEnc: string;
    attemptId: string;
    leaseToken: string;
  },
) {
  await db
    .prepare(`INSERT OR IGNORE INTO whatsapp_registration_pins(tenant_id,phone_number_id,pin_enc)
          SELECT ?1,?2,?3 FROM whatsapp_signup_attempts WHERE id=?4 AND lease_token=?5`)
    .bind(params.tenantId, params.phoneNumberId, params.pinEnc, params.attemptId, params.leaseToken)
    .run();
}

export async function markSignupAttemptRegistered(
  db: D1Database,
  attemptId: string,
  leaseToken: string,
) {
  await db
    .prepare('UPDATE whatsapp_signup_attempts SET registered=1 WHERE id=?1 AND lease_token=?2')
    .bind(attemptId, leaseToken)
    .run();
}

/**
 * Grava a conexão WhatsApp (nova ou reconectada) sem jamais desconectar outros números do negócio.
 * Confere que a tentativa ainda está sob lease e que a conta esperada (quando existe) mantém a versão conferida.
 */
export async function commitWhatsAppSignupConnection(
  db: D1Database,
  params: {
    tenantId: string;
    phoneNumberId: string;
    wabaId: string;
    tokenEnc: string;
    displayPhone: string | null;
    verifiedName: string | null;
    connectionMode: 'coexistence' | 'cloud';
    pinEnc: string | null;
    generation: number;
    connectedAtIso: string;
    expectedAccountId: number | null;
    expectedPreviousVersion: number | null;
    attemptId: string;
    leaseToken: string;
    connectedAtMs: number;
    coexistence: boolean;
    userId: number;
    syncDeadlineMs: number;
  },
): Promise<boolean> {
  const guard = `EXISTS(SELECT 1 FROM tenants WHERE id=?1 AND active=1)
    AND EXISTS(SELECT 1 FROM whatsapp_signup_attempts WHERE id=?3 AND lease_token=?4 AND lease_until>?5)
    AND (
      (?2 IS NULL AND NOT EXISTS (
        SELECT 1 FROM channel_accounts ca
        WHERE ca.tenant_id=?1 AND ca.channel='whatsapp' AND ca.external_account_id=?7
      ))
      OR
      (?2 IS NOT NULL AND EXISTS (
        SELECT 1 FROM channel_accounts ca
        WHERE ca.id=?2 AND ca.tenant_id=?1 AND ca.channel='whatsapp'
          AND ca.external_account_id=?7 AND ca.connection_version=?15
      ))
    )`;
  const commit = db
    .prepare(`INSERT INTO channel_accounts(tenant_id,channel,external_account_id,status,waba_id,
      access_token_enc,username,display_name,connection_mode,registration_pin_enc,connection_version,
      connected_at,updated_at,diagnosed_at,health_status,health_updated_at)
    SELECT ?1,'whatsapp',?7,'connected',?8,?9,?10,?11,?12,?13,?14,?6,?6,?6,'connected',?6 WHERE ${guard}
    ON CONFLICT(tenant_id,channel,external_account_id) DO UPDATE SET status='connected',
      waba_id=excluded.waba_id,access_token_enc=excluded.access_token_enc,username=excluded.username,
      display_name=excluded.display_name,connection_mode=excluded.connection_mode,
      registration_pin_enc=excluded.registration_pin_enc,
      connected_at=CASE WHEN channel_accounts.status='connected'
        AND channel_accounts.connection_version=excluded.connection_version
        THEN COALESCE(channel_accounts.connected_at,excluded.connected_at) ELSE excluded.connected_at END,
      connection_version=excluded.connection_version,updated_at=excluded.updated_at,
      diagnosed_at=excluded.diagnosed_at,health_status='connected',health_error=NULL,
      health_updated_at=excluded.health_updated_at,health_failures=0,alert_sent_at=NULL`)
    .bind(
      params.tenantId,
      params.expectedAccountId,
      params.attemptId,
      params.leaseToken,
      params.connectedAtMs,
      params.connectedAtIso,
      params.phoneNumberId,
      params.wabaId,
      params.tokenEnc,
      params.displayPhone,
      params.verifiedName,
      params.connectionMode,
      params.pinEnc,
      params.generation,
      params.expectedPreviousVersion,
    );
  const ops: D1PreparedStatement[] = [commit];
  if (params.coexistence) {
    ops.push(
      db
        .prepare(`INSERT OR IGNORE INTO whatsapp_sync(tenant_id,generation,kind,requested_by,deadline,updated_at,channel_account_id)
        SELECT ?1,?2,kind,?3,?4,?5,ca.id FROM (SELECT 'smb_app_state_sync' AS kind UNION ALL SELECT 'history')
        CROSS JOIN channel_accounts ca
        WHERE changes()=1 AND ca.tenant_id=?1 AND ca.channel='whatsapp'
          AND ca.external_account_id=?6 AND ca.connection_version=?2 AND ca.status='connected'`)
        .bind(
          params.tenantId,
          params.generation,
          params.userId,
          params.syncDeadlineMs,
          params.connectedAtMs,
          params.phoneNumberId,
        ),
    );
  }
  ops.push(
    db
      .prepare(`DELETE FROM whatsapp_registration_pins WHERE tenant_id=?1 AND phone_number_id=?2
      AND EXISTS(SELECT 1 FROM channel_accounts ca WHERE ca.tenant_id=?1 AND ca.channel='whatsapp'
        AND ca.external_account_id=?2 AND ca.status='connected'
        AND ca.connection_version=?3 AND ca.access_token_enc=?4)`)
      .bind(params.tenantId, params.phoneNumberId, params.generation, params.tokenEnc),
  );
  ops.push(
    db
      .prepare('DELETE FROM whatsapp_signup_attempts WHERE id=?1 AND lease_token=?2')
      .bind(params.attemptId, params.leaseToken),
  );
  const [result] = await db.batch(ops);
  return Boolean(result?.meta.changes);
}

export async function deleteWhatsAppSignupAttempt(
  db: D1Database,
  attemptId: string,
  leaseToken: string,
) {
  await db
    .prepare('DELETE FROM whatsapp_signup_attempts WHERE id=?1 AND lease_token=?2')
    .bind(attemptId, leaseToken)
    .run();
}

export async function releaseWhatsAppSignupAttemptLease(
  db: D1Database,
  attemptId: string,
  leaseToken: string,
) {
  await db
    .prepare(
      'UPDATE whatsapp_signup_attempts SET lease_until=0,lease_token=NULL WHERE id=?1 AND lease_token=?2',
    )
    .bind(attemptId, leaseToken)
    .run();
}

export async function consumeWhatsAppPinRevealAttempt(
  db: D1Database,
  userId: number,
  now: number,
  windowCutoff: number,
): Promise<boolean> {
  const attempt = await db
    .prepare(`INSERT INTO whatsapp_pin_limits(user_id,window_start,attempts) VALUES(?1,?2,1)
    ON CONFLICT(user_id) DO UPDATE SET window_start=CASE WHEN window_start<=?3 THEN ?2 ELSE window_start END,
      attempts=CASE WHEN window_start<=?3 THEN 1 ELSE attempts+1 END
    WHERE window_start<=?3 OR attempts<5 RETURNING user_id`)
    .bind(userId, now, windowCutoff)
    .first();
  return Boolean(attempt);
}

export function findStoredWhatsAppRegistrationPin(
  db: D1Database,
  tenantId: string,
  ownerUserId: number,
  channelAccountId: number,
  generation: number,
  phoneNumberId: string,
) {
  return db
    .prepare(`SELECT ca.registration_pin_enc FROM channel_accounts ca JOIN tenants t ON t.id=ca.tenant_id
    WHERE ca.tenant_id=?1 AND t.owner_user_id=?2 AND ca.id=?3 AND ca.channel='whatsapp'
      AND ca.status='connected' AND ca.connection_version=?4 AND ca.external_account_id=?5`)
    .bind(tenantId, ownerUserId, channelAccountId, generation, phoneNumberId)
    .first<string>('registration_pin_enc');
}
