import { pauseAttendanceSimulation } from '../simulation/simulation-hooks';
import { loadBusinessSettingsView } from '../whatsapp-connect';
import { loadInstagramStatus } from '../instagram-connect';
import { loadBusinessConfig } from '../business-page';
import { loadRuleChannels } from '../activation-channel-form';
import { loadOnboarding, selectAttendanceChannel, leaveAttendancePage } from '../onboarding-page';
import { refresh as refreshControls, close as closeControls } from '../ui';
import { dashboardContext } from './context';
import {
  conversationTab,
  canonicalDashboardTab,
  accountOverviewPath,
  isRetiredParameterTab,
  channelNames,
} from '../../shared/dashboard-navigation';
import { type ChatChannel, activeChannel, currentUser, currentAccess } from './state';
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
import {
  workspaceTeamStructure,
  isSoloWorkspace,
  syncWorkspaceGatingUI,
} from './workspace-permissions';
import { showToast } from './feedback';
import { closeAccountMenu, closeHeaderPopover, closeVerticalMenu } from './navigation';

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
  requiredModule?: 'agenda' | 'crm' | 'tracking';
  permitted?: () => boolean;
  deniedMessage?: string;
  loadModule?: () => Promise<unknown>;
  enter?: (entry: ScreenEntry) => void | Promise<void>;
};

const enterAndFocus = ({ load, focusField }: ScreenEntry) => {
  void load().then(focusField);
};

const enterCatalog = ({ load, options, focusField }: ScreenEntry) => {
  void load(options).then(focusField);
};

