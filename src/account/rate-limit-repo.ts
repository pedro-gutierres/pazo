export interface RateLimitBucket {
  attempts: number;
  windowEndsAt: number;
  lockedUntil: number;
}

function selectRateLimitBucketStatement(db: D1Database, key: string) {
  return db
    .prepare(`SELECT attempts, window_ends_at AS windowEndsAt, locked_until AS lockedUntil
    FROM auth_rate_limits WHERE bucket_key=?1`)
    .bind(key);
}

export async function findAuthRateLimitBucket(
  db: D1Database,
  key: string,
): Promise<RateLimitBucket | null> {
  return selectRateLimitBucketStatement(db, key).first<RateLimitBucket>();
}

export async function reserveAuthRateLimitBucket(
  db: D1Database,
  key: string,
  now: number,
  windowEndsAt: number,
  maxAttempts: number,
  lockedUntil: number,
): Promise<{ applied: boolean; bucket: RateLimitBucket | null }> {
  const nextAttempts = 'CASE WHEN window_ends_at>?2 THEN attempts+1 ELSE 1 END';
  const [written, selected] = await db.batch<RateLimitBucket>([
    db
      .prepare(`INSERT INTO auth_rate_limits(bucket_key,attempts,window_ends_at,locked_until)
      VALUES (?1,1,?3,CASE WHEN ?4=1 THEN ?5 ELSE 0 END)
      ON CONFLICT(bucket_key) DO UPDATE SET
        attempts=${nextAttempts},
        window_ends_at=CASE WHEN window_ends_at>?2 THEN window_ends_at ELSE ?3 END,
        locked_until=CASE WHEN (${nextAttempts})>=?4 THEN MAX(locked_until,?5) ELSE locked_until END
      WHERE locked_until<=?2 AND (window_ends_at<=?2 OR attempts<?4)`)
      .bind(key, now, windowEndsAt, maxAttempts, lockedUntil),
    selectRateLimitBucketStatement(db, key),
  ]);
  return { applied: written?.meta.changes === 1, bucket: selected?.results[0] ?? null };
}

export async function releaseAuthRateLimitBucket(
  db: D1Database,
  key: string,
  maxAttempts: number,
): Promise<void> {
  await db.batch([
    db
      .prepare(`UPDATE auth_rate_limits SET attempts=MAX(attempts-1,0),
        locked_until=CASE WHEN attempts-1<?2 THEN 0 ELSE locked_until END WHERE bucket_key=?1`)
      .bind(key, maxAttempts),
    db.prepare('DELETE FROM auth_rate_limits WHERE bucket_key=?1 AND attempts=0').bind(key),
  ]);
}

export async function deleteAuthRateLimitBucket(db: D1Database, key: string): Promise<void> {
  await db.prepare('DELETE FROM auth_rate_limits WHERE bucket_key=?1').bind(key).run();
}

export function deleteExpiredAuthRateLimits(db: D1Database, now: number) {
  return db.prepare('DELETE FROM auth_rate_limits WHERE expires_at<=?1').bind(now).run();
}
