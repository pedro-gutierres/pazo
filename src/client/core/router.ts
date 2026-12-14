import { dashboardMounts } from '../dashboard/mounts';
import {
  mountAttendanceSimulation,
  pauseAttendanceSimulation,
} from '../simulation/simulation-hooks';
import { loadBusinessConfig } from '../business/business-page';
import { loadAttendanceProfiles } from '../attendance/attendance-profiles-state';
import { attendanceOffersVertical } from '../attendance/attendance-offers';
import { loadRuleChannels } from '../attendance/attendance-channel-form';
import {
  loadOnboarding,
  selectAttendanceChannel,
  leaveAttendancePage,
} from '../onboarding/onboarding-page';
import { refresh as refreshControls, close as closeControls } from '../ui/ui';
import { dashboardContext } from './context';
import {
  conversationTab,
  canonicalDashboardTab,
  defaultWorkspaceTab,
  accountOverviewPath,
  isRetiredParameterTab,
} from '../../shared/dashboard-navigation';
import { businessVerticals, presetOfferPage, type OfferPage } from '../../shared/business-presets';
import { isVerticalId, type GrowthAddonId, type VerticalId } from '../../shared/vertical-contract';
import {
  type ChatChannel,
  activeChannel,
  attendanceChannel,
  bumpScreenRevision,
  currentUser,
  currentAccess,
  sidebarPage,
  usesBusinessAttendance,
} from './state';
import { confirmPendingEdits, hasPendingEdits } from './pending-edits';
import { stopPolling } from './polling';
import { agendaHooks } from './agenda-hooks';
import { chatHooks } from './chat-hooks';
import { loadScreen } from './screens';
import {
  billingWorkspaceSlug,
  isWorkspaceSelected,
  followupAvailable,
  closeWorkspaceDropdown,
} from './workspaces';
import { syncWorkspaceGatingUI } from './workspace-permissions';
import { showToast } from './feedback';
import { closeVerticalMenu } from './navigation';
import { closeHeaderMenus } from './header-state';

