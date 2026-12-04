import { conversationTab } from '../../shared/dashboard-navigation';
import { type ChatChannel, activeChannel, coreState } from './state';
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
const pazoPages = {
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
  const { conversationTab } = window.pazoData.navigation;
  const whatsappChat = conversationTab('whatsapp');
  const instagramChat = conversationTab('instagram');
  const legacy = {
    chat: whatsappChat,
    'whatsapp-conversas': whatsappChat,
    'instagram-conversas': instagramChat,
    settings: 'whatsapp-conexao',
  };
  const canonical = Object.hasOwn(legacy, tabId) ? legacy[tabId] : tabId;
  if (canonical === whatsappChat || canonical === instagramChat) {
    return {
      channel: canonical === instagramChat ? 'instagram' : 'whatsapp',
      view: 'chat',
      tab: canonical,
    };
  }
  const match = /^(whatsapp|instagram)-conexao$/.exec(canonical);
  return match ? { channel: match[1] as ChatChannel, view: 'settings', tab: match[0] } : null;
}
export let lastNavHash = typeof location !== 'undefined' ? location.hash : '';
let isNavigating = false;
const conversationChannel = document.getElementById('conversationChannel');

export function isTeamPortal() {
  return window.__PAZO_CONTEXT__?.portal?.kind === 'team';
}
export function isTeamMember() {
  return isTeamPortal() && window.__PAZO_CONTEXT__?.portal?.teamRole === 'member';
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
    selectNavigationTab(window.pazoData.navigation.conversationTab(channel));
  }
});

