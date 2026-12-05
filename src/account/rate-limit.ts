// Rate limiting e proteção contra força bruta em autenticação via D1.
import { jsonResponse } from '../shared/http';

export interface RateLimitPolicy {
  scope: string;
  maxAttempts: number;
  windowSeconds: number;
  lockoutSeconds: number;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

interface RateLimitBucket {
  attempts: number;
  windowEndsAt: number;
  lockedUntil: number;
}

export const AUTH_RATE_LIMITS = {
  LOGIN_IP: {
    scope: 'login_ip',
    maxAttempts: 20,
    windowSeconds: 15 * 60,
    lockoutSeconds: 15 * 60,
  },
  LOGIN_ACCOUNT: {
    scope: 'login_account',
    maxAttempts: 5,
    windowSeconds: 15 * 60,
    lockoutSeconds: 15 * 60,
  },
  FORGOT_IP: {
    scope: 'forgot_ip',
    maxAttempts: 10,
    windowSeconds: 15 * 60,
    lockoutSeconds: 15 * 60,
  },
  FORGOT_EMAIL_COOLDOWN: {
    scope: 'forgot_email',
    maxAttempts: 1,
    windowSeconds: 60,
    lockoutSeconds: 60,
  },
  REGISTER_EMAIL_COOLDOWN: {
    scope: 'register_email',
    maxAttempts: 1,
    windowSeconds: 60,
    lockoutSeconds: 60,
  },
  RESET_IP: {
    scope: 'reset_ip',
    maxAttempts: 15,
    windowSeconds: 15 * 60,
    lockoutSeconds: 15 * 60,
  },
  PASSWORD_CHANGE_USER: {
    scope: 'pwd_change_user',
    maxAttempts: 5,
    windowSeconds: 15 * 60,
    lockoutSeconds: 15 * 60,
  },
} as const satisfies Record<string, RateLimitPolicy>;

export const MAX_PASSWORD_RESET_ATTEMPTS = 5;

export function extractClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP')?.trim();
  if (cfIp) return cfIp;
  const forwarded = request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim();
  if (forwarded) return forwarded;
  return 'unknown';
}

async function bucketStorageKey(scope: string, rawKey: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${scope}:${rawKey.trim().toLowerCase()}`),
  );
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
  return `rl:${scope}:${hex}`;
}

function bucketQuery(db: D1Database, key: string) {
  return db
    .prepare(`SELECT attempts, window_ends_at AS windowEndsAt, locked_until AS lockedUntil
    FROM auth_rate_limits WHERE bucket_key=?1`)
    .bind(key);
}

/**
 * Só lê o estado, para responder 429 antes de ler o corpo de quem já está bloqueado.
 * Quem decide se a tentativa entra é `consumeRateLimit`, que reserva de forma atômica.
 */
export async function peekRateLimit(
  db: D1Database,
  policy: RateLimitPolicy,
  rawKey: string,
  now = Date.now(),
): Promise<RateLimitCheckResult> {
  const key = await bucketStorageKey(policy.scope, rawKey);
  return bucketStatus(await bucketQuery(db, key).first<RateLimitBucket>(), policy, now);
}

function bucketStatus(
  bucket: RateLimitBucket | null,
  policy: RateLimitPolicy,
  now: number,
): RateLimitCheckResult {
  if (!bucket) {
    return { allowed: true, retryAfterSeconds: 0, remaining: policy.maxAttempts };
  }

  if (bucket.lockedUntil && bucket.lockedUntil > now) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.lockedUntil - now) / 1000)),
      remaining: 0,
    };
  }

  if (bucket.windowEndsAt <= now) {
    return { allowed: true, retryAfterSeconds: 0, remaining: policy.maxAttempts };
  }

  if (bucket.attempts >= policy.maxAttempts) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.windowEndsAt - now) / 1000)),
      remaining: 0,
    };
  }

  return {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: Math.max(0, policy.maxAttempts - bucket.attempts),
  };
}

async function reserveBucket(db: D1Database, policy: RateLimitPolicy, rawKey: string, now: number) {
  const key = await bucketStorageKey(policy.scope, rawKey);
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
      .bind(
        key,
        now,
        now + policy.windowSeconds * 1000,
        policy.maxAttempts,
        now + policy.lockoutSeconds * 1000,
      ),
    bucketQuery(db, key),
  ]);
  return { applied: written?.meta.changes === 1, bucket: selected?.results[0] ?? null };
}

/**
 * Reserva uma tentativa antes de conferir a senha ou o código. Conferir primeiro e só
 * registrar a falha depois deixa pedidos simultâneos passarem todos pelo limite.
 * Quem acerta devolve a reserva com `releaseRateLimit` (ou zera a conta com `clearRateLimit`).
 */
export async function consumeRateLimit(
  db: D1Database,
  policy: RateLimitPolicy,
  rawKey: string,
  now = Date.now(),
): Promise<RateLimitCheckResult> {
  const { applied, bucket } = await reserveBucket(db, policy, rawKey, now);
  return applied && bucket
    ? {
        allowed: true,
        retryAfterSeconds: 0,
        remaining: Math.max(0, policy.maxAttempts - bucket.attempts),
      }
    : bucketStatus(bucket, policy, now);
}

/** Devolve uma tentativa reservada que deu certo, desfazendo o bloqueio que ela tenha criado. */
export async function releaseRateLimit(db: D1Database, policy: RateLimitPolicy, rawKey: string) {
  const key = await bucketStorageKey(policy.scope, rawKey);
  await db.batch([
    db
      .prepare(`UPDATE auth_rate_limits SET attempts=MAX(attempts-1,0),
        locked_until=CASE WHEN attempts-1<?2 THEN 0 ELSE locked_until END WHERE bucket_key=?1`)
      .bind(key, policy.maxAttempts),
    db.prepare('DELETE FROM auth_rate_limits WHERE bucket_key=?1 AND attempts=0').bind(key),
  ]);
}

export async function clearRateLimit(db: D1Database, policy: RateLimitPolicy, rawKey: string) {
  const key = await bucketStorageKey(policy.scope, rawKey);
  await db.prepare('DELETE FROM auth_rate_limits WHERE bucket_key=?1').bind(key).run();
}

export function purgeExpiredAuthRateLimits(db: D1Database, now: number) {
  return db.prepare('DELETE FROM auth_rate_limits WHERE expires_at<=?1').bind(now).run();
}

export function tooManyRequestsResponse(message: string, retryAfterSeconds: number): Response {
  const retryAfter = Math.max(1, Math.ceil(retryAfterSeconds));
  return jsonResponse(
    { error: message, code: 'RATE_LIMITED', retryAfterSeconds: retryAfter },
    429,
    { 'Retry-After': String(retryAfter) },
  );
}
