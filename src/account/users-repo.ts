export interface UserRecord {
  id: number;
  slug?: string;
  tenant_id: string;
  email: string;
  password_hash: string;
  name: string;
  role: string;
  account_kind?: 'owner' | 'team_only';
  active?: number;
  created_at: string;
  plan_tier?: 'free' | 'pro' | 'ultra' | null;
  plan_offer_id?: string | null;
  subscription_starts_at?: string | null;
  subscription_ends_at?: string | null;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  billing_cycle?: 'monthly' | 'yearly' | string | null;
  auto_renew?: number;
  commercial_status?: string | null;
  quota_anchor_at?: string | null;
  quota_bridge_at?: string | null;
  plan_price_id?: string | null;
  plan_status?: 'active' | 'past_due' | 'canceled' | string;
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
  return db
    .prepare('SELECT * FROM users WHERE email = ?1')
    .bind(email.toLowerCase().trim())
    .first<UserRecord>();
}

export async function getUserById(db: D1Database, id: number): Promise<UserRecord | null> {
  return db.prepare('SELECT * FROM users WHERE id = ?1').bind(id).first<UserRecord>();
}

export async function resetUserPassword(
  db: D1Database,
  userId: number,
  passwordHash: string,
): Promise<boolean> {
  const res = await db
    .prepare('UPDATE users SET password_hash = ?1 WHERE id = ?2')
    .bind(passwordHash, userId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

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
  expiresAt: string,
): Promise<void> {
  const normEmail = email.toLowerCase().trim();
  await db.batch([
    db
      .prepare(
        "UPDATE password_resets SET used_at = datetime('now') WHERE email = ?1 AND used_at IS NULL",
      )
      .bind(normEmail),
    db
      .prepare(
        'INSERT INTO password_resets (email, code, token, expires_at) VALUES (?1, ?2, ?3, ?4)',
      )
      .bind(normEmail, code, token, expiresAt),
  ]);
}

export async function findValidPasswordReset(
  db: D1Database,
  email: string,
  codeOrToken: string,
): Promise<PasswordResetRecord | null> {
  const normEmail = email.toLowerCase().trim();
  const trimmed = codeOrToken.trim();
  return db
    .prepare(
      `SELECT * FROM password_resets 
       WHERE email = ?1 AND (code = ?2 OR token = ?2) AND used_at IS NULL 
       ORDER BY id DESC LIMIT 1`,
    )
    .bind(normEmail, trimmed)
    .first<PasswordResetRecord>();
}

export async function consumePasswordReset(
  db: D1Database,
  resetId: number,
  email: string,
  newPasswordHash: string,
): Promise<void> {
  const normEmail = email.toLowerCase().trim();
  await db.batch([
    db
      .prepare('UPDATE users SET password_hash = ?1 WHERE email = ?2')
      .bind(newPasswordHash, normEmail),
    db.prepare("UPDATE password_resets SET used_at = datetime('now') WHERE id = ?1").bind(resetId),
  ]);
}