export function navigationTabFromHash() {
  const tab = window.pazoData.navigation.canonicalDashboardTab(location.hash.slice(1));
  if (!isWorkspaceSelected()) {
    if (tab === 'account') return 'account';
    if (tab === 'equipe' && teamNavAvailable()) return 'equipe';
    return 'overview';
  }
  if (tab === 'equipe' && teamNavAvailable()) return 'equipe';
  if (
    channelRoute(tab) ||
    Object.hasOwn(pazoPages, tab) ||
    window.pazoData.navigation.isRetiredParameterTab(tab)
  )
    return tab;
  return coreState.currentUser?.canManageWorkspace ? 'regras' : 'conversas';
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
    tabId = window.pazoData.navigation.canonicalDashboardTab(tabId, window.currentAccess);
    if (!hasWorkspace && tabId !== 'account' && (tabId !== 'equipe' || !teamNavAvailable()))
      tabId = 'overview';
    if (tabId === 'equipe' && !teamNavAvailable()) tabId = hasWorkspace ? 'chat' : 'overview';
    if (tabId === 'overview' && isTeamMember()) tabId = 'chat';
    const retiredTab = window.pazoData.navigation.isRetiredParameterTab(tabId) ? tabId : null;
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
      const userSlug = window.__PAZO_CONTEXT__?.userSlug || coreState.currentUser?.slug;
      location.assign(window.pazoData.navigation.accountOverviewPath(userSlug));
      return;
    }

    if (route) tabId = route.view;
    if (!Object.hasOwn(pazoPages, tabId)) return;
    function fallback() {
      tabId = 'chat';
      route = channelRoute(
        window.pazoData.navigation.conversationTab(route?.channel || activeChannel.value),
      );
    }
    if (tabId === 'plan' && (isTeamPortal() || !coreState.currentUser?.canManageBilling))
      fallback();
    if (tabId === 'followup' && !followupAvailable()) {
      showToast('Você não tem acesso ao Follow-up deste negócio.', 'amber');
      fallback();
    }
    if (hasWorkspace) {
      const modules = window.currentAccess?.modules;
      if (tabId === 'agenda/profissionais') {
        if (modules?.agenda !== true) fallback();
        else if (!coreState.currentUser?.canManageWorkspace || isSoloWorkspace()) tabId = 'agenda';
      }
      if (
        !coreState.currentUser?.canManageWorkspace &&
        !['chat', 'agenda', 'account', 'crm', 'unavailable'].includes(tabId)
      )
        fallback();
      if (['agenda', 'tracking', 'crm'].includes(tabId) && modules?.[tabId] !== true) fallback();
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
    const visibleView =
      tabId === 'settings' && route?.channel === 'instagram' ? 'viewInstagramSettings' : page.view;
    const channelName = route && window.pazoData.navigation.channelNames[route.channel];
    const title = route && tabId !== 'chat' ? 'Conexão do ' + channelName : page.title;
    closeAccountMenu();
    closeHeaderPopover();
    closeVerticalMenu();
    closeWorkspaceDropdown();
    document
      .querySelectorAll(
        ':is(main, .pazo-view-content, .pazo-dashboard) details:not([data-collapsible])',
      )
      .forEach((details) => {
        if (details instanceof HTMLDetailsElement) details.open = true;
      });
    window.pazoUI?.close(previousView === tabId && tabId === 'chat');
    document.getElementById('selectedMenuLabel').textContent = title;
    const pageHeader = document.getElementById('dashboardPageHeader');
    if (pageHeader) pageHeader.textContent = title;
    document.title = title + ' | Pazo';
    if (previousView === 'regras' && tabId !== 'regras') {
      window.pauseAttendanceSimulation?.();
    }
    if (previousView !== tabId) agendaHooks.closeProfessionalsModal(false);
    if (previousView === 'ativacao' && tabId !== 'ativacao') window.leaveAttendancePage?.();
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
      for (let parent = target; parent; parent = parent.parentElement) {
        if (parent instanceof HTMLDetailsElement) parent.open = true;
      }
      const control = target.matches('input, button, select, textarea')
        ? target
        : target.querySelector('input:not([type=hidden]), button, select, textarea') || target;
      const trigger = control.classList.contains('pazo-native-control')
        ? control.parentElement?.querySelector('.pazo-control-trigger')
        : null;
      (trigger || target).scrollIntoView({ block: 'center' });
      (trigger || control).focus?.({ preventScroll: true });
    }
    let chatLoad: Promise<void> | undefined;
    if (tabId === 'plan') {
      if (hasWorkspace) loadBilling();
    } else if (tabId === 'equipe') {
      void window.loadTeamView?.();
    } else if (tabId === 'account') {
      const emailEdit = document.getElementById('accountEmailEdit');
      if (emailEdit) emailEdit.hidden = isTeamPortal();
    } else if (tabId === 'agenda' && hasWorkspace) {
      const config = coreState.currentUser?.canManageWorkspace
        ? window.loadBusinessConfig?.()
        : undefined;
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
      void window.loadTrackingView?.();
    } else if (tabId === 'crm') {
      void loadScreen('crm');
    } else if (tabId === 'followup') {
      void loadScreen('followup');
    } else if (tabId === 'settings' && hasWorkspace && route) {
      const loaded =
        route.channel === 'instagram' ? window.loadInstagramStatus?.() : loadBusinessSettingsView();
      void Promise.resolve(loaded).then(() => focusField());
    } else if (tabId === 'workspace-settings' && hasWorkspace) {
      const settings = loadWorkspaceSettingsView();
      const config = loadBusinessConfig();
      void Promise.all([settings, config]).then(() => focusField());
    } else if (tabId === 'regras' && hasWorkspace) {
      void Promise.all([
        window.loadRulesView?.(options),
        previousView !== 'regras' ? window.loadRuleChannels?.() : undefined,
      ]).then(() => focusField());
    } else if (tabId === 'ativacao' && hasWorkspace) {
      if (options?.returnChannel) window.selectAttendanceChannel?.(options.returnChannel);
      void Promise.all([window.loadRuleChannels?.(), window.loadOnboarding?.()]).then(() =>
        focusField(),
      );
    } else if ((tabId === 'catalogo/produtos' || tabId === 'catalogo/servicos') && hasWorkspace) {
      void Promise.resolve(
        window.loadCatalogView?.(tabId.endsWith('/servicos') ? 'service' : 'product', options),
      ).then(() => focusField());
    } else if (tabId === 'chat' && route) {
      if (conversationChannel) conversationChannel.value = route.channel;
      chatLoad = chatHooks.openChannel(route.channel, options?.conversationId);
    }
    syncWorkspaceGatingUI();
    window.pazoUI?.refresh();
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
  if (coreState.currentUser) selectNavigationTab(navigationTabFromHash());
  else normalizeDashboardHash();
});

export function openConversation(id: string, channel: ChatChannel = 'whatsapp') {
  return selectNavigationTab(conversationTab(channel), { conversationId: id });
}

export function normalizeDashboardHash() {
  const isAccountOverview =
    window.__PAZO_CONTEXT__?.userSlug && window.__PAZO_CONTEXT__.workspaceSlug === '';
  const allowedOverviewHashes = isTeamPortal() ? ['#account'] : ['#account', '#equipe'];
  replaceNavigationHash(
    isAccountOverview && !allowedOverviewHashes.includes(location.hash) ? '' : location.hash,
  );
}
