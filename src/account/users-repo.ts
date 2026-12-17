import { AppError } from '../shared/errors';
import { generateUserSlug } from '../shared/slug';

export interface UserRecord {
  id: number;
  slug?: string;
  tenant_id: string;
  email: string;
  password_hash: string;
  name: string;
  role: string;
  account_kind?: 'owner' | 'team_only';
  session_version?: number;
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
): Promise<number | null> {
  const row = await db
    .prepare(
      'UPDATE users SET password_hash = ?1, session_version = session_version + 1 WHERE id = ?2 RETURNING session_version',
    )
    .bind(passwordHash, userId)
    .first<{ session_version: number }>();
  return row ? row.session_version : null;
}

/** Nome da pessoa, como ela aparece no painel e nos convites que envia. */
export async function updateUserName(db: D1Database, userId: number, raw: string): Promise<string> {
  const name = raw.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 80)
    throw new AppError(400, 'INVALID_NAME', 'Escreva seu nome, com 2 a 80 letras.');
  await db.prepare('UPDATE users SET name = ?1 WHERE id = ?2').bind(name, userId).run();
  return name;
}

export async function updateUserEmailAndBumpSession(
  db: D1Database,
  userId: number,
  email: string,
): Promise<number | null> {
  const row = await db
    .prepare(
      'UPDATE users SET email = ?1, session_version = session_version + 1 WHERE id = ?2 RETURNING session_version',
    )
    .bind(email.toLowerCase().trim(), userId)
    .first<{ session_version: number }>();
  return row ? row.session_version : null;
}

export async function revokeUserSessions(db: D1Database, userId: number): Promise<number | null> {
  const row = await db
    .prepare(
      'UPDATE users SET session_version = session_version + 1 WHERE id = ?1 RETURNING session_version',
    )
    .bind(userId)
    .first<{ session_version: number }>();
  return row ? row.session_version : null;
}

export interface PasswordResetRecord {
  id: number;
  email: string;
  code_hash: string;
  token_hash: string;
  attempts: number;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export async function createPasswordReset(
  db: D1Database,
  email: string,
  codeHash: string,
  tokenHash: string,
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
        'INSERT INTO password_resets (email, code_hash, token_hash, attempts, expires_at) VALUES (?1, ?2, ?3, 0, ?4)',
      )
      .bind(normEmail, codeHash, tokenHash, expiresAt),
  ]);
}

export async function findLatestActivePasswordReset(
  db: D1Database,
  email: string,
): Promise<PasswordResetRecord | null> {
  const normEmail = email.toLowerCase().trim();
  return db
    .prepare(
      `SELECT * FROM password_resets
       WHERE email = ?1 AND used_at IS NULL
       ORDER BY id DESC LIMIT 1`,
    )
    .bind(normEmail)
    .first<PasswordResetRecord>();
}

/**
 * Reserva uma das tentativas do código antes de compará-lo. Devolve o número da tentativa,
 * ou `null` quando o código já foi usado ou esgotou as tentativas.
 */
export async function reservePasswordResetAttempt(
  db: D1Database,
  resetId: number,
  maxAttempts: number,
): Promise<number | null> {
  const row = await db
    .prepare(
      `UPDATE password_resets SET attempts = attempts + 1
       WHERE id = ?1 AND used_at IS NULL AND attempts < ?2
       RETURNING attempts`,
    )
    .bind(resetId, maxAttempts)
    .first<{ attempts: number }>();
  return row?.attempts ?? null;
}

export async function markPasswordResetUsed(db: D1Database, resetId: number): Promise<void> {
  await db
    .prepare("UPDATE password_resets SET used_at = datetime('now') WHERE id = ?1")
    .bind(resetId)
    .run();
}

/** Troca a senha e gasta o código numa gravação só. Devolve `false` se o código já tinha sido usado. */
export async function consumePasswordReset(
  db: D1Database,
  resetId: number,
  email: string,
  newPasswordHash: string,
): Promise<boolean> {
  const normEmail = email.toLowerCase().trim();
  const [changed] = await db.batch([
    db
      .prepare(
        `UPDATE users SET password_hash = ?1, session_version = session_version + 1
         WHERE email = ?2 AND EXISTS (SELECT 1 FROM password_resets WHERE id = ?3 AND used_at IS NULL)`,
      )
      .bind(newPasswordHash, normEmail, resetId),
    db
      .prepare(
        "UPDATE password_resets SET used_at = datetime('now') WHERE id = ?1 AND used_at IS NULL",
      )
      .bind(resetId),
  ]);
  return changed?.meta.changes === 1;
}

export async function purgeExpiredPasswordResets(db: D1Database): Promise<void> {
  const cutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  await db
    .prepare(
      "DELETE FROM password_resets WHERE expires_at < ?1 OR (used_at IS NOT NULL AND used_at < datetime('now', '-1 day'))",
    )
    .bind(cutoffIso)
    .run();
}

/** Garante que o usuário tenha um slug público e o grava no registro em memória. */
export async function ensureUserSlug(
  db: D1Database,
  user: Pick<UserRecord, 'id' | 'slug'>,
): Promise<string> {
  if (user.slug) return user.slug;
  const slug = generateUserSlug();
  await db.prepare('UPDATE users SET slug = ?1 WHERE id = ?2').bind(slug, user.id).run();
  user.slug = slug;
  return slug;
}

export async function createRegisteredUserAndClearVerification(
  db: D1Database,
  userSlug: string,
  email: string,
  passwordHash: string,
  createdAt: string,
): Promise<void> {
  await db.batch([
    db
      .prepare(
        "INSERT INTO users (slug,tenant_id,email,password_hash,name,role,active,plan_tier,commercial_status,plan_status,created_at) VALUES (?1,'',?2,?3,'','user',1,'free','free','active',?4)",
      )
      .bind(userSlug, email, passwordHash, createdAt),
    db.prepare('DELETE FROM registration_verifications WHERE email = ?1').bind(email),
  ]);
}
