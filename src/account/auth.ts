// Módulo de Autenticação, Sessões e Criptografia de Tokens (Web Crypto API / Cloudflare Workers)
import { timingSafeEqual } from '../shared/http';
import type { Env } from '../shared/types';
import { logError } from '../shared/log';

export interface SessionUser {
  userId: number;
  userSlug?: string;
  tenantId?: string;
  activeWorkspaceSlug?: string;
  teamId?: string;
  email: string;
  name: string;
  role?: string;
  sessionVersion?: number;
}

const PBKDF2_ITERATIONS = 100_000;
const ENCRYPTED_TOKEN_PREFIX = 'enc:v1:';

let loggedMissingAuthSecret = false;
let loggedMissingTokenKey = false;

function logMissingAuthSecret(context: string): void {
  if (!loggedMissingAuthSecret) {
    loggedMissingAuthSecret = true;
    // Corrija com: npx wrangler secret put AUTH_SECRET
    logError('AUTH_SECRET_MISSING', { details: { context } });
  }
}

function logMissingTokenEncryptionKey(context: string): void {
  if (!loggedMissingTokenKey) {
    loggedMissingTokenKey = true;
    // Corrija com: npx wrangler secret put TOKEN_ENCRYPTION_KEY
    logError('TOKEN_ENCRYPTION_KEY_MISSING', { details: { context } });
  }
}

export function hasAuthSecret(secret?: string): boolean {
  return Boolean(secret?.trim());
}

export function requireAuthSecret(secret?: string): string {
  const trimmed = secret?.trim();
  if (trimmed) return trimmed;
  logMissingAuthSecret('session');
  throw new Error('AUTH_SECRET_MISSING');
}

