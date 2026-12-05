export async function upsertRegistrationVerification(
  db: D1Database,
  email: string,
  codeHash: string,
  expiresAt: string,
  sentAt: string,
): Promise<void> {
  await db
    .prepare(`INSERT INTO registration_verifications (email,code_hash,token_hash,expires_at,sent_at,attempts)
    VALUES (?1,?2,NULL,?3,?4,0)
    ON CONFLICT(email) DO UPDATE SET code_hash=excluded.code_hash,token_hash=NULL,
      expires_at=excluded.expires_at,sent_at=excluded.sent_at,attempts=0`)
    .bind(email, codeHash, expiresAt, sentAt)
    .run();
}

export async function findRegistrationVerificationToken(
  db: D1Database,
  email: string,
): Promise<{ token_hash: string | null; expires_at: string } | null> {
  return db
    .prepare('SELECT token_hash, expires_at FROM registration_verifications WHERE email = ?1')
    .bind(email)
    .first<{ token_hash: string | null; expires_at: string }>();
}

export async function deleteRegistrationVerificationByEmail(
  db: D1Database,
  email: string,
): Promise<void> {
  await db.prepare('DELETE FROM registration_verifications WHERE email = ?1').bind(email).run();
}

export async function reserveRegistrationVerificationAttempt(
  db: D1Database,
  email: string,
  maxAttempts: number,
): Promise<{ code_hash: string; expires_at: string } | null> {
  return db
    .prepare(
      `UPDATE registration_verifications SET attempts = attempts + 1
    WHERE email = ?1 AND attempts < ?2 RETURNING code_hash, expires_at`,
    )
    .bind(email, maxAttempts)
    .first<{ code_hash: string; expires_at: string }>();
}

export async function hasRegistrationVerificationForEmail(
  db: D1Database,
  email: string,
): Promise<boolean> {
  const exists = await db
    .prepare('SELECT 1 FROM registration_verifications WHERE email = ?1')
    .bind(email)
    .first();
  return Boolean(exists);
}

export async function saveRegistrationVerificationTokenHash(
  db: D1Database,
  email: string,
  tokenHash: string,
): Promise<void> {
  await db
    .prepare('UPDATE registration_verifications SET token_hash = ?1 WHERE email = ?2')
    .bind(tokenHash, email)
    .run();
}
