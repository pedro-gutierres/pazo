import type { SupportedChannel } from './types';

export const channelNames: Record<SupportedChannel, string> = {
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
};

/** Telas de um negócio e o pedaço de endereço de cada uma: `/<conta>/<negócio>/<página>`. */
export const WORKSPACE_PAGES = {
  inicio: 'inicio',
  conversas: 'conversas',
  atendimento: 'atendimento',
  conexoes: 'conexoes',
  agenda: 'agenda',
  pedidos: 'pedidos',
  orcamentos: 'orcamentos',
  servicos: 'servicos',
  produtos: 'produtos',
  cardapio: 'cardapio',
  crm: 'funil',
  followup: 'followup',
  tracking: 'trafego',
  pessoas: 'equipe',
  'workspace-settings': 'configuracoes',
} as const;

/** Telas da Conta e o pedaço de endereço de cada uma: `/<conta>/<página>`. */
export const ACCOUNT_PAGES = {
  overview: 'negocios',
  acessos: 'acessos',
  plan: 'plano',
  account: 'conta',
} as const;

export type WorkspaceTab = keyof typeof WORKSPACE_PAGES;
export type AccountTab = keyof typeof ACCOUNT_PAGES;

const BUSINESS_CREATION_PAGE = 'novo-negocio';

/** Nomes de página da Conta: `/<conta>/<nome>` nunca é um negócio. */
export const ACCOUNT_PATH_NAMES: readonly string[] = [
  ...Object.values(ACCOUNT_PAGES),
  BUSINESS_CREATION_PAGE,
];
export const WORKSPACE_PATH_NAMES: readonly string[] = Object.values(WORKSPACE_PAGES);

/** Estado da tela que vai no endereço e sobrevive a recarregar a página. */
export const DASHBOARD_QUERY_KEYS = [
  'canal',
  'conversa',
  'item',
  'regra',
  'foco',
  'secao',
  'voltar',
  'negocio',
] as const;
export type DashboardQuery = Partial<Record<(typeof DASHBOARD_QUERY_KEYS)[number], string>>;

/** Telas divididas por canal: a aba pode vir como `conversas/instagram`. */
const CHANNEL_PAGES: ReadonlySet<string> = new Set(['conversas', 'conexoes', 'atendimento']);

export const isWorkspaceTab = (tab: string): tab is WorkspaceTab =>
  Object.hasOwn(WORKSPACE_PAGES, tab);
export const isAccountTab = (tab: string): tab is AccountTab => Object.hasOwn(ACCOUNT_PAGES, tab);

/** Separa a aba do canal: `conexoes/instagram` vira `conexoes` e `instagram`. */
export function splitTab(tab: string): { page: string; channel?: SupportedChannel } {
  const [page = '', channel, ...rest] = tab.split('/');
  if (channel === undefined) return { page };
  const valid =
    CHANNEL_PAGES.has(page) && !rest.length && (channel === 'whatsapp' || channel === 'instagram');
  return valid ? { page, channel } : { page: '' };
}

export function connectionTab(channel: SupportedChannel) {
  return 'conexoes/' + channel;
}

export function conversationTab(channel: SupportedChannel) {
  return 'conversas/' + channel;
}

