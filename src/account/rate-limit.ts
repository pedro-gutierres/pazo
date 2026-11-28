// Rate limiting e proteção contra força bruta em autenticação via Cloudflare KV (AUTH_LIMITS).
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

export interface RateLimitRecordResult {
  locked: boolean;
  retryAfterSeconds: number;
  attempts: number;
}

interface RateLimitBucket {
  attempts: number;
  windowEndsAt: number;
  lockedUntil?: number;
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

async function readBucket(kv: KVNamespace, storageKey: string): Promise<RateLimitBucket | null> {
  const raw = await kv.get(storageKey);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<RateLimitBucket>;
    if (typeof parsed.attempts !== 'number' || typeof parsed.windowEndsAt !== 'number') {
      return null;
    }
    return {
      attempts: parsed.attempts,
      windowEndsAt: parsed.windowEndsAt,
      lockedUntil: typeof parsed.lockedUntil === 'number' ? parsed.lockedUntil : undefined,
    };
  } catch {
    return null;
  }
}

function computeExpirationTtl(targetEpochMs: number, now: number): number {
  const remainingSeconds = Math.ceil((targetEpochMs - now) / 1000);
  // Cloudflare KV exige expirationTtl >= 60 segundos.
  return Math.max(60, remainingSeconds + 30);
}

export async function checkRateLimit(
  kv: KVNamespace | undefined,
  policy: RateLimitPolicy,
  rawKey: string,
  now = Date.now(),
): Promise<RateLimitCheckResult> {
  if (!kv) {
    return { allowed: true, retryAfterSeconds: 0, remaining: policy.maxAttempts };
  }
  const storageKey = await bucketStorageKey(policy.scope, rawKey);
  const bucket = await readBucket(kv, storageKey);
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

export async function recordRateLimitHit(
  kv: KVNamespace | undefined,
  policy: RateLimitPolicy,
  rawKey: string,
  now = Date.now(),
): Promise<RateLimitRecordResult> {
  if (!kv) {
    return { locked: false, retryAfterSeconds: 0, attempts: 0 };
  }
  const storageKey = await bucketStorageKey(policy.scope, rawKey);
  const current = await readBucket(kv, storageKey);

  const windowActive = Boolean(current && current.windowEndsAt > now);
  const attempts = windowActive ? current!.attempts + 1 : 1;
  const windowEndsAt = windowActive ? current!.windowEndsAt : now + policy.windowSeconds * 1000;
  const locked = attempts >= policy.maxAttempts;
  const lockedUntil = locked ? now + policy.lockoutSeconds * 1000 : undefined;

  const next: RateLimitBucket = {
    attempts,
    windowEndsAt,
    ...(lockedUntil ? { lockedUntil } : {}),
  };

  const targetExpiry = Math.max(windowEndsAt, lockedUntil ?? 0);
  await kv.put(storageKey, JSON.stringify(next), {
    expirationTtl: computeExpirationTtl(targetExpiry, now),
  });

  return {
    locked,
    retryAfterSeconds: locked ? policy.lockoutSeconds : 0,
    attempts,
  };
}

export async function consumeRateLimit(
  kv: KVNamespace | undefined,
  policy: RateLimitPolicy,
  rawKey: string,
  now = Date.now(),
): Promise<RateLimitCheckResult> {
  const status = await checkRateLimit(kv, policy, rawKey, now);
  if (!status.allowed) return status;
  const recorded = await recordRateLimitHit(kv, policy, rawKey, now);
  return {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: Math.max(0, policy.maxAttempts - recorded.attempts),
  };
}

export async function clearRateLimit(
  kv: KVNamespace | undefined,
  policy: RateLimitPolicy,
  rawKey: string,
): Promise<void> {
  if (!kv) return;
  const storageKey = await bucketStorageKey(policy.scope, rawKey);
  await kv.delete(storageKey);
}

export function tooManyRequestsResponse(message: string, retryAfterSeconds: number): Response {
  const retryAfter = Math.max(1, Math.ceil(retryAfterSeconds));
  return jsonResponse(
    { error: message, code: 'RATE_LIMITED', retryAfterSeconds: retryAfter },
    429,
    { 'Retry-After': String(retryAfter) },
  );
}