type NavigationOptions = {
  conversationId?: string;
  focus?: string;
  itemId?: string;
  section?: string;
  returnTo?: string;
  ruleId?: string;
  duplicateRuleId?: string;
  createRule?: boolean;
  returnChannel?: ChatChannel;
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
  businessId?: string;
};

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
const dashboardScreens: Record<string, DashboardScreen> = {
  plan: {
    title: 'Plano',
    view: 'viewPlan',
    permitted: () => !isTeamPortal() && billingWorkspaceSlug() !== null,
  },
  overview: {
    title: 'Meus negócios',
    view: 'viewOverview',
    loadModule: () => import('../overview/overview-page'),
  },
  acessos: {
    title: 'Acessos',
    view: 'viewTeam',
    permitted: () => !isTeamPortal(),
    loadModule: () => import('../team/team-page'),
  },
  inicio: {
    title: 'Início',
    view: 'viewHome',
    managerOnly: true,
    loadModule: () => import('../home/home-page'),
  },
  chat: {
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
  account: { title: 'Conta', view: 'viewAccount', loadModule: loadSettings },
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
    enter: ({ options, previousView, focusField }) => {
      if (options?.returnChannel) selectAttendanceChannel(options.returnChannel);
      const businessAttendance = usesBusinessAttendance();
      if (businessAttendance) {
        const simulation = import('../simulation/simulation-page').then(() =>
          mountAttendanceSimulation('activation'),
        );
        void loadOnboarding()
          .then(() =>
            Promise.all([
              loadRuleChannels(Boolean(attendanceOffersVertical())),
              loadAttendanceProfiles(),
              simulation,
            ]),
          )
          .then(focusField);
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
        .then(focusField);
    },
  },
  servicos: offerScreen('services', 'Serviços'),
  produtos: offerScreen('products', 'Produtos'),
  cardapio: offerScreen('menu', 'Cardápio'),
  unavailable: {
    title: 'Página indisponível',
    view: 'viewUnavailable',
    enter: () => dashboardMounts.unavailableMessage?.focus(),
  },
};

function channelRoute(tabId: string): { channel: ChatChannel; view: string; tab: string } | null {
  const whatsappChat = conversationTab('whatsapp');
  const instagramChat = conversationTab('instagram');
  const legacy: Record<string, string> = {
    chat: whatsappChat,
    'whatsapp-conversas': whatsappChat,
    'instagram-conversas': instagramChat,
    settings: 'conexoes/whatsapp',
    'whatsapp-conexao': 'conexoes/whatsapp',
    'instagram-conexao': 'conexoes/instagram',
  };
  const canonical = (Object.hasOwn(legacy, tabId) ? legacy[tabId] : undefined) ?? tabId;
  if (canonical === whatsappChat || canonical === instagramChat) {
    return {
      channel: canonical === instagramChat ? 'instagram' : 'whatsapp',
      view: 'chat',
      tab: canonical,
    };
  }
  const match = canonical.match(/^conexoes\/(whatsapp|instagram)$/);
  return match ? { channel: match[1] as ChatChannel, view: 'conexoes', tab: match[0] } : null;
}
export let lastNavHash = typeof location !== 'undefined' ? location.hash : '';
let isNavigating = false;
const conversationChannelEl = dashboardMounts.conversationChannel;
const conversationChannel =
  conversationChannelEl instanceof HTMLSelectElement ? conversationChannelEl : null;

export function isTeamPortal() {
  return dashboardContext?.portal?.kind === 'team';
}
export function isTeamMember() {
  return isTeamPortal() && dashboardContext?.portal?.teamRole === 'member';
}
/** Telas da Conta: existem só fora de um negócio, com a barra superior da Conta. */
export const ACCOUNT_TABS: ReadonlySet<string> = new Set([
  'overview',
  'acessos',
  'plan',
  'account',
]);

function accountTabAllowed(tab: string) {
  const screen = dashboardScreens[tab];
  return ACCOUNT_TABS.has(tab) && (screen?.permitted?.() ?? true);
}

conversationChannel?.addEventListener('change', () => {
  const channel = conversationChannel.value;
  if (
    document.body.dataset.view === 'chat' &&
    (channel === 'whatsapp' || channel === 'instagram')
  ) {
    selectNavigationTab(conversationTab(channel));
  }
});

export function navigationTabFromHash() {
  const tab = canonicalDashboardTab(location.hash.slice(1));
  if (!isWorkspaceSelected()) return accountTabAllowed(tab) ? tab : 'overview';
  if (ACCOUNT_TABS.has(tab)) return tab;
  if (channelRoute(tab) || Object.hasOwn(dashboardScreens, tab) || isRetiredParameterTab(tab))
    return tab;
  return defaultWorkspaceTab(currentUser.value?.canManageWorkspace === true);
}

function replaceNavigationHash(hash: string) {
  lastNavHash = hash;
  if (location.hash !== hash) {
    history.replaceState(null, '', location.pathname + location.search + hash);
  }
}

function navigateToAccountUrl(tabId: string, options?: NavigationOptions) {
  const userSlug = dashboardContext?.userSlug || currentUser.value?.slug;
  stopPolling();
  let search = tabId === 'plan' ? location.search : '';
  if (tabId === 'acessos' && options?.businessId) {
    search = '?negocio=' + encodeURIComponent(options.businessId);
  }
  location.assign(
    accountOverviewPath(userSlug) + search + (tabId === 'overview' ? '' : '#' + tabId),
  );
}

export function selectNavigationTab(tabId: string, ...params: unknown[]) {
  if (isNavigating) return;
  isNavigating = true;
  try {
    const hasWorkspace = isWorkspaceSelected();
    tabId = canonicalDashboardTab(tabId);
    if (ACCOUNT_TABS.has(tabId) && isTeamMember()) tabId = 'chat';
    if (!hasWorkspace && !accountTabAllowed(tabId)) tabId = 'overview';
    const options = params[0] as NavigationOptions | undefined;
    if (hasWorkspace && ACCOUNT_TABS.has(tabId)) {
      if (hasPendingEdits({ leavingWorkspace: true })) {
        const nextAccountTab = tabId;
        void confirmPendingEdits({ leavingWorkspace: true }).then((ok) => {
          if (ok) navigateToAccountUrl(nextAccountTab, options);
        });
        return;
      }
      navigateToAccountUrl(tabId, options);
      return;
    }
    const retiredTab = isRetiredParameterTab(tabId) ? tabId : null;
    if (retiredTab) tabId = 'unavailable';
    const previousView = document.body.dataset.view;
    let route = channelRoute(tabId);

    if (route) tabId = route.view;
    if (!Object.hasOwn(dashboardScreens, tabId)) return;
    const requested = dashboardScreens[tabId];
    if (!requested) return;
    if (previousView && previousView !== tabId && hasPendingEdits({ leavingTab: previousView })) {
      const targetTab = route?.tab || tabId;
      void confirmPendingEdits({ leavingTab: previousView }).then((ok) => {
        if (ok) selectNavigationTab(targetTab, ...params);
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
      if (canManage && hasWorkspace) {
        tabId = 'inicio';
        route = null;
      } else {
        tabId = 'chat';
        route = channelRoute(conversationTab(route?.channel || activeChannel.value));
      }
    }
    const currentTab = retiredTab || route?.tab || tabId;
    const menuTab = tabId === 'chat' ? 'conversas' : tabId === 'conexoes' ? 'conexoes' : currentTab;
    const page = dashboardScreens[tabId];
    if (!page) return;
    const visibleView = page.view;
    const title = page.title;
    bumpScreenRevision();
    closeHeaderMenus();
    closeVerticalMenu();
    closeWorkspaceDropdown();
    closeControls(previousView === tabId && tabId === 'chat');
    sidebarPage.value = { title, tab: menuTab, view: visibleView };
    document.title = title + ' | Pazo';
    if (previousView === 'atendimento' && tabId !== 'atendimento') {
      pauseAttendanceSimulation();
      leaveAttendancePage();
    }
    if (previousView !== tabId) agendaHooks.closeProfessionalsModal(false);
    document.body.dataset.view = tabId;
    if (route) document.body.dataset.channel = route.channel;
    else if (tabId === 'atendimento') {
      document.body.dataset.channel = options?.returnChannel || attendanceChannel.value;
    } else delete document.body.dataset.channel;
    replaceNavigationHash(tabId === 'overview' ? '' : '#' + currentTab);

    function focusField() {
      if (
        !options?.focus ||
        document.body.dataset.view !== tabId ||
        (route && document.body.dataset.channel !== route.channel)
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
    const next = page.enter?.({ channel: route?.channel, options, previousView, focusField, load });
    if (!page.enter) void load();
    syncWorkspaceGatingUI();
    refreshControls();
    return next;
  } finally {
    isNavigating = false;
  }
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && document.body.dataset.view === 'agenda')
    void agendaHooks.loadAppointments();
});

window.addEventListener('hashchange', () => {
  if (location.hash === lastNavHash) return;
  if (currentUser.value) selectNavigationTab(navigationTabFromHash());
  else normalizeDashboardHash();
});

export function openConversation(id: string, channel: ChatChannel = 'whatsapp') {
  return selectNavigationTab(conversationTab(channel), { conversationId: id });
}

export function normalizeDashboardHash() {
  const isAccountOverview = dashboardContext?.userSlug && dashboardContext.workspaceSlug === '';
  const accountHash = ACCOUNT_TABS.has(location.hash.slice(1)) && location.hash !== '#overview';
  replaceNavigationHash(isAccountOverview && !accountHash ? '' : location.hash);
}
