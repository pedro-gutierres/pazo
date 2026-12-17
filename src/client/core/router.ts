import { teamEntryTab } from '../../shared/team-roles';
import { effect } from '@preact/signals';
import { dashboardMounts } from '../dashboard/mounts';
import {
  focusAttendanceSimulation,
  mountAttendanceSimulation,
  pauseAttendanceSimulation,
} from '../simulation/simulation-hooks';
import { loadBusinessConfig } from '../business/business-page';
import { loadAttendanceProfiles } from '../attendance/attendance-profiles-state';
import { loadRuleChannels } from '../attendance/attendance-channel-form';
import {
  loadOnboarding,
  selectAttendanceChannel,
  leaveAttendancePage,
} from '../onboarding/onboarding-page';
import { refresh as refreshControls, close as closeControls } from '../ui/ui';
import { dashboardContext } from './context';
import {
  accountPath,
  type AccountTab,
  conversationTab,
  defaultWorkspaceTab,
  isAccountTab,
  isBusinessCreationPath,
  splitTab,
} from '../../shared/dashboard-navigation';
import {
  addressChanged,
  isOpenArea,
  type NavigationOptions,
  requestedLocation,
  restoreAddress,
  showAddress,
  updateAddress,
} from './dashboard-location';
import {
  businessVerticals,
  OFFER_PAGE_TABS,
  offerPageVocabulary,
  presetOfferPage,
  type OfferPage,
} from '../../shared/business-presets';
import { isVerticalId, type GrowthAddonId, type VerticalId } from '../../shared/vertical-contract';
import {
  type ChatChannel,
  activeChannel,
  activeConversationId,
  attendanceChannel,
  bumpScreenRevision,
  currentUser,
  currentAccess,
  sidebarPage,
  usesBusinessAttendance,
  viewOnly,
} from './state';
import { confirmPendingEdits, hasPendingEdits, pendingEditPrompt } from './pending-edits';
import { stopPolling } from './polling';
import { agendaHooks } from './agenda-hooks';
import { chatHooks } from './chat-hooks';
import { loadScreen } from './screens';
import { isWorkspaceSelected, followupAvailable, closeWorkspaceDropdown } from './workspaces';
import { syncWorkspaceGatingUI } from './workspace-permissions';
import { showToast } from './feedback';
import { closeVerticalMenu } from './navigation';
import { closeHeaderMenus } from './header-state';

type ScreenEntry = {
  channel: ChatChannel | undefined;
  options: NavigationOptions | undefined;
  previousView: string | undefined;
  focusField: () => void;
  load: (options?: NavigationOptions) => Promise<void>;
};

type DashboardScreen = {
  title: string;
  view: string;
  managerOnly?: boolean;
  requiredAddon?: GrowthAddonId | VerticalId;
  permitted?: () => boolean;
  deniedMessage?: string;
  loadModule?: () => Promise<unknown>;
  enter?: (entry: ScreenEntry) => void | Promise<void>;
};

function hasActiveAddon(addon: GrowthAddonId | VerticalId): boolean {
  const access = currentAccess.value;
  if (!access) return false;
  if (isVerticalId(addon)) return businessVerticals(access).includes(addon);
  if (access.addons?.includes(addon)) return true;
  if (addon === 'crm' || addon === 'tracking') return access.modules?.[addon] === true;
  return false;
}

const enterAndFocus = ({ load, focusField }: ScreenEntry) => {
  void load().then(focusField);
};

const enterCatalog = ({ load, options, focusField }: ScreenEntry) => {
  void load(options).then(focusField);
};

const loadCatalog = () => import('../catalog/catalog-page');

/** Página de oferta: só existe nos negócios cujo modelo tem essa página. */
function offerScreen(page: OfferPage, title: string): DashboardScreen {
  return {
    title,
    view: 'viewOffers',
    managerOnly: true,
    permitted: () => {
      const access = currentAccess.value;
      return !access || Boolean(presetOfferPage(access.preset_id, page));
    },
    loadModule: loadCatalog,
    enter: enterCatalog,
  };
}
const loadSettings = () => import('../business/settings-page');
/** Depois de abrir: leva ao teste como cliente quando foi ele que pediram, ou ao campo pedido. */
const focusAttendance = ({ options, focusField }: ScreenEntry) => {
  if (document.body.dataset.view !== 'atendimento') return;
  if (options?.section === 'simulation') void focusAttendanceSimulation();
  else focusField();
};

