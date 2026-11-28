// Regras de derivação e validação de subdomínios dinâmicos de equipe (<slug>.pazo.dev).

export const RESERVED_TEAM_SLUGS = new Set([
  'www',
  'www2',
  'send',
  'rsend',
  'app',
  'api',
  'admin',
  'mail',
  'email',
  'smtp',
  'imap',
  'pop',
  'mx',
  'ns1',
  'ns2',
  'dns',
  'cdn',
  'static',
  'assets',
  'media',
  'files',
  'uploads',
  'auth',
  'login',
  'logout',
  'signin',
  'signup',
  'register',
  'cadastro',
  'oauth',
  'sso',
  'webhook',
  'webhooks',
  'status',
  'health',
  'docs',
  'doc',
  'help',
  'support',
  'suporte',
  'blog',
  'dev',
  'staging',
  'stage',
  'test',
  'testing',
  'sandbox',
  'beta',
  'alpha',
  'preview',
  'demo',
  'pazo',
  'equipe',
  'equipes',
  'team',
  'teams',
  'billing',
  'pay',
  'payment',
  'payments',
  'checkout',
  'stripe',
  'paddle',
  'meta',
  'whatsapp',
  'instagram',
  'facebook',
  'dashboard',
  'painel',
  'inbox',
  'portal',
  'panel',
  'account',
  'conta',
  'accounts',
  'localhost',
  'root',
  'system',
  'internal',
  'security',
  'seguranca',
  'privacy',
  'privacidade',
  'terms',
  'termos',
  'legal',
  'ftp',
  'vpn',
  'proxy',
  'ws',
  'wss',
  'shop',
  'store',
  'loja',
  'crm',
  'agenda',
  'bot',
  'ai',
  'ia',
  'convite',
  'invite',
]);

const TEAM_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

export function slugifyTeamName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

export function validateTeamSlug(
  raw: string,
): { valid: true; slug: string } | { valid: false; slug: string; error: string } {
  const slug = raw.trim().toLowerCase();
  if (!slug || slug.length < 3) {
    return { valid: false, slug, error: 'O subdomínio deve ter pelo menos 3 caracteres.' };
  }
  if (slug.length > 40) {
    return { valid: false, slug, error: 'O subdomínio pode ter no máximo 40 caracteres.' };
  }
  if (slug.includes('.')) {
    return { valid: false, slug, error: 'O subdomínio não pode conter pontos.' };
  }
  if (slug.includes('--')) {
    return { valid: false, slug, error: 'O subdomínio não pode conter hífens consecutivos.' };
  }
  if (!TEAM_SLUG_PATTERN.test(slug)) {
    return {
      valid: false,
      slug,
      error: 'Use apenas letras minúsculas, números e hífen (sem começar ou terminar com hífen).',
    };
  }
  if (RESERVED_TEAM_SLUGS.has(slug)) {
    return {
      valid: false,
      slug,
      error: 'Este endereço é reservado pela plataforma. Escolha outro.',
    };
  }
  return { valid: true, slug };
}
