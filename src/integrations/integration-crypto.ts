// Criptografia das integrações: reaproveita o envelope enc:v1 do account (ADR 0002) e reúne
// as peças de OAuth (state, PKCE) e de assinatura de avisos (HMAC em tempo constante).
import { decryptEncryptedTenantTokenForEnv, encryptTenantTokenForEnv } from '../account';
import { timingSafeEqual } from '../shared/http';
import type { Env } from '../shared/types';

export type CryptoEnv = Pick<Env, 'TOKEN_ENCRYPTION_KEY'>;

export function encryptSecret(plaintext: string, env: CryptoEnv): Promise<string> {
  return encryptTenantTokenForEnv(plaintext, env);
}

/** Devolve o texto ou `null` quando o valor não é um envelope válido para a chave atual. */
export function decryptSecret(stored: string | null | undefined, env: CryptoEnv) {
  return decryptEncryptedTenantTokenForEnv(stored ?? null, env);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Texto aleatório seguro para URL (`state` e verificador PKCE). */
export function randomUrlToken(bytes = 32): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return bytesToHex(new Uint8Array(digest));
}

/** Desafio PKCE `S256` do verificador (RFC 7636). */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return bytesToBase64Url(new Uint8Array(digest));
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return bytesToHex(new Uint8Array(signature));
}

/** Confere uma assinatura HMAC-SHA256 em hexadecimal em tempo constante. */
export async function verifyHmacSha256Hex(
  secret: string,
  message: string,
  signatureHex: string,
): Promise<boolean> {
  if (!secret || !/^[0-9a-f]{64}$/i.test(signatureHex)) return false;
  return timingSafeEqual(await hmacSha256Hex(secret, message), signatureHex.toLowerCase());
}