const dashboardScreens: Record<string, DashboardScreen> = {
  plan: {
    title: 'Plano e cobrança',
    view: 'viewPlan',
    permitted: () => !isTeamPortal(),
  },
  overview: {
    title: 'Meus negócios',
    view: 'viewOverview',
    loadModule: () => import('../overview/overview-page'),
  },
  acessos: {
    title: 'Pessoas e acessos',
    view: 'viewTeam',
    permitted: () => !isTeamPortal(),
    loadModule: () => import('../team/team-page'),
  },
  inicio: {
    title: 'Início',
    view: 'viewHome',
    permitted: seesHome,
    loadModule: () => import('../home/home-page'),
  },
  conversas: {
    title: 'Conversas',
    view: 'viewChat',
    enter: ({ channel, options }) => {
      if (!channel) return;
      if (conversationChannel) conversationChannel.value = channel;
      return chatHooks.openChannel(channel, options?.conversationId);
    },
  },
  agenda: {
    title: 'Agenda',
    view: 'viewAgenda',
    requiredAddon: 'agenda',
    enter: ({ focusField }) => {
      const config = currentUser.value?.canManageWorkspace ? loadBusinessConfig() : undefined;
      void Promise.resolve(config).then(() => agendaHooks.loadProfessionals());
      void agendaHooks.loadAppointments();
      focusField();
    },
  },
  pedidos: {
    title: 'Pedidos',
    view: 'viewOrders',
    requiredAddon: 'orders',
    loadModule: () => import('../verticals/orders/orders-page'),
    enter: enterAndFocus,
  },
  orcamentos: {
    title: 'Orçamentos',
    view: 'viewQuotes',
    requiredAddon: 'quotes',
    loadModule: () => import('../verticals/quotes/quotes-page'),
    enter: enterAndFocus,
  },
  pessoas: {
    title: 'Equipe',
    view: 'viewPeople',
    managerOnly: true,
    enter: enterAndFocus,
  },
  crm: {
    title: 'Funil',
    view: 'viewCrm',
    requiredAddon: 'crm',
    loadModule: () => import('../crm/crm-page'),
  },
  followup: {
    title: 'Follow-up',
    view: 'viewFollowup',
    managerOnly: true,
    permitted: followupAvailable,
    deniedMessage: 'Você não tem acesso ao Follow-up deste negócio.',
    loadModule: () => import('../crm/followup-page'),
  },
  tracking: {
    title: 'Tráfego',
    view: 'viewTracking',
    managerOnly: true,
    requiredAddon: 'tracking',
    loadModule: () => import('../tracking/tracking-page'),
  },
  conexoes: {
    title: 'Conexões',
    view: 'viewConnections',
    managerOnly: true,
    loadModule: () => import('../channels/connections-page'),
    enter: ({ channel, load, focusField }) => {
      void load({ channel: channel ?? null } as NavigationOptions).then(focusField);
    },
  },
  account: { title: 'Meus dados', view: 'viewAccount', loadModule: loadSettings },
  'workspace-settings': {
    title: 'Configurações',
    view: 'viewWorkspaceSettings',
    managerOnly: true,
    loadModule: loadSettings,
    enter: enterAndFocus,
  },
  atendimento: {
    title: 'Atendimento',
    view: 'viewAttendance',
    managerOnly: true,
    enter: (entry) => {
      const { channel, options, previousView } = entry;
      if (channel) selectAttendanceChannel(channel);
      const businessAttendance = usesBusinessAttendance();
      if (businessAttendance) {
        const simulation = import('../simulation/simulation-page').then(() =>
          mountAttendanceSimulation('activation'),
        );
        void loadOnboarding()
          .then(() => Promise.all([loadRuleChannels(true), loadAttendanceProfiles(), simulation]))
          .then(() => focusAttendance(entry));
        return;
      }
      const rulesLoaded = loadScreen('regras', options, () => import('../rules/rules-page')).then(
        () => mountAttendanceSimulation('rules'),
      );
      void loadOnboarding()
        .then(() =>
          Promise.all([
            rulesLoaded,
            loadAttendanceProfiles(),
            previousView !== 'atendimento' ? loadRuleChannels(false) : undefined,
          ]),
        )
        .then(() => focusAttendance(entry));
    },
  },
  servicos: offerScreen('services', 'Serviços'),
  produtos: offerScreen('products', 'Produtos'),
  cardapio: offerScreen('menu', 'Cardápio'),
};

/** Canal de uma tela quando o endereço não diz: o que já estava aberto ou um que esteja conectado. */
function defaultChannel(current: ChatChannel): ChatChannel {
  const channels = currentAccess.value?.channels;
  if (!channels || channels[current]?.connected) return current;
  const other = current === 'whatsapp' ? 'instagram' : 'whatsapp';
  return channels[other]?.connected ? other : current;
}

function screenChannel(page: string, requested: ChatChannel | undefined) {
  if (page === 'conversas') return requested ?? defaultChannel(activeChannel.value);
  if (page === 'atendimento') return requested ?? defaultChannel(attendanceChannel.value);
  return page === 'conexoes' ? requested : undefined;
}

