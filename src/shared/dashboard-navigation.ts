import type { SupportedChannel } from './types';

export const channelNames: Record<SupportedChannel, string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
};
export function connectionTab(channel: SupportedChannel) {
  return 'conexoes/' + channel;
}

export function conversationTab(channel: SupportedChannel) {
  return channel === 'instagram' ? 'conversas/instagram' : 'conversas';
}

export function accountOverviewPath(userSlug: string | undefined) {
  return userSlug ? `/${encodeURIComponent(userSlug)}/dashboard` : '/home';
}

/** Endereço das perguntas de criação de um negócio novo. */
export function businessCreationPath(userSlug: string | undefined) {
  return userSlug ? `/${encodeURIComponent(userSlug)}/novo-negocio` : '/home';
}

export function isBusinessCreationPath(pathname: string) {
  return /^\/[^/]+\/novo-negocio\/?$/.test(pathname);
}

const retiredParameterTabs = new Set([
  'config',
  'whatsapp-parametros',
  'instagram-parametros',
  'funis/whatsapp',
  'funis/instagram',
  'regras/whatsapp',
  'regras/instagram',
]);

export function isRetiredParameterTab(tab: string) {
  return retiredParameterTabs.has(tab);
}

export function canonicalDashboardTab(tab: string) {
  switch (tab) {
    case 'painel':
    case 'attendance-base':
    case 'funis':
    case 'atendimento-ia':
    case 'regras':
    case 'ativacao':
      return 'atendimento';
    case 'settings':
    case 'whatsapp-conexao':
      return 'conexoes/whatsapp';
    case 'instagram-conexao':
      return 'conexoes/instagram';
    case 'agenda/profissionais':
      return 'pessoas';
    default:
      return tab;
  }
}

/** Entrada padrão dentro de um negócio: Início para gestão, Conversas para atendente. */
export function defaultWorkspaceTab(canManage: boolean): 'inicio' | 'conversas' {
  return canManage ? 'inicio' : 'conversas';
}

export type WorkspaceDestinationInput = {
  canManage: boolean;
  /** Destino explícito (ex.: atalho de pendência ou URL). Ausente em entrada genérica/seletor. */
  requestedTab?: string | null;
  /** Abas autorizadas para o usuário no negócio alvo. */
  allowedTabs?: ReadonlySet<string> | null;
};

/**
 * Resolve o destino seguro dentro de um negócio.
 * Troca pelo seletor é entrada genérica (sem destino), levando à entrada do papel.
 * Atalho explícito preserva apenas aba e seção autorizadas; sem acesso, cai na entrada segura.
 */
export function resolveWorkspaceDestination(input: WorkspaceDestinationInput): string {
  const fallback = defaultWorkspaceTab(input.canManage);
  const raw = input.requestedTab?.replace(/^#/, '').trim() ?? '';
  if (!raw) return fallback;
  const canonical = canonicalDashboardTab(raw);
  if (!canonical || isRetiredParameterTab(canonical)) return fallback;
  if (input.allowedTabs) {
    const base = canonical.split('/')[0] ?? canonical;
    if (!input.allowedTabs.has(canonical) && !input.allowedTabs.has(base)) return fallback;
  }
  return canonical;
}

/** Normaliza texto para busca sem distinção de caixa nem acentos. */
export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Identificador curto estável derivado do slug para diferenciar homônimos na carteira e seletor. */
export function workspaceShortId(slug: string): string {
  const clean = slug.replace(/^ws[_-]?/i, '').replace(/[^a-zA-Z0-9]/g, '');
  if (!clean) return slug.slice(0, 6).toLowerCase();
  return clean.slice(0, 6).toLowerCase();
}

/** Conjunto de nomes normalizados que aparecem mais de uma vez na lista de negócios. */
export function duplicateWorkspaceNames(items: ReadonlyArray<{ name: string }>): Set<string> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = normalizeSearchText(item.name);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const duplicates = new Set<string>();
  for (const [key, count] of counts) {
    if (count > 1) duplicates.add(key);
  }
  return duplicates;
}
