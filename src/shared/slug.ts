// Módulo de geração e validação de slugs únicos para usuários e workspaces
import { ACCOUNT_PATH_NAMES } from './dashboard-navigation';

/** Nomes que são páginas da Conta em `/<conta>/<nome>` e por isso não podem ser um negócio. */
const RESERVED_WORKSPACE_SLUGS: ReadonlySet<string> = new Set([
  ...ACCOUNT_PATH_NAMES,
  'dashboard',
  'home',
]);

export function isReservedWorkspaceSlug(slug: string): boolean {
  return RESERVED_WORKSPACE_SLUGS.has(slug.toLowerCase());
}

const SLUG_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';

export function generateRandomSlug(prefix: string, length = 8): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let result = prefix;
  for (const byte of bytes) {
    result += SLUG_CHARS[byte % SLUG_CHARS.length] ?? '';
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
