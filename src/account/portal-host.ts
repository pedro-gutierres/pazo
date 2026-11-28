// Resolução do contexto de domínio por requisição: domínio principal (titular) vs subdomínio da equipe.
import type { AccountTeamRecord, Env } from '../shared/types';

export type RequestPortalContext =
  | { kind: 'main'; baseDomain: string }
  | { kind: 'team'; baseDomain: string; team: AccountTeamRecord }
  | { kind: 'unknown_subdomain'; baseDomain: string; slug: string };

export function resolveBaseDomain(env: Pick<Env, 'APP_BASE_DOMAIN'>): string {
  return (
    (env.APP_BASE_DOMAIN || 'pazo.dev')
      .trim()
      .toLowerCase()
      .replace(/^\.+|\.+$/g, '') || 'pazo.dev'
  );
}

export function extractPortalSubdomain(hostname: string, baseDomain: string): string | null {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (
    !host ||
    host === baseDomain ||
    host === `www.${baseDomain}` ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1'
  ) {
    return null;
  }
  if (host.endsWith('.workers.dev')) return null;

  const baseSuffix = `.${baseDomain}`;
  if (host.endsWith(baseSuffix)) {
    const label = host.slice(0, -baseSuffix.length);
    if (!label || label === 'www') return null;
    return label;
  }

  if (host.endsWith('.localhost')) {
    const label = host.slice(0, -'.localhost'.length);
    return label || null;
  }

  return null;
}

export async function resolvePortalHost(
  url: URL,
  db: D1Database,
  env: Pick<Env, 'APP_BASE_DOMAIN'>,
): Promise<RequestPortalContext> {
  const baseDomain = resolveBaseDomain(env);
  const slug = extractPortalSubdomain(url.hostname, baseDomain);
  if (!slug) {
    return { kind: 'main', baseDomain };
  }
  if (slug.includes('.') || slug.length < 3 || slug.length > 40) {
    return { kind: 'unknown_subdomain', baseDomain, slug };
  }
  const team = await db
    .prepare(
      'SELECT id, owner_user_id, name, slug, created_at, updated_at FROM account_teams WHERE slug = ?1',
    )
    .bind(slug)
    .first<AccountTeamRecord>();
  if (!team) {
    return { kind: 'unknown_subdomain', baseDomain, slug };
  }
  return { kind: 'team', baseDomain, team };
}

export function teamPortalOrigin(
  url: URL,
  env: Pick<Env, 'APP_BASE_DOMAIN'>,
  slug: string,
): string {
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return `${url.protocol}//${slug}.localhost${url.port ? `:${url.port}` : ''}`;
  }
  const baseDomain = resolveBaseDomain(env);
  return `https://${slug}.${baseDomain}`;
}

export function mainPortalOrigin(url: URL, env: Pick<Env, 'APP_BASE_DOMAIN'>): string {
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return `${url.protocol}//localhost${url.port ? `:${url.port}` : ''}`;
  }
  const baseDomain = resolveBaseDomain(env);
  return `https://${baseDomain}`;
}