const loadCatalog = () => import('../catalog-page');
const loadSettings = () => import('../settings-page');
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
    loadModule: () => import('../overview-page'),
  },
  equipe: {
    title: 'Equipe',
    view: 'viewTeam',
    managerOnly: true,
    loadModule: () => import('../team-page'),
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
    requiredModule: 'agenda',
    enter: ({ focusField }) => {
      const config = currentUser.value?.canManageWorkspace ? loadBusinessConfig() : undefined;
      void Promise.resolve(config).then(() => agendaHooks.loadProfessionals());
      void agendaHooks.loadAppointments();
      focusField();
    },
  },
  'agenda/profissionais': {
    title: 'Profissionais',
    view: 'viewProfessionals',
    requiredModule: 'agenda',
    enter: enterAndFocus,
  },
  crm: {
    title: 'Funil',
    view: 'viewCrm',
    requiredModule: 'crm',
    loadModule: () => import('../crm-page'),
  },
  followup: {
    title: 'Follow-up',
    view: 'viewFollowup',
    managerOnly: true,
    permitted: followupAvailable,
    deniedMessage: 'Você não tem acesso ao Follow-up deste negócio.',
    loadModule: () => import('../followup-page'),
  },
  tracking: {
    title: 'Tráfego & Integrações',
    view: 'viewTracking',
    managerOnly: true,
    requiredModule: 'tracking',
    loadModule: () => import('../tracking-page'),
  },
  settings: {
    title: 'Conexão do WhatsApp',
    view: 'viewSettings',
    managerOnly: true,
    enter: ({ channel, focusField }) => {
      if (!channel) return;
      const loaded = channel === 'instagram' ? loadInstagramStatus() : loadBusinessSettingsView();
      void Promise.resolve(loaded).then(focusField);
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
  regras: {
    title: 'Regras',
    view: 'viewRules',
    managerOnly: true,
    loadModule: () => import('../rules-page'),
    enter: ({ load, options, previousView, focusField }) => {
      void Promise.all([
        load(options),
        previousView !== 'regras' ? loadRuleChannels() : undefined,
      ]).then(focusField);
    },
  },
  ativacao: {
    title: 'Ativação',
    view: 'viewActivation',
    managerOnly: true,
    enter: ({ options, focusField }) => {
      if (options?.returnChannel) selectAttendanceChannel(options.returnChannel);
      void Promise.all([loadRuleChannels(), loadOnboarding()]).then(focusField);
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
    enter: () => document.getElementById('unavailableMessage')?.focus(),
  },
};

function channelRoute(tabId: string): { channel: ChatChannel; view: string; tab: string } | null {
  const whatsappChat = conversationTab('whatsapp');
  const instagramChat = conversationTab('instagram');
  const legacy: Record<string, string> = {
    chat: whatsappChat,
    'whatsapp-conversas': whatsappChat,
    'instagram-conversas': instagramChat,
    settings: 'whatsapp-conexao',
  };
  const canonical = (Object.hasOwn(legacy, tabId) ? legacy[tabId] : undefined) ?? tabId;
  if (canonical === whatsappChat || canonical === instagramChat) {
    return {
      channel: canonical === instagramChat ? 'instagram' : 'whatsapp',
      view: 'chat',
      tab: canonical,
    };
  }
  const match = canonical.match(/^(whatsapp|instagram)-conexao$/);
  return match ? { channel: match[1] as ChatChannel, view: 'settings', tab: match[0] } : null;
}
export let lastNavHash = typeof location !== 'undefined' ? location.hash : '';
let isNavigating = false;
const conversationChannelEl = document.getElementById('conversationChannel');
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
  return currentUser.value?.canManageWorkspace ? 'regras' : 'conversas';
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
    if (tabId === 'equipe' && !teamNavAvailable()) tabId = hasWorkspace ? 'chat' : 'overview';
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
      (hasWorkspace &&
        requested.requiredModule &&
        currentAccess.value?.modules?.[requested.requiredModule] !== true)
    ) {
      tabId = 'chat';
      route = channelRoute(conversationTab(route?.channel || activeChannel.value));
    } else if (tabId === 'agenda/profissionais' && (!canManage || isSoloWorkspace())) {
      tabId = 'agenda';
    }
    const currentTab = retiredTab || route?.tab || tabId;
    const menuTab =
      tabId === 'chat'
        ? 'conversas'
        : tabId === 'agenda/profissionais'
          ? 'agenda'
          : currentTab.startsWith('catalogo/')
            ? 'offers'
            : currentTab;
    const page = dashboardScreens[tabId];
    if (!page) return;
    const visibleView =
      tabId === 'settings' && route?.channel === 'instagram' ? 'viewInstagramSettings' : page.view;
    const channelName = route && channelNames[route.channel];
    const title = route && tabId !== 'chat' ? 'Conexão do ' + channelName : page.title;
    closeAccountMenu();
    closeHeaderPopover();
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
    const selectedLabel = document.getElementById('selectedMenuLabel');
    if (selectedLabel) selectedLabel.textContent = title;
    const pageHeader = document.getElementById('dashboardPageHeader');
    if (pageHeader) pageHeader.textContent = title;
    document.title = title + ' | Pazo';
    if (previousView === 'regras' && tabId !== 'regras') {
      pauseAttendanceSimulation();
    }
    if (previousView !== tabId) agendaHooks.closeProfessionalsModal(false);
    if (previousView === 'ativacao' && tabId !== 'ativacao') leaveAttendancePage();
    document.body.dataset.view = tabId;
    if (route) document.body.dataset.channel = route.channel;
    else if (tabId === 'ativacao') {
      const activeAttendanceChannel: ChatChannel =
        options?.returnChannel ||
        (document.getElementById('instagramAttendanceTab')?.getAttribute('aria-selected') === 'true'
          ? 'instagram'
          : 'whatsapp');
      document.body.dataset.channel = activeAttendanceChannel;
    } else delete document.body.dataset.channel;
    for (const id of [
      ...Object.values(dashboardScreens).map((item) => item.view),
      'viewInstagramSettings',
    ]) {
      document.getElementById(id)?.classList.toggle('hidden', id !== visibleView);
    }
    for (const item of document.querySelectorAll('[data-nav-tab]')) {
      if (!(item instanceof HTMLElement)) continue;
      const isCurrent = item.dataset.navTab === menuTab;
      if (isCurrent) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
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