/** Título da tela; as páginas de oferta usam a palavra do nicho (Consultas, Cardápio, Imóveis). */
function screenTitle(tab: string): string {
  const access = currentAccess.value;
  for (const [page, offerTab] of Object.entries(OFFER_PAGE_TABS)) {
    if (offerTab === tab && access?.preset_id)
      return offerPageVocabulary(access.preset_id, page as OfferPage, access.niche_template).label;
  }
  return dashboardScreens[tab]?.title ?? '';
}

// O nicho pode chegar depois da tela: o título se acerta sozinho.
effect(() => {
  const page = sidebarPage.value;
  if (!page) return;
  const title = screenTitle(page.tab);
  if (title !== page.title) sidebarPage.value = { ...page, title };
  document.title = `${title} | Pazo`;
});

let isNavigating = false;
const conversationChannelEl = dashboardMounts.conversationChannel;
const conversationChannel =
  conversationChannelEl instanceof HTMLSelectElement ? conversationChannelEl : null;

export function isTeamPortal() {
  return dashboardContext?.portal?.kind === 'team';
}
/** Entrada de quem não tem Meus negócios (atende ou só acompanha); `null` para os outros. */
export function teamEntry() {
  return isTeamPortal() ? teamEntryTab(dashboardContext?.portal?.teamRole) : null;
}
function seesHome() {
  return currentUser.value?.canManageWorkspace === true || viewOnly.value;
}

function accountTabAllowed(tab: string) {
  return isAccountTab(tab) && (dashboardScreens[tab]?.permitted?.() ?? true);
}

conversationChannel?.addEventListener('change', () => {
  const channel = conversationChannel.value;
  if (
    document.body.dataset.view === 'conversas' &&
    (channel === 'whatsapp' || channel === 'instagram')
  ) {
    selectNavigationTab(conversationTab(channel));
  }
});

/** Abre a tela que o endereço pede; sem uma tela válida nele, a entrada de quem chega. */
export function openRequestedScreen() {
  const { tab, options } = requestedLocation();
  const fallback = isWorkspaceSelected() ? defaultWorkspaceTab(seesHome()) : 'overview';
  return selectNavigationTab(tab ?? fallback, { ...options, replace: true });
}

function openAccountPage(tab: AccountTab, options?: NavigationOptions) {
  stopPolling();
  location.assign(
    accountPath(dashboardContext.userSlug || currentUser.value?.slug, tab, {
      negocio: options?.businessId,
    }),
  );
}

