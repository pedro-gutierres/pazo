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

// 2. SELETOR DE MÓDULOS (MENU VERTICAL)
const pazoPages: Record<string, { title: string; view: string }> = {
  plan: { title: 'Plano', view: 'viewPlan' },
  overview: { title: 'Visão geral', view: 'viewOverview' },
  equipe: { title: 'Equipe', view: 'viewTeam' },
  chat: { title: 'Conversas', view: 'viewChat' },
  agenda: { title: 'Agenda', view: 'viewAgenda' },
  'agenda/profissionais': { title: 'Profissionais', view: 'viewProfessionals' },
  crm: { title: 'Funil', view: 'viewCrm' },
  followup: { title: 'Follow-up', view: 'viewFollowup' },
  tracking: { title: 'Tráfego & Integrações', view: 'viewTracking' },
  settings: { title: 'Conexão do WhatsApp', view: 'viewSettings' },
  account: { title: 'Conta', view: 'viewAccount' },
  'workspace-settings': { title: 'Configurações', view: 'viewWorkspaceSettings' },
  regras: { title: 'Regras', view: 'viewRules' },
  ativacao: { title: 'Ativação', view: 'viewActivation' },
  'catalogo/produtos': { title: 'Produtos', view: 'viewOffers' },
  'catalogo/servicos': { title: 'Serviços', view: 'viewOffers' },
  unavailable: { title: 'Página indisponível', view: 'viewUnavailable' },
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
    availableWorkspaces?.some((ws) => ws.team_structure === 'team') === true ||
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
  if (channelRoute(tab) || Object.hasOwn(pazoPages, tab) || isRetiredParameterTab(tab)) return tab;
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
    const options = params[0] as
      | {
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
        }
      | undefined;
    const previousView = document.body.dataset.view;
    let route = channelRoute(tabId);
    if (tabId === 'overview' && hasWorkspace) {
      const userSlug = dashboardContext?.userSlug || currentUser.value?.slug;
      location.assign(accountOverviewPath(userSlug));
      return;
    }

    if (route) tabId = route.view;
    if (!Object.hasOwn(pazoPages, tabId)) return;
    function fallback() {
      tabId = 'chat';
      route = channelRoute(conversationTab(route?.channel || activeChannel.value));
    }
    if (tabId === 'plan' && (isTeamPortal() || !currentUser.value?.canManageBilling)) fallback();
    if (tabId === 'followup' && !followupAvailable()) {
      showToast('Você não tem acesso ao Follow-up deste negócio.', 'amber');
      fallback();
    }
    if (hasWorkspace) {
      const modules = currentAccess.value?.modules;
      if (tabId === 'agenda/profissionais') {
        if (modules?.agenda !== true) fallback();
        else if (!currentUser.value?.canManageWorkspace || isSoloWorkspace()) tabId = 'agenda';
      }
      if (
        !currentUser.value?.canManageWorkspace &&
        !['chat', 'agenda', 'account', 'crm', 'unavailable'].includes(tabId)
      )
        fallback();
      if (
        (tabId === 'agenda' || tabId === 'tracking' || tabId === 'crm') &&
        modules?.[tabId] !== true
      )
        fallback();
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
    const page = pazoPages[tabId];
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
      ...Object.values(pazoPages).map((item) => item.view),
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
    let chatLoad: Promise<void> | undefined;
    if (tabId === 'plan') {
      if (hasWorkspace) void loadScreen('plan');
    } else if (tabId === 'equipe') {
      void loadScreen('equipe');
    } else if (tabId === 'account') {
      void loadScreen('account');
    } else if (tabId === 'agenda' && hasWorkspace) {
      const config = currentUser.value?.canManageWorkspace ? loadBusinessConfig() : undefined;
      void Promise.resolve(config).then(() => agendaHooks.loadProfessionals());
      void agendaHooks.loadAppointments();
      focusField();
    } else if (tabId === 'agenda/profissionais' && hasWorkspace) {
      void loadScreen('agenda/profissionais').then(() => focusField());
    } else if (tabId === 'unavailable') {
      document.getElementById('unavailableMessage')?.focus();
    } else if (tabId === 'overview') {
      void loadScreen('overview');
    } else if (tabId === 'tracking') {
      void loadScreen('tracking');
    } else if (tabId === 'crm') {
      void loadScreen('crm');
    } else if (tabId === 'followup') {
      void loadScreen('followup');
    } else if (tabId === 'settings' && hasWorkspace && route) {
      const loaded =
        route.channel === 'instagram' ? loadInstagramStatus() : loadBusinessSettingsView();
      void Promise.resolve(loaded).then(() => focusField());
    } else if (tabId === 'workspace-settings' && hasWorkspace) {
      void loadScreen('workspace-settings').then(() => focusField());
    } else if (tabId === 'regras' && hasWorkspace) {
      void Promise.all([
        loadScreen('regras', options),
        previousView !== 'regras' ? loadRuleChannels() : undefined,
      ]).then(() => focusField());
    } else if (tabId === 'ativacao' && hasWorkspace) {
      if (options?.returnChannel) selectAttendanceChannel(options.returnChannel);
      void Promise.all([loadRuleChannels(), loadOnboarding()]).then(() => focusField());
    } else if ((tabId === 'catalogo/produtos' || tabId === 'catalogo/servicos') && hasWorkspace) {
      void Promise.resolve(loadScreen(tabId, options)).then(() => focusField());
    } else if (tabId === 'chat' && route) {
      if (conversationChannel) conversationChannel.value = route.channel;
      chatLoad = chatHooks.openChannel(route.channel, options?.conversationId);
    }
    syncWorkspaceGatingUI();
    refreshControls();
    return chatLoad;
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
