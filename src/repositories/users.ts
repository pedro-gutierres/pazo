import type { ClinicUserSummary } from '../types';

export interface UserRecord {
  id: number;
  slug?: string;
  tenant_id: string;
  email: string;
  password_hash: string;
  name: string;
  role: string;
  active?: number;
  created_at: string;
  plan_tier?: "free" | "pro" | "ultra" | null;
  plan_offer_id?: string | null;
  subscription_starts_at?: string | null;
  subscription_ends_at?: string | null;
  paddle_customer_id?: string | null;
  paddle_subscription_id?: string | null;
  billing_cycle?: "monthly" | "yearly" | string | null;
  auto_renew?: number;
  commercial_status?: string | null;
  quota_anchor_at?: string | null;
  quota_bridge_at?: string | null;
  plan_price_id?: string | null;
  plan_status?: "trial" | "active" | "past_due" | "canceled" | string;
  billing_status?: string | null;
  billing_event_at?: string | null;
  billing_next_at?: string | null;
  billing_recheck_at?: number;
  billing_lock_until?: number;
  billing_lock_token?: string | null;
  renewal_canceled_at?: string | null;
  paid_transaction_id?: string | null;
  paid_access_revoked?: number;
  active_offer?: string | null;
  free_offer?: string | null;
}

export async function getUserByEmail(db: D1Database, email: string): Promise<UserRecord | null> {
  return db.prepare("SELECT * FROM users WHERE email = ?1").bind(email.toLowerCase().trim()).first<UserRecord>();
}

export async function getUserById(db: D1Database, id: number): Promise<UserRecord | null> {
  return db.prepare("SELECT * FROM users WHERE id = ?1").bind(id).first<UserRecord>();
}

export async function createClinicUser(
  db: D1Database,
  input: {
    tenantId: string;
    name: string;
    email: string;
    passwordHash: string;
    role?: "admin" | "staff";
  }
): Promise<number> {
  const role = input.role === "staff" ? "staff" : "admin";
  const res = await db
    .prepare(
      `INSERT INTO users (tenant_id, email, password_hash, name, role)
       VALUES (?1, ?2, ?3, ?4, ?5)`
    )
    .bind(input.tenantId, input.email.toLowerCase().trim(), input.passwordHash, input.name.trim(), role)
    .run();
  return res.meta?.last_row_id ?? 0;
}

export async function resetUserPassword(db: D1Database, userId: number, passwordHash: string): Promise<boolean> {
  const res = await db
    .prepare("UPDATE users SET password_hash = ?1 WHERE id = ?2")
    .bind(passwordHash, userId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function listClinicUsers(db: D1Database, tenantId: string): Promise<ClinicUserSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT id, tenant_id, email, name, role, COALESCE(active, 1) AS active, created_at
       FROM users
       WHERE tenant_id = ?1
       ORDER BY id ASC`
    )
    .bind(tenantId)
    .all<ClinicUserSummary>();
  return results || [];
}

export async function getClinicUserById(
  db: D1Database,
  tenantId: string,
  userId: number
): Promise<ClinicUserSummary | null> {
  return db
    .prepare(
      `SELECT id, tenant_id, email, name, role, COALESCE(active, 1) AS active, created_at
       FROM users
       WHERE id = ?1 AND tenant_id = ?2`
    )
    .bind(userId, tenantId)
    .first<ClinicUserSummary>();
}

export async function countActiveClinicAdmins(db: D1Database, tenantId: string): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM users
       WHERE tenant_id = ?1
         AND role IN ('admin', 'superadmin')
         AND COALESCE(active, 1) = 1`
    )
    .bind(tenantId)
    .first<{ cnt: number }>();
  return row?.cnt ?? 0;
}

export async function updateClinicUser(
  db: D1Database,
  tenantId: string,
  userId: number,
  updates: {
    name?: string;
    role?: "admin" | "staff";
    active?: boolean;
    passwordHash?: string;
  }
): Promise<boolean> {
  const sets: string[] = [];
  const bindings: (string | number | null)[] = [];
  let idx = 1;

  if (typeof updates.name === "string" && updates.name.trim()) {
    sets.push(`name = ?${idx++}`);
    bindings.push(updates.name.trim());
  }
  if (updates.role === "admin" || updates.role === "staff") {
    sets.push(`role = ?${idx++}`);
    bindings.push(updates.role);
  }
  if (typeof updates.active === "boolean") {
    sets.push(`active = ?${idx++}`);
    bindings.push(updates.active ? 1 : 0);
  }
  if (typeof updates.passwordHash === "string" && updates.passwordHash.trim()) {
    sets.push(`password_hash = ?${idx++}`);
    bindings.push(updates.passwordHash.trim());
  }

  if (sets.length === 0) return false;

  bindings.push(userId, tenantId);
  const res = await db
    .prepare(
      `UPDATE users
       SET ${sets.join(", ")}
       WHERE id = ?${idx++} AND tenant_id = ?${idx} AND role != 'superadmin'`
    )
    .bind(...bindings)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function deleteClinicUser(db: D1Database, tenantId: string, userId: number): Promise<boolean> {
  const res = await db
    .prepare("DELETE FROM users WHERE id = ?1 AND tenant_id = ?2 AND role != 'superadmin'")
    .bind(userId, tenantId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function updateOwnPassword(
  db: D1Database,
  tenantId: string,
  userId: number,
  passwordHash: string
): Promise<boolean> {
  const res = await db
    .prepare("UPDATE users SET password_hash = ?1 WHERE id = ?2 AND tenant_id = ?3")
    .bind(passwordHash, userId, tenantId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

/**
 * Normaliza e analisa timestamps de expiração de trial do SQLite ('YYYY-MM-DD HH:MM:SS')
 * ou ISO 8601 em UTC determinístico.
 */
// -----------------------------------------------------------------------------
// RECUPERAÇÃO DE SENHA E CÓDIGOS DE VERIFICAÇÃO
// -----------------------------------------------------------------------------
export interface PasswordResetRecord {
  id: number;
  email: string;
  code: string;
  token: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export async function createPasswordReset(
  db: D1Database,
  email: string,
  code: string,
  token: string,
  expiresAt: string
): Promise<void> {
  const normEmail = email.toLowerCase().trim();
  await db.batch([
    db.prepare("UPDATE password_resets SET used_at = datetime('now') WHERE email = ?1 AND used_at IS NULL").bind(normEmail),
    db.prepare("INSERT INTO password_resets (email, code, token, expires_at) VALUES (?1, ?2, ?3, ?4)").bind(normEmail, code, token, expiresAt),
  ]);
}

export async function findValidPasswordReset(
  db: D1Database,
  email: string,
  codeOrToken: string
): Promise<PasswordResetRecord | null> {
  const normEmail = email.toLowerCase().trim();
  const trimmed = codeOrToken.trim();
  return db
    .prepare(
      `SELECT * FROM password_resets 
       WHERE email = ?1 AND (code = ?2 OR token = ?2) AND used_at IS NULL 
       ORDER BY id DESC LIMIT 1`
    )
    .bind(normEmail, trimmed)
    .first<PasswordResetRecord>();
}

export async function consumePasswordReset(
  db: D1Database,
  resetId: number,
  email: string,
  newPasswordHash: string
): Promise<void> {
  const normEmail = email.toLowerCase().trim();
  await db.batch([
    db.prepare("UPDATE users SET password_hash = ?1 WHERE email = ?2").bind(newPasswordHash, normEmail),
    db.prepare("UPDATE password_resets SET used_at = datetime('now') WHERE id = ?1").bind(resetId),
  ]);
}
