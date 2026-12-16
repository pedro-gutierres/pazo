import {
  accountPath,
  DASHBOARD_QUERY_KEYS,
  type DashboardQuery,
  isAccountTab,
  isBusinessCreationPath,
  isWorkspaceTab,
  readDashboardAddress,
  splitTab,
  tabForPage,
  WORKSPACE_PAGES,
  workspacePath,
} from '../../shared/dashboard-navigation';
import { dashboardContext } from './context';
import { type ChatChannel, currentUser } from './state';

// A barra de endereço do painel: cada tela tem um caminho e o que está aberto nela vai em
// parâmetros (`?canal=`, `?conversa=`…), para recarregar, voltar e compartilhar funcionarem.

export type NavigationOptions = {
  conversationId?: string;
  focus?: string;
  itemId?: string;
  section?: string;
  returnTo?: string;
  ruleId?: string;
  returnChannel?: ChatChannel;
  businessId?: string;
  /** Troca o endereço atual em vez de criar um passo no botão Voltar. */
  replace?: boolean;
  // Gestos de agora, que não fazem sentido depois de recarregar: ficam fora do endereço.
  duplicateRuleId?: string;
  createRule?: boolean;
  createCatalogItem?: boolean;
  prefillOffer?: {
    suggestionKey: string;
    name: string;
    category?: string;
    duration?: string;
    returnAfterDays?: number;
  };
  returnToRule?: boolean;
  servicePricing?: 'paid' | 'free';
  resumeCatalog?: boolean;
};

function queryFromOptions(options: NavigationOptions): DashboardQuery {
  const returnTo = options.returnTo as keyof typeof WORKSPACE_PAGES | undefined;
  return {
    conversa: options.conversationId,
    item: options.itemId,
    regra: options.ruleId,
    foco: options.focus,
    secao: options.section,
    voltar: returnTo && WORKSPACE_PAGES[returnTo],
    negocio: options.businessId,
  };
}

/** Endereço de uma tela do negócio aberto ou da Conta; vazio enquanto a conta não é conhecida. */
export function dashboardHref(tab: string, query: DashboardQuery = {}) {
  const userSlug = dashboardContext.userSlug || currentUser.value?.slug;
  if (!userSlug) return '';
  if (isAccountTab(tab)) return accountPath(userSlug, tab, query);
  const workspace = dashboardContext.workspaceSlug;
  return workspace ? workspacePath(userSlug, workspace, tab, query) : '';
}

/** Diz se o endereço é de uma tela do negócio que está aberto (ou da Conta, fora de um negócio). */
export function isOpenArea(pathname: string, tab: string) {
  const workspace = dashboardContext.workspaceSlug;
  const { page } = splitTab(tab);
  if (!workspace) return isAccountTab(page) && dashboardHref(page) === pathname;
  return isWorkspaceTab(page) && dashboardHref(page) === pathname;
}

/** A aba e o estado que um endereço pede; sem dizer qual, o que está na barra. */
export function requestedLocation(
  address: { pathname: string; search: string; hash: string } = location,
): { tab: string | null; options: NavigationOptions } {
  const { tab, query } = readDashboardAddress(address);
  return {
    tab,
    options: {
      conversationId: query.conversa,
      itemId: query.item,
      ruleId: query.regra,
      focus: query.foco,
      section: query.secao,
      returnTo: tabForPage(WORKSPACE_PAGES, query.voltar) ?? undefined,
      businessId: query.negocio,
    },
  };
}

/** Último endereço que o painel mostrou, para saber se o Voltar mudou alguma coisa. */
let shown = '';

const currentAddress = () => location.pathname + location.search + location.hash;

export function addressChanged() {
  return currentAddress() !== shown;
}

/** Endereço da tela que está aberta por baixo, mesmo com as perguntas de criação na barra. */
export function shownAddress() {
  return shown;
}

/** Devolve à barra o endereço da tela aberta, quando a pessoa desiste de sair dela. */
export function restoreAddress() {
  if (shown && addressChanged()) history.pushState(null, '', shown);
}

/** Mostra na barra a tela que abriu. */
export function showAddress(tab: string, options: NavigationOptions = {}) {
  let href = dashboardHref(tab, queryFromOptions(options));
  if (href && options.replace && location.search) {
    // Na entrada, o que não é estado da tela (volta da Stripe, resultado de conexão) fica para
    // a tela ler e tirar.
    const url = new URL(href, location.href);
    for (const [key, value] of new URLSearchParams(location.search))
      if (!(DASHBOARD_QUERY_KEYS as readonly string[]).includes(key))
        url.searchParams.append(key, value);
    href = url.pathname + url.search;
  }
  // As perguntas de criação têm endereço próprio e ficam por cima da tela que abriu.
  if (options.replace && isBusinessCreationPath(location.pathname)) {
    shown = href;
    return;
  }
  if (href && href !== currentAddress()) {
    if (options.replace) history.replaceState(null, '', href);
    else history.pushState(null, '', href);
  }
  shown = currentAddress();
}

/** Atualiza o estado da tela aberta no endereço, sem navegar; `undefined` tira o parâmetro. */
export function updateAddress(query: DashboardQuery) {
  if (isBusinessCreationPath(location.pathname)) return;
  const params = new URLSearchParams(location.search);
  for (const [key, value] of Object.entries(query)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  const search = params.toString();
  const href = location.pathname + (search ? '?' + search : '') + location.hash;
  if (href !== currentAddress()) history.replaceState(null, '', href);
  shown = currentAddress();
}
