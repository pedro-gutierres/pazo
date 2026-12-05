export interface WhatsAppSignupAttempt {
  id: string;
  generation: number;
  token_enc: string | null;
  messaging_account_ids: string | null;
  phone_number_id: string | null;
  waba_id: string | null;
  is_on_biz_app: number | null;
  subscribed: number;
  registered: number;
}

export async function upsertWhatsAppSignupAttempt(
  db: D1Database,
  params: {
    id: string;
    tenantId: string;
    userId: number;
    expiresAt: number;
    now: number;
  },
): Promise<boolean> {
  const result = await db
    .prepare(`INSERT INTO whatsapp_signup_attempts(id,tenant_id,user_id,generation,expires_at)
    SELECT ?1,id,?3,wa_connection_generation,?4 FROM tenants WHERE id=?2 AND active=1
    ON CONFLICT(tenant_id) DO UPDATE SET id=excluded.id,user_id=excluded.user_id,generation=excluded.generation,
      expires_at=excluded.expires_at,lease_until=0,lease_token=NULL,token_enc=NULL,messaging_account_ids=NULL,
      phone_number_id=NULL,waba_id=NULL,is_on_biz_app=NULL,subscribed=0,registered=0
    WHERE whatsapp_signup_attempts.lease_until<=?5 AND (whatsapp_signup_attempts.token_enc IS NULL OR
      whatsapp_signup_attempts.expires_at<=?5 OR whatsapp_signup_attempts.generation<>excluded.generation)`)
    .bind(params.id, params.tenantId, params.userId, params.expiresAt, params.now)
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
    .prepare(`SELECT a.id FROM whatsapp_signup_attempts a JOIN tenants t ON t.id=a.tenant_id
    WHERE a.tenant_id=?1 AND a.user_id=?2 AND a.expires_at>?3 AND a.generation=t.wa_connection_generation
      AND a.token_enc IS NOT NULL`)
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
      AND generation=(SELECT wa_connection_generation FROM tenants WHERE id=?2 AND active=1)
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
      WHERE id=?1 AND lease_token=?2 AND NOT EXISTS(SELECT 1 FROM tenants WHERE phone_number_id=?4 AND id<>?5)`)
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
    previousGeneration: number;
    attemptId: string;
    leaseToken: string;
    connectedAtMs: number;
    coexistence: boolean;
    userId: number;
    syncDeadlineMs: number;
  },
): Promise<boolean> {
  const commit = db
    .prepare(`UPDATE tenants SET phone_number_id=?2,waba_id=?3,access_token_enc=?4,
      wa_display_phone=?5,wa_verified_name=?6,wa_connection_mode=?7,wa_registration_pin_enc=?8,
      wa_connection_generation=?9,wa_connected_at=CASE WHEN wa_connection_generation=?9 THEN COALESCE(wa_connected_at,?10) ELSE ?10 END,whatsapp_diagnosed_at=?10,wa_health_status='connected',
      wa_health_error=NULL,wa_health_updated_at=?10,wa_health_failures=0,wa_alert_sent_at=NULL
      WHERE id=?1 AND active=1 AND wa_connection_generation=?11
        AND EXISTS(SELECT 1 FROM whatsapp_signup_attempts WHERE id=?12 AND lease_token=?13 AND lease_until>?14)`)
    .bind(
      params.tenantId,
      params.phoneNumberId,
      params.wabaId,
      params.tokenEnc,
      params.displayPhone,
      params.verifiedName,
      params.connectionMode,
      params.pinEnc,
      params.generation,
      params.connectedAtIso,
      params.previousGeneration,
      params.attemptId,
      params.leaseToken,
      params.connectedAtMs,
    );
  const ops = [commit];
  if (params.coexistence) {
    ops.push(
      db
        .prepare(`INSERT OR IGNORE INTO whatsapp_sync(tenant_id,generation,kind,requested_by,deadline,updated_at)
        SELECT ?1,?2,kind,?3,?4,?5 FROM (SELECT 'smb_app_state_sync' AS kind UNION ALL SELECT 'history')
        WHERE changes()=1`)
        .bind(
          params.tenantId,
          params.generation,
          params.userId,
          params.syncDeadlineMs,
          params.connectedAtMs,
        ),
    );
  }
  ops.push(
    db
      .prepare(`DELETE FROM whatsapp_registration_pins WHERE tenant_id=?1 AND phone_number_id=?2
      AND EXISTS(SELECT 1 FROM tenants WHERE id=?1 AND phone_number_id=?2 AND wa_connection_generation=?3
        AND access_token_enc=?4)`)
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
  generation: number,
  phoneNumberId: string | null,
) {
  return db
    .prepare(`SELECT wa_registration_pin_enc FROM tenants WHERE id=?1 AND owner_user_id=?2
    AND wa_connection_generation=?3 AND phone_number_id=?4`)
    .bind(tenantId, ownerUserId, generation, phoneNumberId)
    .first<string>('wa_registration_pin_enc');
}
