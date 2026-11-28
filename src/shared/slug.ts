// Módulo de geração e resolução de slugs únicos para usuários e workspaces
import type { Tenant } from './types';
import type { UserRecord } from '../db';

const SLUG_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';

export function generateRandomSlug(prefix: string, length = 8): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let result = prefix;
  for (let i = 0; i < length; i++) {
    result += SLUG_CHARS[bytes[i] % SLUG_CHARS.length];
  }
  return result;
}

export function generateUserSlug(): string {
  return generateRandomSlug('u_', 8);
}

export function generateWorkspaceSlug(): string {
  return generateRandomSlug('ws_', 8);
}

export function isUserSlug(str: string): boolean {
  return /^u_[a-z0-9]{4,16}$/.test(str);
}

export function isWorkspaceSlug(str: string): boolean {
  return /^ws_[a-z0-9]{4,16}$/.test(str);
}

export async function getUserBySlug(db: D1Database, slug: string): Promise<UserRecord | null> {
  if (!slug) return null;
  return db
    .prepare('SELECT * FROM users WHERE slug = ?1')
    .bind(slug.toLowerCase())
    .first<UserRecord>();
}

export async function getWorkspaceBySlug(db: D1Database, slug: string): Promise<Tenant | null> {
  if (!slug) return null;
  return db
    .prepare('SELECT * FROM tenants WHERE slug = ?1')
    .bind(slug.toLowerCase())
    .first<Tenant>();
}