function withQuery(path: string, query: DashboardQuery) {
  const params = new URLSearchParams();
  for (const key of DASHBOARD_QUERY_KEYS) if (query[key]) params.set(key, query[key]);
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

/** Endereço de uma tela da Conta. */
export function accountPath(
  userSlug: string | undefined,
  tab: AccountTab = 'overview',
  query: DashboardQuery = {},
) {
  if (!userSlug) return '/home';
  return withQuery(`/${encodeURIComponent(userSlug)}/${ACCOUNT_PAGES[tab]}`, query);
}

/** Endereço de um negócio; sem aba, o painel abre a entrada de quem chega. */
export function workspacePath(
  userSlug: string,
  workspaceSlug: string,
  tab?: string,
  query: DashboardQuery = {},
) {
  const base = `/${encodeURIComponent(userSlug)}/${encodeURIComponent(workspaceSlug)}`;
  const { page, channel } = splitTab(tab ?? '');
  if (!isWorkspaceTab(page)) return base;
  return withQuery(`${base}/${WORKSPACE_PAGES[page]}`, {
    ...(channel ? { canal: channel } : {}),
    ...query,
  });
}

/** Endereço das perguntas de criação de um negócio novo. */
export function businessCreationPath(userSlug: string | undefined) {
  return userSlug ? `/${encodeURIComponent(userSlug)}/${BUSINESS_CREATION_PAGE}` : '/home';
}

export function isBusinessCreationPath(pathname: string) {
  return pathname.split('/').filter(Boolean)[1] === BUSINESS_CREATION_PAGE;
}

/** Aba de um pedaço de endereço (`funil` → `crm`). */
export function tabForPage(pages: Record<string, string>, name: string | undefined) {
  return Object.keys(pages).find((tab) => pages[tab] === name) ?? null;
}

/** Nomes que as abas já tiveram nos endereços com `#`, para os links antigos continuarem abrindo. */
const OLD_HASH_TABS: Record<string, string> = {
  painel: 'atendimento',
  'attendance-base': 'atendimento',
  funis: 'atendimento',
  'atendimento-ia': 'atendimento',
  regras: 'atendimento',
  ativacao: 'atendimento',
  config: 'atendimento',
  'whatsapp-parametros': 'atendimento/whatsapp',
  'funis/whatsapp': 'atendimento/whatsapp',
  'regras/whatsapp': 'atendimento/whatsapp',
  'instagram-parametros': 'atendimento/instagram',
  'funis/instagram': 'atendimento/instagram',
  'regras/instagram': 'atendimento/instagram',
  settings: 'conexoes/whatsapp',
  'whatsapp-conexao': 'conexoes/whatsapp',
  'instagram-conexao': 'conexoes/instagram',
  chat: 'conversas',
  'whatsapp-conversas': 'conversas/whatsapp',
  'instagram-conversas': 'conversas/instagram',
  'agenda/profissionais': 'pessoas',
};

function tabFromHash(hash: string) {
  const name = hash.replace(/^#/, '');
  const tab = (Object.hasOwn(OLD_HASH_TABS, name) ? OLD_HASH_TABS[name] : undefined) ?? name;
  const { page } = splitTab(tab);
  return isWorkspaceTab(page) || isAccountTab(page) ? tab : null;
}

/**
 * Lê a aba e o estado de um endereço do painel. Um `#` antigo reconhecido vale mais que o
 * caminho: o navegador o leva junto quando o servidor redireciona `/dashboard#plan`.
 */
export function readDashboardAddress(address: { pathname: string; search: string; hash: string }): {
  tab: string | null;
  query: DashboardQuery;
} {
  const params = new URLSearchParams(address.search);
  const query: DashboardQuery = {};
  for (const key of DASHBOARD_QUERY_KEYS) {
    const value = params.get(key);
    if (value) query[key] = value;
  }
  // O link antigo só dizia a tela: o resto do endereço é de outra.
  const oldTab = tabFromHash(address.hash);
  if (oldTab) return { tab: oldTab, query: {} };
  const names = address.pathname.split('/').filter(Boolean);
  const tab =
    (names.length === 2 ? tabForPage(ACCOUNT_PAGES, names[1]) : null) ??
    (names.length === 3 ? tabForPage(WORKSPACE_PAGES, names[2]) : null);
  const byChannel = tab && query.canal && splitTab(`${tab}/${query.canal}`).channel;
  return { tab: byChannel ? `${tab}/${byChannel}` : tab, query };
}

/** Entrada padrão dentro de um negócio: Início para quem o vê, Conversas para quem atende. */
export function defaultWorkspaceTab(seesHome: boolean): 'inicio' | 'conversas' {
  return seesHome ? 'inicio' : 'conversas';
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
