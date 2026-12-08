import { dashboardMounts } from '../dashboard/mounts';
import {
  mountAttendanceSimulation,
  pauseAttendanceSimulation,
} from '../simulation/simulation-hooks';
import { loadBusinessConfig } from '../business/business-page';
import { attendanceOffersVertical, loadAttendanceOffers } from '../attendance/attendance-offers';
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
  accountOverviewPath,
  isRetiredParameterTab,
} from '../../shared/dashboard-navigation';
import { businessVerticals } from '../../shared/business-presets';
import { isVerticalId, type GrowthAddonId, type VerticalId } from '../../shared/vertical-contract';
import {
  type ChatChannel,
  activeChannel,
  attendanceChannel,
  currentUser,
  currentAccess,
  sidebarPage,
  workspaceTeamStructure,
  usesBusinessAttendance,
} from './state';
import { agendaHooks } from './agenda-hooks';
import { chatHooks } from './chat-hooks';
import { loadScreen } from './screens';
import {
  availableWorkspaces,
  hasTeamDirectory,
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
  ruleId?: string;
  duplicateRuleId?: string;
  createRule?: boolean;
  returnChannel?: ChatChannel;
  createCatalogItem?: boolean;
  returnToRule?: boolean;
  servicePricing?: 'paid' | 'free';
  resumeCatalog?: boolean;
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
const loadSettings = () => import('../business/settings-page');
const dashboardScreens: Record<string, DashboardScreen> = {
  plan: {
    title: 'Plano',
    view: 'viewPlan',
    managerOnly: true,
    permitted: () => !isTeamPortal() && currentUser.value?.canManageBilling === true,
  },
  overview: {
    title: 'Visão geral',
    view: 'viewOverview',
    loadModule: () => import('../overview/overview-page'),
  },
  equipe: {
    title: 'Equipe',
    view: 'viewTeam',
    managerOnly: true,
    loadModule: () => import('../team/team-page'),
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
              loadAttendanceOffers(),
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
            previousView !== 'atendimento' ? loadRuleChannels(false) : undefined,
          ]),
        )
        .then(focusField);
    },
  },
  'catalogo/produtos': {
    title: 'Produtos',
    view: 'viewOffers',
    managerOnly: true,
    loadModule: loadCatalog,
    enter: enterCatalog,
  },
  'catalogo/servicos': {
    title: 'Serviços',
    view: 'viewOffers',
    managerOnly: true,
    loadModule: loadCatalog,
    enter: enterCatalog,
  },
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
export function teamNavAvailable() {
  if (isTeamPortal()) return false;
  const hasTeamWorkspace =
    availableWorkspaces.value?.some((ws) => ws.team_structure === 'team') === true ||
    workspaceTeamStructure() === 'team';
  return hasTeamWorkspace || hasTeamDirectory;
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
  if (!isWorkspaceSelected()) {
    if (tab === 'account') return 'account';
    if (tab === 'equipe' && teamNavAvailable()) return 'equipe';
    return 'overview';
  }
  if (tab === 'equipe' && teamNavAvailable()) return 'equipe';
  if (channelRoute(tab) || Object.hasOwn(dashboardScreens, tab) || isRetiredParameterTab(tab))
    return tab;
  return currentUser.value?.canManageWorkspace ? 'atendimento' : 'conversas';
}

function replaceNavigationHash(hash: string) {
  lastNavHash = hash;
  if (location.hash !== hash) {
    history.replaceState(null, '', location.pathname + location.search + hash);
  }
}

export function selectNavigationTab(tabId: string, ...params: unknown[]) {
  if (isNavigating) return;
  isNavigating = true;
  try {
    const hasWorkspace = isWorkspaceSelected();
    tabId = canonicalDashboardTab(tabId, currentAccess.value);
    if (!hasWorkspace && tabId !== 'account' && (tabId !== 'equipe' || !teamNavAvailable()))
      tabId = 'overview';
    if (tabId === 'equipe' && !teamNavAvailable() && hasWorkspace) {
      // Gestores da conta ainda podem abrir Equipe da conta a partir de Conta ou Equipe do negócio.
      if (isTeamPortal()) tabId = 'chat';
    } else if (tabId === 'equipe' && !teamNavAvailable() && !hasWorkspace && isTeamPortal()) {
      tabId = 'overview';
    }
    if (tabId === 'overview' && isTeamMember()) tabId = 'chat';
    const retiredTab = isRetiredParameterTab(tabId) ? tabId : null;
    if (retiredTab) tabId = 'unavailable';
    const options = params[0] as NavigationOptions | undefined;
    const previousView = document.body.dataset.view;
    let route = channelRoute(tabId);
    if (tabId === 'overview' && hasWorkspace) {
      const userSlug = dashboardContext?.userSlug || currentUser.value?.slug;
      location.assign(accountOverviewPath(userSlug));
      return;
    }

    if (route) tabId = route.view;
    if (!Object.hasOwn(dashboardScreens, tabId)) return;
    const requested = dashboardScreens[tabId];
    if (!requested) return;
    const canManage = currentUser.value?.canManageWorkspace === true;
    const permitted = requested.permitted?.() ?? true;
    if (!permitted && requested.deniedMessage) showToast(requested.deniedMessage, 'amber');
    if (
      !permitted ||
      (hasWorkspace && requested.managerOnly && !canManage) ||
      (hasWorkspace && requested.requiredAddon && !hasActiveAddon(requested.requiredAddon))
    ) {
      tabId = 'chat';
      route = channelRoute(conversationTab(route?.channel || activeChannel.value));
    }
    const currentTab = retiredTab || route?.tab || tabId;
    const menuTab =
      tabId === 'chat'
        ? 'conversas'
        : tabId === 'conexoes'
          ? 'conexoes'
          : currentTab.startsWith('catalogo/')
            ? 'offers'
            : currentTab;
    const page = dashboardScreens[tabId];
    if (!page) return;
    const visibleView = page.view;
    const title = page.title;
    closeHeaderMenus();
    closeVerticalMenu();
    closeWorkspaceDropdown();
    document
      .querySelectorAll(
        ':is(main, .pz-view-content, .pz-dashboard) details:not([data-collapsible])',
      )
      .forEach((details) => {
        if (details instanceof HTMLDetailsElement) details.open = true;
      });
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
  const allowedOverviewHashes = isTeamPortal() ? ['#account'] : ['#account', '#equipe'];
  replaceNavigationHash(
    isAccountOverview && !allowedOverviewHashes.includes(location.hash) ? '' : location.hash,
  );
}