function resolveTokenEncryptionSecret(env: Pick<Env, 'TOKEN_ENCRYPTION_KEY'>): string | null {
  return env.TOKEN_ENCRYPTION_KEY?.trim() || null;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    out[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str: string): Uint8Array | null {
  try {
    const base64 = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
    const binary = atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export async function hashPassword(password: string): Promise<string> {
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    baseKey,
    256,
  );
  return `pbkdf2_v1:${PBKDF2_ITERATIONS}:${bytesToHex(saltBytes)}:${bytesToHex(new Uint8Array(derived))}`;
}

export async function verifyPassword(password: string, expectedHash: string): Promise<boolean> {
  if (!expectedHash?.startsWith('pbkdf2_v1:')) return false;

  const parts = expectedHash.split(':');
  if (parts.length !== 4) return false;
  const [, iterPart, saltPart, expectedHex] = parts;
  if (!iterPart || !saltPart || !expectedHex) return false;
  const iterations = Number(iterPart);
  const salt = hexToBytes(saltPart);
  if (!Number.isSafeInteger(iterations) || iterations <= 0 || !salt) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    key,
    256,
  );
  return timingSafeEqual(bytesToHex(new Uint8Array(derived)), expectedHex);
}

async function getHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

export async function hashAuthSecret(
  secret: string,
  scope: string,
  value: string,
): Promise<string> {
  const key = await getHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${scope}:${value}`));
  return bytesToHex(new Uint8Array(sig));
}

export async function createSessionToken(user: SessionUser, secret?: string): Promise<string> {
  const effectiveSecret = requireAuthSecret(secret);
  const expiresAt = Date.now() + 1000 * 60 * 60 * 24 * 7; // 7 dias
  const { sessionVersion, ...rest } = user;
  const sv =
    typeof sessionVersion === 'number' &&
    Number.isSafeInteger(sessionVersion) &&
    sessionVersion >= 1
      ? sessionVersion
      : 1;
  const payload = JSON.stringify({ ...rest, sv, exp: expiresAt });
  const payloadB64 = bytesToBase64Url(new TextEncoder().encode(payload));

  const key = await getHmacKey(effectiveSecret);
  const sigBuffer = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64));
  const sigHex = bytesToHex(new Uint8Array(sigBuffer));

  return `${payloadB64}.${sigHex}`;
}

export async function verifySessionToken(
  token: string,
  secret?: string,
): Promise<SessionUser | null> {
  try {
    const effectiveSecret = secret?.trim();
    if (!effectiveSecret) {
      logMissingAuthSecret('verify');
      return null;
    }

    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payloadB64, sigHex] = parts;
    if (!payloadB64 || !sigHex) return null;
    const sigBytes = hexToBytes(sigHex);
    if (!sigBytes) return null;

    const key = await getHmacKey(effectiveSecret);
    const validSig = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes as BufferSource,
      new TextEncoder().encode(payloadB64),
    );
    if (!validSig) return null;

    let payloadJson: string;
    const urlDecoded = base64UrlToBytes(payloadB64);
    if (urlDecoded) {
      payloadJson = new TextDecoder().decode(urlDecoded);
    } else {
      payloadJson = decodeURIComponent(escape(atob(payloadB64)));
    }
    const data = JSON.parse(payloadJson) as Partial<SessionUser> & { exp?: number; sv?: number };

    if (!data.exp || Date.now() > data.exp) return null;
    if (!data.userId || !data.email || typeof data.name !== 'string') return null;
    if (typeof data.sv !== 'number' || !Number.isSafeInteger(data.sv) || data.sv < 1) return null;

    return {
      userId: data.userId,
      userSlug: data.userSlug,
      tenantId: data.tenantId,
      activeWorkspaceSlug: data.activeWorkspaceSlug,
      teamId: typeof data.teamId === 'string' && data.teamId ? data.teamId : undefined,
      email: data.email,
      name: data.name,
      role: data.role,
      sessionVersion: data.sv,
    };
  } catch {
    return null;
  }
}

export function isSessionVersionValid(
  session: SessionUser,
  user: { session_version?: number | null },
): boolean {
  const expectedVersion =
    typeof user.session_version === 'number' && user.session_version >= 1
      ? user.session_version
      : 1;
  return typeof session.sessionVersion === 'number' && session.sessionVersion === expectedVersion;
}

export async function getSessionFromRequest(
  request: Request,
  secret?: string,
): Promise<SessionUser | null> {
  // 1. Header Authorization: Bearer <token>
  const authHeader = request.headers.get('Authorization');
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const user = await verifySessionToken(token, secret);
    if (user) return user;
  }

  // 2. Cookie "auth_session"
  const cookieHeader = request.headers.get('Cookie');
  if (!cookieHeader) return null;

  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name === 'auth_session') {
      const value = part.slice(eqIdx + 1).trim();
      if (value) return await verifySessionToken(value, secret);
    }
  }

  return null;
}

export function makeSessionCookie(token: string, isSecure = false): string {
  // 7 dias, HttpOnly, SameSite=Lax, Path=/ (+ Secure em HTTPS) — host-only (sem Domain)
  return `auth_session=${token}; Path=/; Max-Age=604800; HttpOnly; SameSite=Lax${isSecure ? '; Secure' : ''}`;
}

export function makeLogoutCookie(isSecure = false): string {
  return `auth_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${isSecure ? '; Secure' : ''}`;
}

// -----------------------------------------------------------------------------
// CRIPTOGRAFIA E RESOLUÇÃO DE ACCESS TOKENS POR NEGÓCIO (MULTI-TENANT)
// -----------------------------------------------------------------------------
async function deriveAesKey(masterSecret: string): Promise<CryptoKey> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(masterSecret));
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptTenantToken(plaintext: string, masterSecret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(masterSecret);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plaintext.trim()),
  );
  return `${ENCRYPTED_TOKEN_PREFIX}${bytesToBase64Url(iv)}:${bytesToBase64Url(new Uint8Array(ciphertext))}`;
}

export async function decryptTenantToken(
  stored: string,
  masterSecret: string,
): Promise<string | null> {
  if (!stored?.startsWith(ENCRYPTED_TOKEN_PREFIX)) {
    return null;
  }
  const rest = stored.slice(ENCRYPTED_TOKEN_PREFIX.length);
  const parts = rest.split(':');
  if (parts.length !== 2) return null;
  const [ivPart, cipherPart] = parts;
  if (!ivPart || !cipherPart) return null;

  const iv = base64UrlToBytes(ivPart);
  const ciphertext = base64UrlToBytes(cipherPart);
  if (!iv || !ciphertext) return null;

  try {
    const key = await deriveAesKey(masterSecret);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource,
    );
    return new TextDecoder().decode(decrypted).trim() || null;
  } catch (err) {
    logError('TENANT_TOKEN_DECRYPT_FAILED', { error: err });
    return null;
  }
}

export async function encryptTenantTokenForEnv(
  plaintext: string,
  env: Pick<Env, 'TOKEN_ENCRYPTION_KEY'>,
): Promise<string> {
  const masterSecret = resolveTokenEncryptionSecret(env);
  if (!masterSecret) {
    logMissingTokenEncryptionKey('encrypt_token');
    throw new Error('TOKEN_ENCRYPTION_KEY_MISSING');
  }
  return encryptTenantToken(plaintext, masterSecret);
}

export function decryptEncryptedTenantTokenForEnv(
  stored: string | null,
  env: Pick<Env, 'TOKEN_ENCRYPTION_KEY'>,
): Promise<string | null> {
  if (!stored || !isEncryptedTenantToken(stored)) return Promise.resolve(null);
  const masterSecret = resolveTokenEncryptionSecret(env);
  if (!masterSecret) {
    logMissingTokenEncryptionKey('decrypt_token');
    return Promise.resolve(null);
  }
  return decryptTenantToken(stored, masterSecret);
}

export function isSuperAdminAuthorized(email: string, role: string, env: Env): boolean {
  if (role !== 'superadmin') return false;
  const allowlistRaw = env.SUPERADMIN_EMAILS?.trim();
  if (!allowlistRaw) return true;
  const allowed = allowlistRaw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (allowed.length === 0) return true;
  return allowed.includes(email.trim().toLowerCase());
}

export function getPrimaryMetaAppSecret(env: Env): string | null {
  const dedicated = env.META_APP_SECRET?.trim();
  if (dedicated) return dedicated;
  const firstFromList = (env.META_APP_SECRETS ?? '')
    .split(',')
    .map((s) => s.trim())
    .find(Boolean);
  return firstFromList || null;
}

export function isEncryptedTenantToken(stored?: string | null): boolean {
  return Boolean(stored?.trim().startsWith(ENCRYPTED_TOKEN_PREFIX));
}

export async function resolveTenantAccessToken(
  account: { access_token_enc: string | null } | null | undefined,
  env: Env,
): Promise<string | null> {
  const raw = account?.access_token_enc?.trim();
  if (raw) {
    if (!raw.startsWith(ENCRYPTED_TOKEN_PREFIX)) {
      logError('TENANT_TOKEN_UNENCRYPTED');
      return null;
    }
    const masterSecret = resolveTokenEncryptionSecret(env);
    if (!masterSecret) {
      logMissingTokenEncryptionKey('resolve_token');
      return null;
    }
    return decryptTenantToken(raw, masterSecret);
  }

  return env.WA_LAB_TOKEN?.trim() || null;
}