export function selectNavigationTab(requestedTab: string, options: NavigationOptions = {}) {
  if (isNavigating) return;
  isNavigating = true;
  try {
    const hasWorkspace = isWorkspaceSelected();
    let { page: tabId, channel } = splitTab(requestedTab);
    channel ??= options.returnChannel;
    // Quem atende ou só acompanha não tem Meus negócios, mas cuida do próprio nome e senha.
    const entry = teamEntry();
    if (isAccountTab(tabId) && tabId !== 'account' && entry) tabId = entry;
    if (!hasWorkspace && !accountTabAllowed(tabId)) tabId = 'overview';
    if (hasWorkspace && isAccountTab(tabId)) {
      const accountTab = tabId;
      if (hasPendingEdits({ leavingWorkspace: true })) {
        void confirmPendingEdits({ leavingWorkspace: true }).then((ok) => {
          if (ok) openAccountPage(accountTab, options);
        });
        return;
      }
      openAccountPage(accountTab, options);
      return;
    }
    const previousView = document.body.dataset.view;
    if (!Object.hasOwn(dashboardScreens, tabId)) return;
    const requested = dashboardScreens[tabId];
    if (!requested) return;
    // Cadastrar um item a partir da regra, e voltar a ela, continua o mesmo rascunho.
    const keepsDraft = options.returnToRule || options.resumeCatalog;
    const leaving = { leavingTab: [previousView ?? '', tabId] };
    if (previousView && previousView !== tabId && !keepsDraft && hasPendingEdits(leaving)) {
      // No Voltar do navegador a barra já mudou: volta ao que está aberto até a pessoa decidir.
      restoreAddress();
      void confirmPendingEdits(leaving).then((ok) => {
        if (ok) selectNavigationTab(requestedTab, { ...options, replace: false });
      });
      return;
    }
    const canManage = currentUser.value?.canManageWorkspace === true;
    const permitted = requested.permitted?.() ?? true;
    if (!permitted && requested.deniedMessage) showToast(requested.deniedMessage, 'amber');
    if (
      !permitted ||
      (hasWorkspace && requested.managerOnly && !canManage) ||
      (hasWorkspace && requested.requiredAddon && !hasActiveAddon(requested.requiredAddon))
    ) {
      tabId = hasWorkspace ? defaultWorkspaceTab(seesHome()) : 'conversas';
      options = { replace: options.replace };
    }
    channel = screenChannel(tabId, channel);
    const page = dashboardScreens[tabId];
    if (!page) return;
    const visibleView = page.view;
    const title = screenTitle(tabId);
    bumpScreenRevision();
    closeHeaderMenus();
    closeVerticalMenu();
    closeWorkspaceDropdown();
    closeControls(previousView === tabId && tabId === 'conversas');
    sidebarPage.value = { title, tab: tabId, view: visibleView };
    if (previousView === 'atendimento' && tabId !== 'atendimento') {
      pauseAttendanceSimulation();
      leaveAttendancePage();
    }
    if (previousView !== tabId) agendaHooks.closeDialogs();
    document.body.dataset.view = tabId;
    if (channel) document.body.dataset.channel = channel;
    else delete document.body.dataset.channel;
    showAddress(channel ? `${tabId}/${channel}` : tabId, {
      ...options,
      // Voltar a Conversas mostra a conversa que já estava aberta nela.
      conversationId:
        options.conversationId ??
        (tabId === 'conversas' && channel === activeChannel.value
          ? (activeConversationId.value ?? undefined)
          : undefined),
    });

    function focusField() {
      if (
        !options.focus ||
        document.body.dataset.view !== tabId ||
        (channel && document.body.dataset.channel !== channel)
      )
        return;
      const target = document.getElementById(options.focus);
      if (!target) return;
      for (let parent: HTMLElement | null = target; parent; parent = parent.parentElement) {
        if (parent instanceof HTMLDetailsElement) parent.open = true;
      }
      const foundControl = target.matches('input, button, select, textarea')
        ? target
        : target.querySelector('input:not([type=hidden]), button, select, textarea') || target;
      const control = foundControl instanceof HTMLElement ? foundControl : target;
      const foundTrigger = control.classList.contains('pz-native-control')
        ? control.parentElement?.querySelector('.pz-control-trigger')
        : null;
      const trigger = foundTrigger instanceof HTMLElement ? foundTrigger : null;
      (trigger || target).scrollIntoView({ block: 'center' });
      (trigger || control).focus({ preventScroll: true });
    }
    const load = (screenOptions?: NavigationOptions) =>
      loadScreen(tabId, screenOptions, page.loadModule);
    const next = page.enter?.({ channel, options, previousView, focusField, load });
    if (!page.enter) void load();
    syncWorkspaceGatingUI();
    refreshControls();
    return next;
  } finally {
    isNavigating = false;
  }
}

/** Clique no menu: o item da tela já aberta a recarrega, então também pergunta antes. */
export function openMenuTab(tab: string) {
  const { page } = splitTab(tab);
  if (document.body.dataset.view !== page) return void selectNavigationTab(tab);
  void confirmPendingEdits({ leavingTab: page }).then((ok) => {
    if (ok) selectNavigationTab(tab);
  });
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && document.body.dataset.view === 'agenda')
    void agendaHooks.loadAppointments();
});

// Voltar e Avançar do navegador, e um link antigo com `#` colado no painel aberto.
window.addEventListener('popstate', () => {
  if (!currentUser.value || isBusinessCreationPath(location.pathname) || !addressChanged()) return;
  // A pergunta de uma ficha aberta ainda espera resposta: a barra volta ao que está na tela.
  if (pendingEditPrompt.value) return restoreAddress();
  const { tab, options } = requestedLocation();
  const target = tab ? splitTab(tab).page : undefined;
  const scope = {
    reloadingTabs: [document.body.dataset.view, target].filter((key) => key !== undefined),
  };
  if (!tab || !hasPendingEdits(scope)) {
    openRequestedScreen();
    return;
  }
  restoreAddress();
  void confirmPendingEdits(scope).then((ok) => {
    if (ok) selectNavigationTab(tab, options);
  });
});

// Um link do painel para outra tela do mesmo negócio troca de tela sem recarregar a página.
document.addEventListener('click', (event) => {
  if (event.defaultPrevented || event.button || !currentUser.value) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (!(link instanceof HTMLAnchorElement) || link.target || link.origin !== location.origin)
    return;
  const { tab, options } = requestedLocation(link);
  if (!tab || !isOpenArea(link.pathname, tab)) return;
  event.preventDefault();
  void selectNavigationTab(tab, options);
});

// A conversa aberta acompanha o endereço, para recarregar a página voltar a ela.
effect(() => {
  const id = activeConversationId.value;
  if (id && document.body.dataset.view === 'conversas') updateAddress({ conversa: id });
});

export function openConversation(id: string, channel: ChatChannel) {
  return selectNavigationTab(conversationTab(channel), { conversationId: id });
}
