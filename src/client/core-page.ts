import { html, renderHtml } from './html';

type ChatChannel = import('../channels/channels').SupportedChannel;
// Interceptor para injetar X-Requested-With (CSRF) em todas as chamadas /api/* e
// X-Workspace-Slug dinamicamente sempre que houver um workspaceSlug ativo
if (typeof window !== 'undefined' && window.fetch) {
  const _pazoOrigFetch = window.fetch;
  window.fetch = function (input, init) {
    if (typeof input === 'string' && input.startsWith('/api/')) {
      init = init || {};
      const headers = new Headers(init.headers || {});
      if (!headers.has('X-Requested-With')) {
        headers.set('X-Requested-With', 'Pazo');
      }
      const activeSlug = window.__PAZO_CONTEXT__?.workspaceSlug;
      if (
        activeSlug &&
        !input.startsWith('/api/overview') &&
        input !== '/api/team' &&
        !/^\/api\/team[/?]/.test(input) &&
        input !== '/api/support' &&
        !/^\/api\/support[/?]/.test(input) &&
        !headers.has('X-Workspace-Slug')
      ) {
        headers.set('X-Workspace-Slug', activeSlug);
      }
      init.headers = headers;
    }
    return _pazoOrigFetch.call(this, input, init);
  };
}

// ESTADO GLOBAL
let conversations = [];
let activePhone = null;
let activeConversationId = null;
let activeChannel: ChatChannel = 'whatsapp';
let channelRevision = 0;
let activeAiPaused = false;
let appointments = [];
let professionals = [];
let currentConfig = null;
let currentUser = null;

// Explicit bridge while the remaining dashboard pages migrate to modules.
window.pazoState = {
  get conversations() {
    return conversations;
  },
  set conversations(v) {
    conversations = v;
  },
  get activePhone() {
    return activePhone;
  },
  set activePhone(v) {
    activePhone = v;
  },
  get activeConversationId() {
    return activeConversationId;
  },
  set activeConversationId(v) {
    activeConversationId = v;
  },
  get activeChannel() {
    return activeChannel;
  },
  set activeChannel(v: ChatChannel) {
    if (v !== activeChannel) channelRevision++;
    activeChannel = v;
  },
  get channelRevision() {
    return channelRevision;
  },
  get activeAiPaused() {
    return activeAiPaused;
  },
  set activeAiPaused(v) {
    activeAiPaused = v;
  },
  get appointments() {
    return appointments;
  },
  set appointments(v) {
    appointments = v;
  },
  get professionals() {
    return professionals;
  },
  set professionals(v) {
    professionals = v;
  },
  get currentConfig() {
    return currentConfig;
  },
  set currentConfig(v) {
    currentConfig = v;
  },
  get currentUser() {
    return currentUser;
  },
  set currentUser(v) {
    currentUser = v;
  },
  get highestKnownMsgId() {
    return highestKnownMsgId;
  },
  set highestKnownMsgId(v) {
    highestKnownMsgId = v;
  },
  get highestActiveMsgId() {
    return highestActiveMsgId;
  },
  set highestActiveMsgId(v) {
    highestActiveMsgId = v;
  },
};

// Otimização de polling
let highestKnownMsgId = 0;
let highestActiveMsgId = 0;
let polledMedia = { conversationId: null, ready: 0 };
let isPollingBusy = false;
let pollingInterval = null;
let onboardingRefreshInterval = null;

// 1. TEMA (DARK / LIGHT)
function initTheme() {
  const savedTheme = localStorage.getItem('pazo_theme');
  if (savedTheme === 'light') {
    document.documentElement.classList.remove('dark');
    document.getElementById('themeIcon').className = 'fa-solid fa-sun';
  } else {
    document.documentElement.classList.add('dark');
    document.getElementById('themeIcon').className = 'fa-solid fa-moon';
  }
}

function toggleTheme() {
  const isDark = document.documentElement.classList.toggle('dark');
  localStorage.setItem('pazo_theme', isDark ? 'dark' : 'light');
  document.getElementById('themeIcon').className = isDark ? 'fa-solid fa-moon' : 'fa-solid fa-sun';
}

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

const sidebar = document.getElementById('verticalMenuContainer');
const desktopSidebar = window.matchMedia('(min-width:861px)');
const sidebarModeStorageKey = 'pazo_sidebar_mode';
function setSidebarMode(collapsed: boolean) {
  document.body.classList.toggle('pazo-sidebar-collapsed', collapsed);
  sidebar?.classList.remove('pazo-sidebar-peek');
  const trigger = document.getElementById('sidebarCollapseTrigger');
  const label = collapsed ? 'Expandir menu' : 'Recolher menu';
  if (trigger) {
    trigger.setAttribute('aria-expanded', String(!collapsed));
    trigger.setAttribute('aria-label', label);
    trigger.title = label;
  }
  closeWorkspaceDropdown();
  closeAccountMenu();
}

function restoreSidebarMode() {
  let collapsed = document.body.classList.contains('pazo-sidebar-collapsed');
  try {
    collapsed = localStorage.getItem(sidebarModeStorageKey) === 'dynamic';
  } catch {}
  setSidebarMode(collapsed);
}

function toggleSidebarCollapse() {
  const collapsed = !document.body.classList.contains('pazo-sidebar-collapsed');
  setSidebarMode(collapsed);
  try {
    localStorage.setItem(sidebarModeStorageKey, collapsed ? 'dynamic' : 'fixed');
  } catch {}
}

restoreSidebarMode();
window.addEventListener('pageshow', (event) => {
  if (event.persisted) restoreSidebarMode();
});

function isDynamicSidebarEnabled() {
  return desktopSidebar.matches && document.body.classList.contains('pazo-sidebar-collapsed');
}
sidebar?.addEventListener('pointerover', (event) => {
  if (event.pointerType === 'mouse' && isDynamicSidebarEnabled()) {
    const expanded = !event.target.closest('#sidebarCollapseTrigger');
    if (!expanded) closeWorkspaceDropdown();
    sidebar.classList.toggle('pazo-sidebar-peek', expanded);
  }
});
sidebar?.addEventListener('pointerleave', (event) => {
  if (event.pointerType !== 'mouse') return;
  if (isDynamicSidebarEnabled()) closeWorkspaceDropdown();
  sidebar.classList.remove('pazo-sidebar-peek');
});
function toggleVerticalMenu(event) {
  event.stopPropagation();
  const open = document.body.classList.toggle('pazo-nav-open');
  document.getElementById('verticalMenuTrigger').setAttribute('aria-expanded', String(open));
}
function closeVerticalMenu() {
  document.body.classList.remove('pazo-nav-open');
  document.getElementById('verticalMenuTrigger')?.setAttribute('aria-expanded', 'false');
}
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (document.body.classList.contains('pazo-nav-open')) {
      closeVerticalMenu();
      document.getElementById('verticalMenuTrigger')?.focus();
    }
    closeWorkspaceDropdown();
    closeCreateWorkspaceModal();
    window.closeTeamEditMemberModal?.();
  }
});
let lastNavHash = typeof location !== 'undefined' ? location.hash : '';
let isNavigating = false;
const conversationChannel = document.getElementById('conversationChannel');

function isTeamPortal() {
  return window.__PAZO_CONTEXT__?.portal?.kind === 'team';
}
function isTeamMember() {
  return isTeamPortal() && window.__PAZO_CONTEXT__?.portal?.teamRole === 'member';
}
function teamNavAvailable() {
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

function navigationTabFromHash() {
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
  return currentUser?.canManageWorkspace ? 'regras' : 'conversas';
}

function replaceNavigationHash(hash: string) {
  lastNavHash = hash;
  if (location.hash !== hash) {
    history.replaceState(null, '', location.pathname + location.search + hash);
  }
}

function selectNavigationTab(tabId: string, ...params: unknown[]) {
  if (isNavigating) return;
  isNavigating = true;
  try {
    const hasWorkspace = isWorkspaceSelected();
    tabId = window.pazoData.navigation.canonicalDashboardTab(tabId);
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
      const userSlug = window.__PAZO_CONTEXT__?.userSlug || currentUser?.slug;
      location.assign(window.pazoData.navigation.accountOverviewPath(userSlug));
      return;
    }

    if (route) tabId = route.view;
    if (!Object.hasOwn(pazoPages, tabId)) return;
    function fallback() {
      tabId = 'chat';
      route = channelRoute(
        window.pazoData.navigation.conversationTab(route?.channel || activeChannel),
      );
    }
    if (tabId === 'plan' && (isTeamPortal() || !currentUser?.canManageBilling)) fallback();
    if (tabId === 'followup' && !followupAvailable()) {
      showToast('O Follow-up não está disponível neste negócio.', 'amber');
      fallback();
    }
    if (hasWorkspace) {
      const modules = window.currentAccess?.modules;
      if (tabId === 'agenda/profissionais') {
        if (modules?.agenda !== true) fallback();
        else if (!currentUser?.canManageWorkspace || isSoloWorkspace()) tabId = 'agenda';
      }
      if (
        !currentUser?.canManageWorkspace &&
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
    if (previousView !== tabId) window.closeProfessionalsModal?.(false);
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
      const config = currentUser?.canManageWorkspace ? window.loadClinicConfig?.() : undefined;
      void Promise.resolve(config).then(() => loadProfessionals());
      loadAppointments();
      focusField();
    } else if (tabId === 'agenda/profissionais' && hasWorkspace) {
      void loadProfessionals().then(() => focusField());
    } else if (tabId === 'unavailable') {
      document.getElementById('unavailableMessage')?.focus();
    } else if (tabId === 'overview') {
      void window.loadOverviewView?.();
    } else if (tabId === 'tracking') {
      void window.loadTrackingView?.();
    } else if (tabId === 'crm') {
      void window.loadCrmView?.();
    } else if (tabId === 'followup') {
      void window.loadFollowupView?.();
    } else if (tabId === 'settings' && hasWorkspace && route) {
      const loaded =
        route.channel === 'instagram' ? window.loadInstagramStatus?.() : loadClinicSettingsView();
      void Promise.resolve(loaded).then(() => focusField());
    } else if (tabId === 'workspace-settings' && hasWorkspace) {
      const settings = loadWorkspaceSettingsView();
      const config = loadClinicConfig();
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
      chatLoad = window.openChannelChat?.(route.channel, options?.conversationId);
    }
    syncWorkspaceGatingUI();
    window.pazoUI?.refresh();
    return chatLoad;
  } finally {
    isNavigating = false;
  }
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && document.body.dataset.view === 'agenda') void window.loadAppointments?.();
});

window.addEventListener('hashchange', () => {
  if (location.hash === lastNavHash) return;
  if (currentUser) selectNavigationTab(navigationTabFromHash());
  else normalizeDashboardHash();
});

function normalizeDashboardHash() {
  const isAccountOverview =
    window.__PAZO_CONTEXT__?.userSlug && window.__PAZO_CONTEXT__.workspaceSlug === '';
  const allowedOverviewHashes = isTeamPortal() ? ['#account'] : ['#account', '#equipe'];
  replaceNavigationHash(
    isAccountOverview && !allowedOverviewHashes.includes(location.hash) ? '' : location.hash,
  );
}

// 3. INICIALIZAÇÃO GERAL
async function loadCurrentUser() {
  try {
    const workspaceSlug = window.__PAZO_CONTEXT__?.workspaceSlug;
    const options =
      typeof workspaceSlug === 'string'
        ? { headers: { 'X-Workspace-Slug': workspaceSlug } }
        : undefined;
    const res = await fetch('/api/auth/me', options);
    if (res.status === 401) {
      window.location.href = '/login';
      return false;
    }
    if (!res.ok) throw new Error('Falha ao consultar a conta (' + res.status + ').');
    const data = await res.json();
    if (data && data.user) {
      currentUser = data.user;
      if (data.portal && window.__PAZO_CONTEXT__) {
        window.__PAZO_CONTEXT__.portal = data.portal;
      }
      window.currentAccess = data.access || null;
      if (data.access && typeof window.renderOnboarding === 'function') window.renderOnboarding();
      syncWorkspaceGatingUI();
      const nameEl = document.getElementById('topUserName');
      const emailEl = document.getElementById('topUserEmail');

      if (nameEl) nameEl.innerText = data.user.name || 'Sua conta';
      const accountName = document.getElementById('headerAccountName');
      if (accountName)
        accountName.textContent = (data.user.name || 'Sua conta')
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .join(' ')
          .toLocaleUpperCase('pt-BR');
      if (emailEl) emailEl.innerText = data.user.email || '';
      const accountEmail = document.getElementById('accountEmail');
      if (accountEmail) accountEmail.value = data.user.email || '';
      return true;
    }
    throw new Error('Resposta inválida ao consultar a conta.');
  } catch (err) {
    currentUser = null;
    syncConnectionStatus(isWorkspaceSelected(), false, true);
    console.error('Erro ao carregar usuário logado:', err);
    showToast(
      'Não foi possível carregar sua conta. Recarregue a página para tentar novamente.',
      'rose',
    );
    return false;
  }
}

async function init() {
  initTheme();
  normalizeDashboardHash();

  const ok = await loadCurrentUser();
  if (!ok) return;
  startLiveBrasiliaSync();
  await loadSidebarWorkspaces();
  if (isWorkspaceSelected()) {
    if (window.currentAccess?.can_read_history) startPolling();
  }
  const tab = navigationTabFromHash();
  const instagramReturn =
    !location.hash &&
    isWorkspaceSelected() &&
    new URLSearchParams(location.search).has('instagram_connection');
  selectNavigationTab(instagramReturn ? 'instagram-conexao' : tab);
  revealAccountEntry();
  syncWorkspaceGatingUI();
  if (onboardingRefreshInterval) clearInterval(onboardingRefreshInterval);
  onboardingRefreshInterval = setInterval(() => {
    if (document.hidden || !isWorkspaceSelected()) return;
    void loadOnboarding({ background: true });
    if (document.body.dataset.view === 'agenda') void window.loadAppointments?.();
  }, 30000);
}

// 7. LOGOUT
async function handleLogout() {
  await window.pazoUI.runConfirmedAction(
    {
      title: 'Sair da conta?',
      action: 'Sair da conta',
      opener: document.getElementById('accountMenuTrigger'),
    },
    async () => {
      try {
        const response = await fetch('/api/auth/logout', { method: 'POST' });
        if (!response.ok) throw new Error();
        const accountSlug = window.__PAZO_CONTEXT__?.userSlug;
        if (accountSlug) {
          try {
            sessionStorage.removeItem('pazo_support_open:' + accountSlug);
            sessionStorage.removeItem('pazo_support_selection:' + accountSlug);
          } catch {}
        }
        window.location.href = '/login';
      } catch {
        showToast('Não foi possível sair da conta. Tente novamente.', 'rose');
      }
    },
  );
}

// 9. POLLING DE SINCRONIZAÇÃO EM SEGUNDO PLANO (1 ROW READ)
function startPolling() {
  if (pollingInterval) clearInterval(pollingInterval);
  pollingInterval = setInterval(checkSync, 3500);
}

async function checkSync() {
  if (isPollingBusy || document.hidden || document.body.dataset.view !== 'chat') return;
  if (!window.currentAccess?.can_read_history) return;
  isPollingBusy = true;
  try {
    const conversationId = activeConversationId;
    const channel = activeChannel;
    const revision = channelRevision;
    const res = await window.pazoData.chat.sync(
      { conversationId, lastId: highestKnownMsgId, activeMessageId: highestActiveMsgId },
      channel,
    );
    if (!res.ok) return;
    const data = await res.json();
    if (revision !== channelRevision || document.body.dataset.view !== 'chat') return;
    if (data.server_time) syncServerTime(data.server_time);

    if (data.has_new_global) {
      highestKnownMsgId = data.latest_id;
      await loadConversations(true);
    }
    if (revision !== channelRevision || !conversationId || conversationId !== activeConversationId)
      return;

    const target = conversations.find((c) => c.id === conversationId);
    if (
      target &&
      channel === 'instagram' &&
      typeof data.active_can_send === 'boolean' &&
      Boolean(target.can_send) !== data.active_can_send
    ) {
      target.can_send = data.active_can_send;
      window.updateChatComposer?.();
      updateAiStatusUI();
      renderConversationList();
    }
    const reason = data.active_handoff_reason ?? null;
    const pauseChanged =
      typeof data.active_ai_paused === 'boolean' &&
      (activeAiPaused !== data.active_ai_paused || (target?.handoff_reason ?? null) !== reason);
    if (pauseChanged) {
      activeAiPaused = data.active_ai_paused;
      if (target) {
        target.ai_paused = activeAiPaused ? 1 : 0;
        target.handoff_reason = reason;
        target.handoff_at = data.active_handoff_at ?? null;
      }
      updateAiStatusUI();
      renderConversationList();
    }

    const previousMedia = polledMedia.conversationId === conversationId ? polledMedia.ready : 0;
    const ready = data.active_media_ready ?? 0;
    if (data.has_new_active || previousMedia !== ready) {
      await loadActiveMessages();
    }
    polledMedia = { conversationId, ready };
  } catch (err) {
    // Silêncio em polling
  } finally {
    isPollingBusy = false;
  }
}

// 10. UTILITÁRIOS
let toastTimer: ReturnType<typeof setTimeout>;
function showToast(msg, color = 'emerald') {
  if (typeof window !== 'undefined' && window.showToast && window.showToast !== showToast) {
    return window.showToast(msg, color);
  }
  const toast = document.getElementById('toastNotification');
  const toastMsg = document.getElementById('toastMsg');
  const toastIcon = document.getElementById('toastIcon');

  if (!toast || !toastMsg) return;

  toastMsg.textContent = msg;
  if (color === 'amber') {
    toast.dataset.toastTone = 'warning';
    toastIcon.className = 'fa-solid fa-triangle-exclamation pazo-toast-icon is-warning';
  } else if (color === 'rose') {
    toast.dataset.toastTone = 'error';
    toastIcon.className = 'fa-solid fa-circle-exclamation pazo-toast-icon is-error';
  } else {
    toast.dataset.toastTone = 'success';
    toastIcon.className = 'fa-solid fa-circle-check pazo-toast-icon is-success';
  }

  toast.classList.remove('translate-y-20', 'opacity-0');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add('translate-y-20', 'opacity-0');
  }, 3000);
}

// -------------------------------------------------------------------------
// 10. SINCRONIZAÇÃO E FORMATAÇÃO DE DATA E HORA (ESTILO WHATSAPP 24H BRASÍLIA)
// -------------------------------------------------------------------------
let serverClockDelta = 0;
let liveClockInterval = null;

function syncServerTime(serverIsoString) {
  if (!serverIsoString) return;
  const srv = new Date(serverIsoString).getTime();
  if (!isNaN(srv)) {
    serverClockDelta = srv - Date.now();
    updateLiveBrasiliaClock();
  }
}

function getNowBrasilia() {
  return new Date(Date.now() + serverClockDelta);
}

function parseIsoDate(isoString) {
  if (!isoString) return null;
  let s = String(isoString).trim();
  if (!s) return null;
  if (s.includes(' ') && !s.includes('T')) s = s.replace(' ', 'T');
  if (!s.endsWith('Z') && !/[+-]\d{2}:?\d{2}$/.test(s)) s += 'Z';
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

function getBrasiliaDateParts(d) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const ymd = formatter.format(d);
  const [year, month, day] = ymd.split('-').map(Number);
  return { key: ymd, dateObj: new Date(year, month - 1, day) };
}

function getBrasiliaDateKey(d) {
  return getBrasiliaDateParts(d).key;
}

function capitalizeFirst(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function formatMessageTime(isoString) {
  const d = parseIsoDate(isoString);
  if (!d) return '';
  return d.toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatConversationItemTime(isoString) {
  const d = parseIsoDate(isoString);
  if (!d) return '';
  const now = getNowBrasilia();
  const bMsgDate = getBrasiliaDateParts(d);
  const bNowDate = getBrasiliaDateParts(now);

  const diffDays = Math.round((bNowDate.dateObj.getTime() - bMsgDate.dateObj.getTime()) / 86400000);

  if (diffDays <= 0) {
    return d.toLocaleTimeString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } else if (diffDays === 1) {
    return 'Ontem';
  } else if (diffDays > 1 && diffDays < 7) {
    const weekday = d.toLocaleDateString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      weekday: 'short',
    });
    return capitalizeFirst(weekday.replace('.', ''));
  } else {
    return d.toLocaleDateString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
    });
  }
}

function getWhatsAppDateDividerLabel(d) {
  if (!d || isNaN(d.getTime())) return '';
  const now = getNowBrasilia();
  const bMsgDate = getBrasiliaDateParts(d);
  const bNowDate = getBrasiliaDateParts(now);

  const diffDays = Math.round((bNowDate.dateObj.getTime() - bMsgDate.dateObj.getTime()) / 86400000);

  if (diffDays <= 0) {
    return 'Hoje';
  } else if (diffDays === 1) {
    return 'Ontem';
  } else if (diffDays > 1 && diffDays < 7) {
    const weekday = d.toLocaleDateString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      weekday: 'long',
    });
    return capitalizeFirst(weekday);
  } else {
    return d.toLocaleDateString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }
}

function updateLiveBrasiliaClock() {
  const now = getNowBrasilia();

  const timeStr = now.toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const shortTimeStr = now.toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const weekday = now
    .toLocaleDateString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      weekday: 'short',
    })
    .replace('.', '');
  const dayMonth = now.toLocaleDateString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
  });
  const fullDateStr = `${capitalizeFirst(weekday)}, ${dayMonth}`;

  const elClock = document.getElementById('liveBrasiliaClock');
  if (elClock) elClock.innerText = timeStr;

  const elDate = document.getElementById('liveBrasiliaDate');
  if (elDate) elDate.innerText = fullDateStr;
}

function startLiveBrasiliaSync() {
  updateLiveBrasiliaClock();
  if (!liveClockInterval) {
    liveClockInterval = setInterval(updateLiveBrasiliaClock, 1000);
  }
  fetchServerTime();
}

async function fetchServerTime() {
  try {
    const res = await fetch('/api/time');
    const data = await res.json();
    if (data.server_time) {
      syncServerTime(data.server_time);
    }
  } catch (e) {
    // Fallback para relógio local com timezone America/Sao_Paulo
  }
}

const formatTime = formatMessageTime;

function revealAccountEntry() {
  const root = document.documentElement;
  const finish = () => {
    root.classList.remove('pazo-entry-pending', 'pazo-entry-revealing');
    try {
      sessionStorage.removeItem('pazo_entry_reveal');
    } catch {}
  };
  if (
    !root.classList.contains('pazo-entry-pending') ||
    (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  ) {
    finish();
    return;
  }
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      root.classList.remove('pazo-entry-pending');
      root.classList.add('pazo-entry-revealing');
      setTimeout(finish, 550);
    }),
  );
}

function closeAccountMenu() {
  document.getElementById('accountQuickMenu')?.classList.add('hidden');
  document.getElementById('accountMenuTrigger')?.setAttribute('aria-expanded', 'false');
}
function toggleAccountMenu() {
  const menu = document.getElementById('accountQuickMenu'),
    trigger = document.getElementById('accountMenuTrigger');
  if (!menu.classList.contains('hidden')) {
    closeAccountMenu();
    return;
  }
  closeHeaderPopover();
  updateAccountThemeLabel();
  const rect = trigger.getBoundingClientRect();
  menu.classList.remove('hidden');
  const top = rect.bottom + 8;
  menu.style.maxHeight = Math.max(0, innerHeight - top - 8) + 'px';
  menu.style.right = Math.max(8, innerWidth - rect.right) + 'px';
  menu.style.top = top + 'px';
  trigger.setAttribute('aria-expanded', 'true');
  menu.querySelector('button').focus({ preventScroll: true });
}
function accountMenuNavigate(tab, plan = false) {
  selectNavigationTab(tab);
  if (plan) document.getElementById('plano').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
document.addEventListener('click', (event) => {
  if (!event.target.closest('#accountQuickMenu,#accountMenuTrigger')) closeAccountMenu();
});
document.addEventListener('keydown', (event) => {
  const menu = document.getElementById('accountQuickMenu');
  if (!menu || menu.classList.contains('hidden')) return;
  if (event.key === 'Escape') {
    closeAccountMenu();
    document.getElementById('accountMenuTrigger').focus();
  } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('button'));
    if (!items.length) return;
    let i =
      document.activeElement instanceof HTMLButtonElement
        ? items.indexOf(document.activeElement)
        : -1;
    i =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : (i + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[i].focus();
  }
});
window.addEventListener('resize', closeAccountMenu);

document.addEventListener(
  'click',
  (event: MouseEvent) => {
    const summary = event.target?.closest?.('details:not([data-collapsible]) > summary');
    if (summary && summary.closest('.pazo-dashboard, .pazo-view-content, main')) {
      event.preventDefault();
    }
  },
  true,
);

document.addEventListener(
  'keydown',
  (event: KeyboardEvent) => {
    if (event.key === ' ' || event.key === 'Enter') {
      const summary = event.target?.closest?.('details:not([data-collapsible]) > summary');
      if (summary && summary.closest('.pazo-dashboard, .pazo-view-content, main')) {
        event.preventDefault();
      }
    }
  },
  true,
);

document.addEventListener(
  'toggle',
  (event: Event) => {
    const details = event.target instanceof HTMLDetailsElement ? event.target : null;
    if (
      details &&
      details.matches('details:not([data-collapsible])') &&
      details.closest('.pazo-dashboard, .pazo-view-content, main')
    ) {
      if (!details.open) details.open = true;
    }
  },
  true,
);

function updateAccountThemeLabel() {
  const label = document.getElementById('accountThemeLabel');
  if (label)
    label.textContent = document.documentElement.classList.contains('dark')
      ? 'Modo claro'
      : 'Modo escuro';
}

let openHeaderPopover: Element | null = null;

function closeHeaderPopover(restoreFocus = false) {
  if (!openHeaderPopover) return;
  const trigger = openHeaderPopover;
  openHeaderPopover = null;
  document.getElementById(trigger.getAttribute('aria-controls')).hidden = true;
  trigger.setAttribute('aria-expanded', 'false');
  if (restoreFocus) trigger.focus();
}

for (const trigger of document.querySelectorAll('[data-header-popover]')) {
  trigger.addEventListener('click', () => {
    const wasOpen = openHeaderPopover === trigger;
    closeHeaderPopover();
    if (wasOpen) return;
    closeAccountMenu();
    closeVerticalMenu();
    document.getElementById(trigger.getAttribute('aria-controls')).hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    openHeaderPopover = trigger;
  });
}

document.addEventListener('click', (event) => {
  if (!openHeaderPopover || !(event.target instanceof Node)) return;
  const panel = document.getElementById(openHeaderPopover.getAttribute('aria-controls'));
  if (!openHeaderPopover.contains(event.target) && !panel.contains(event.target))
    closeHeaderPopover();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeHeaderPopover(true);
});

const connectionRows = document.querySelectorAll('[data-connection-channel]');
for (const row of connectionRows) {
  row.addEventListener('click', () => {
    closeHeaderPopover(true);
    const ch = row.dataset.connectionChannel;
    if (ch === 'whatsapp' || ch === 'instagram') {
      selectNavigationTab(window.pazoData.navigation.connectionTab(ch));
    }
  });
}

function syncConnectionStatus(hasWorkspace: boolean, canManage: boolean, failed = false) {
  const neutral = document.getElementById('connectionStatusNeutral');
  const message = document.getElementById('connectionStatusMessage');
  const channels = document.getElementById('connectionStatusChannels');
  if (!neutral || !message || !channels) return;

  const status = hasWorkspace ? window.currentAccess?.channels : null;
  neutral.hidden = hasWorkspace;
  channels.hidden = !status;
  message.hidden = Boolean(status);
  message.textContent = !hasWorkspace
    ? 'Selecione um negócio para ver as conexões.'
    : failed
      ? 'Não foi possível verificar as conexões.'
      : 'Verificando conexões…';
  for (const row of connectionRows) {
    row.disabled = !canManage;
    const connected = status?.[row.dataset.connectionChannel]?.connected;
    const icon = row.querySelector('.pazo-connection-state');
    icon.className =
      'pazo-connection-state fa-solid ' +
      (connected === true
        ? 'fa-check is-connected'
        : connected === false
          ? 'fa-xmark is-disconnected'
          : 'fa-minus');
    row.querySelector('[data-connection-label]').textContent =
      connected === true
        ? 'Conectado'
        : connected === false
          ? 'Desconectado'
          : 'Status indisponível';
  }
}

// =========================================================================
// GESTÃO DINÂMICA DE WORKSPACES & SELETOR DO MENU LATERAL
// =========================================================================
type SidebarWorkspace = Pick<
  import('../shared/types').WorkspaceSummary,
  'id' | 'slug' | 'name' | 'is_owner' | 'role' | 'team_structure'
>;
let availableWorkspaces: SidebarWorkspace[] | null = null;
let currentActiveWorkspace: SidebarWorkspace | null = null;
let hasTeamDirectory = false;

function followupAvailable() {
  return (
    currentUser?.canManageWorkspace === true && window.currentAccess?.modules?.followup === true
  );
}

function isWorkspaceSelected() {
  const user =
    typeof currentUser !== 'undefined' && currentUser ? currentUser : window.currentUser || null;
  if (window.__PAZO_CONTEXT__ && typeof window.__PAZO_CONTEXT__.workspaceSlug === 'string') {
    if (window.__PAZO_CONTEXT__.workspaceSlug !== '') return true;
    if (!window.__PAZO_CONTEXT__.userSlug && user?.tenantId) return true;
    return false;
  }
  return Boolean(user?.activeWorkspaceSlug || user?.tenantId);
}

async function loadSidebarWorkspaces() {
  try {
    const res = await fetch('/api/workspaces');
    if (!res.ok) throw new Error('Falha ao consultar os negócios (' + res.status + ').');
    const data = await res.json();
    if (!Array.isArray(data.workspaces))
      throw new Error('Resposta inválida ao consultar os negócios.');
    availableWorkspaces = data.workspaces;
    hasTeamDirectory = data.hasTeamDirectory === true;
    if (data.userSlug && window.__PAZO_CONTEXT__) {
      window.__PAZO_CONTEXT__.userSlug = data.userSlug;
    }
    syncWorkspaceGatingUI();
    renderSidebarWorkspaces();
    const empty = availableWorkspaces.length === 0;
    document.getElementById('overviewEmptyState').hidden = !empty;
    document.getElementById('overviewContent').hidden = empty;
  } catch (err) {
    console.debug('Falha ao carregar workspaces:', err);
  }
}

function renderSidebarWorkspaces() {
  const currentSlug = window.__PAZO_CONTEXT__?.workspaceSlug || '';
  currentActiveWorkspace = currentSlug
    ? (availableWorkspaces?.find((ws) => ws.slug === currentSlug || ws.id === currentSlug) ?? null)
    : null;

  const labelEl = document.getElementById('sidebarWsLabel');
  const iconEl = document.getElementById('sidebarWsIcon');

  if (labelEl) {
    if (currentActiveWorkspace) {
      labelEl.textContent = currentActiveWorkspace.name || 'Meu negócio';
      renderHtml(iconEl, html`<i class="fa-solid fa-cube text-[var(--pazo-accent)]"></i>`);
    } else {
      labelEl.textContent = 'Selecione um negócio';
      renderHtml(iconEl, html`<i class="fa-solid fa-layer-group"></i>`);
    }
  }

  const workspaceName = document.getElementById('homeWorkspaceName');
  if (workspaceName) workspaceName.textContent = currentActiveWorkspace?.name || 'Meu negócio';

  const list = document.getElementById('sidebarWorkspacesList');
  if (!list) return;
  const workspaces = availableWorkspaces ?? [];
  renderHtml(
    list,
    workspaces.length
      ? html`${workspaces.map((ws) => {
          const isCurrent = currentActiveWorkspace === ws;
          return html`<button
            type="button"
            class="pazo-workspace-option${isCurrent ? ' is-selected' : ''}"
            data-workspace-slug="${ws.slug || ws.id}"
          >
            <span class="min-w-0 flex-1 truncate">${ws.name}</span>
            ${isCurrent ? html`<i class="fa-solid fa-check" aria-hidden="true"></i>` : ''}
          </button>`;
        })}`
      : html`<p class="pazo-field-hint p-2">Nenhum negócio encontrado.</p>`,
  );
}

function workspaceTeamStructure(): 'solo' | 'team' | null {
  const structure =
    window.currentAccess?.team_structure ?? window.pazoState?.currentConfig?.team_structure;
  return structure === 'solo' || structure === 'team' ? structure : null;
}

function isSoloWorkspace(): boolean {
  return workspaceTeamStructure() === 'solo';
}

function syncSettingsWarningBadge() {
  const icon = document.getElementById('workspaceSettingsWarningIcon');
  const btn = document.getElementById('workspaceSettingsIconBtn');
  if (!icon || !btn) return;
  const hasWs = isWorkspaceSelected();
  const canManage = hasWs && currentUser?.canManageWorkspace === true;
  let missing: string[] = [];
  if (hasWs && canManage) {
    if (Array.isArray(window.currentAccess?.settings_missing)) {
      missing = window.currentAccess.settings_missing;
    } else if (
      window.pazoState?.currentConfig &&
      typeof window.pazoData?.workspaceSettingsMissing === 'function'
    ) {
      missing = window.pazoData.workspaceSettingsMissing(
        window.pazoState.currentConfig,
        window.currentAccess?.modules,
      );
    }
  }
  const incomplete = hasWs && canManage && missing.length > 0;
  icon.hidden = !incomplete;
  if (incomplete) {
    const detail = 'Faltam informações em Configurações: ' + missing.join(', ');
    btn.title = detail;
    icon.title = detail;
    btn.setAttribute('aria-label', 'Configurações — ' + detail);
  } else {
    btn.title = 'Configurações';
    icon.title = '';
    btn.setAttribute('aria-label', 'Configurações');
  }
}

function syncAdaptiveTeamCopy() {
  const mode = workspaceTeamStructure();
  const solo = mode === 'solo';
  const team = mode === 'team';

  if (typeof window.pazoData?.ruleObjectiveSummary === 'function') {
    for (const btn of document.querySelectorAll('[data-rule-objective-help]')) {
      const key = btn.dataset.ruleObjectiveHelp;
      if (
        key === 'schedule_service' ||
        key === 'qualify_handoff' ||
        key === 'sell_link' ||
        key === 'support_triage'
      ) {
        btn.dataset.pazoHelp = window.pazoData.ruleObjectiveSummary(key, mode);
      }
    }
  }

  const catalogHelpText = solo
    ? 'Marcado: a IA continua priorizando as ofertas da regra selecionada, mas também pode vender ou agendar outros produtos e serviços do catálogo caso o cliente peça uma alternativa.\n\nDesmarcado: a IA ainda pode tirar dúvidas sobre qualquer item do catálogo, mas não vende nem agenda itens fora da regra — se o cliente insistir, ela orienta ou encaminha para você.'
    : team
      ? 'Marcado: a IA continua priorizando as ofertas da regra selecionada, mas também pode vender ou agendar outros produtos e serviços do catálogo caso o cliente peça uma alternativa.\n\nDesmarcado: a IA ainda pode tirar dúvidas sobre qualquer item do catálogo, mas não vende nem agenda itens fora da regra — se o cliente insistir, ela orienta ou encaminha para a sua equipe.'
      : 'Marcado: a IA continua priorizando as ofertas da regra selecionada, mas também pode vender ou agendar outros produtos e serviços do catálogo caso o cliente peça uma alternativa.\n\nDesmarcado: a IA ainda pode tirar dúvidas sobre qualquer item do catálogo, mas não vende nem agenda itens fora da regra — se o cliente insistir, ela orienta ou encaminha para você ou sua equipe.';
  for (const btn of document.querySelectorAll('[data-allow-catalog-help]')) {
    btn.dataset.pazoHelp = catalogHelpText;
  }

  let fallbackChanged = false;
  for (const opt of document.querySelectorAll('[data-fallback-option="wait"]')) {
    const next = solo
      ? 'Pedir para aguardar o seu retorno no mesmo chat (ou avisar sobre o seu horário de atendimento)'
      : 'Pedir para aguardar um especialista no mesmo chat (ou avisar sobre o horário comercial)';
    if (opt.textContent !== next) {
      opt.textContent = next;
      fallbackChanged = true;
    }
  }
  for (const opt of document.querySelectorAll('[data-fallback-option="support"]')) {
    const next = solo
      ? 'Pedir para entrar em contato no seu WhatsApp (enviando o link com a dúvida)'
      : 'Pedir para entrar em contato com o suporte especializado (enviando o link com a dúvida)';
    if (opt.textContent !== next) {
      opt.textContent = next;
      fallbackChanged = true;
    }
  }
  if (fallbackChanged) window.pazoUI?.refresh?.();

  const chatLockTitle = document.getElementById('chatCrucialLockTitle');
  if (chatLockTitle)
    chatLockTitle.textContent = solo
      ? 'A IA precisa conhecer o seu trabalho'
      : 'A IA precisa conhecer seu negócio';
  const chatScheduleHint = document.getElementById('chatDirectScheduleHint');
  if (chatScheduleHint)
    chatScheduleHint.textContent = solo
      ? 'Crie um agendamento para este contato diretamente na sua agenda.'
      : 'Crie um agendamento para este contato diretamente na agenda do negócio.';
  const agendaLockTitle = document.getElementById('agendaCrucialLockTitle');
  if (agendaLockTitle)
    agendaLockTitle.textContent = solo
      ? 'Complete suas informações em Configurações'
      : 'Complete as informações em Configurações';
}

function syncWorkspaceGatingUI() {
  const hasWs = isWorkspaceSelected();
  const teamPortal = isTeamPortal();
  const teamMember = isTeamMember();
  const canManage = hasWs && currentUser?.canManageWorkspace === true;
  const modules = window.currentAccess?.modules;
  const trackingEnabled = canManage && modules?.tracking === true;
  const crmEnabled = modules?.crm === true;
  const followupEnabled = hasWs && followupAvailable();
  const solo = hasWs && isSoloWorkspace();
  const workspaceMenu = document.getElementById('verticalMenuDropdown');
  if (workspaceMenu) workspaceMenu.hidden = !hasWs;
  const createWsWrap = document.getElementById('sidebarCreateWorkspaceWrap');
  if (createWsWrap) createWsWrap.hidden = teamPortal;
  const emailEdit = document.getElementById('accountEmailEdit');
  if (emailEdit) emailEdit.hidden = teamPortal;
  syncConnectionStatus(hasWs, canManage);
  for (const item of document.querySelectorAll('[data-nav-channel], [data-channel-admin]'))
    item.hidden = hasWs && !canManage;
  for (const item of document.querySelectorAll('[data-nav-tab]')) {
    const tab = item.dataset.navTab;
    if (tab === 'overview') item.hidden = teamMember;
    if (tab === 'equipe') item.hidden = !teamNavAvailable();
    if (tab === 'plan') item.hidden = teamPortal || !hasWs || !currentUser?.canManageBilling;
    if (tab === 'agenda') item.hidden = hasWs && modules?.agenda !== true;
    if (tab === 'tracking') item.hidden = hasWs && !trackingEnabled;
    if (tab === 'crm') item.hidden = hasWs && !crmEnabled;
    if (tab === 'followup') item.hidden = !followupEnabled;
    if (['regras', 'ativacao', 'offers', 'workspace-settings'].includes(tab))
      item.hidden = hasWs && !canManage;
  }
  const activeTab = document.body.dataset.view;
  if (
    hasWs &&
    ((activeTab === 'tracking' && !trackingEnabled) ||
      (activeTab === 'crm' && !crmEnabled) ||
      (activeTab === 'followup' && !followupEnabled) ||
      (!canManage && activeTab === 'workspace-settings'))
  )
    selectNavigationTab('chat');
  if (
    hasWs &&
    activeTab === 'agenda/profissionais' &&
    (!canManage || modules?.agenda !== true || solo)
  ) {
    selectNavigationTab('agenda');
  }
  window.syncChatTrackingView?.();
  for (const item of document.querySelectorAll('[data-manage-workspace],[data-whatsapp-only]')) {
    const hideForSolo = solo && item.hasAttribute('data-team-only');
    item.classList.toggle(
      'hidden',
      hideForSolo ||
        !canManage ||
        (item.hasAttribute('data-whatsapp-only') && document.body.dataset.channel === 'instagram'),
    );
  }
  for (const item of document.querySelectorAll('[data-team-only]')) {
    item.hidden = solo;
    if (solo) item.classList.add('hidden');
    else if (!item.hasAttribute('data-manage-workspace')) item.classList.remove('hidden');
  }
  syncSettingsWarningBadge();
  syncAdaptiveTeamCopy();
  const emptyChatIcon = document.getElementById('chatEmptyChannelIcon');
  if (emptyChatIcon)
    emptyChatIcon.className =
      'fa-brands fa-' + (document.body.dataset.channel === 'instagram' ? 'instagram' : 'whatsapp');
}

function toggleWorkspaceDropdown(event?: Event) {
  if (event) event.stopPropagation();
  const dropdown = document.getElementById('sidebarWorkspaceDropdown');
  const chevron = document.getElementById('sidebarWsChevron');
  if (!dropdown) return;
  const isCurrentlyOpen = !dropdown.classList.contains('hidden');
  dropdown.classList.toggle('hidden', isCurrentlyOpen);
  if (chevron) chevron.style.transform = isCurrentlyOpen ? 'rotate(0deg)' : 'rotate(180deg)';
  document
    .getElementById('sidebarWorkspaceBtn')
    ?.setAttribute('aria-expanded', String(!isCurrentlyOpen));
}

function closeWorkspaceDropdown() {
  const dropdown = document.getElementById('sidebarWorkspaceDropdown');
  if (dropdown && !dropdown.classList.contains('hidden')) {
    dropdown.classList.add('hidden');
    const chevron = document.getElementById('sidebarWsChevron');
    if (chevron) chevron.style.transform = 'rotate(0deg)';
    document.getElementById('sidebarWorkspaceBtn')?.setAttribute('aria-expanded', 'false');
  }
}

function navigateToWorkspace(targetSlug: string, sectionHash = '') {
  closeWorkspaceDropdown();
  const workspace = availableWorkspaces?.find(
    (item) => item.slug === targetSlug || item.id === targetSlug,
  );
  const hash = sectionHash || (workspace?.role === 'member' ? '#conversas' : '#regras');
  const target = workspacePage(targetSlug, hash);
  if (target) location.assign(target);
}

document.getElementById('sidebarWorkspacesList')?.addEventListener('click', (event) => {
  const slug = event.target.closest('button[data-workspace-slug]')?.dataset.workspaceSlug;
  if (!slug) return;
  const view = document.body.dataset.view;
  const sectionHash =
    isWorkspaceSelected() && view && !['unavailable', 'equipe', 'account'].includes(view)
      ? lastNavHash
      : '';
  navigateToWorkspace(slug, sectionHash);
});

function workspacePage(slug, hash = '') {
  const userSlug = window.__PAZO_CONTEXT__?.userSlug || currentUser?.slug;
  return userSlug && slug
    ? `/${encodeURIComponent(userSlug)}/${encodeURIComponent(slug)}${hash}`
    : '';
}

function triggerCreateWorkspaceFromSidebar(event) {
  if (event) event.stopPropagation();
  closeWorkspaceDropdown();
  openCreateWorkspaceModal();
}

function openCreateWorkspaceModal() {
  const modal = document.getElementById('modalCreateWorkspace');
  if (!modal) return;
  modal.classList.remove('hidden');
  const errorBox = document.getElementById('createWsErrorMessage');
  if (errorBox) errorBox.classList.add('hidden');
  document.getElementById('createWsPlanLink')?.classList.add('hidden');
  const nameInput = document.getElementById('newWorkspaceName');
  if (nameInput) {
    nameInput.value = '';
    setTimeout(() => nameInput.focus(), 80);
  }
}

function closeCreateWorkspaceModal() {
  document.getElementById('modalCreateWorkspace')?.classList.add('hidden');
}

async function handleCreateWorkspaceSubmit(event) {
  if (event) event.preventDefault();
  const btn = document.getElementById('btnSubmitCreateWorkspace');
  const nameInput = document.getElementById('newWorkspaceName');
  const planLink = document.getElementById('createWsPlanLink');
  const errorBox = document.getElementById('createWsErrorMessage');
  const errorText = document.getElementById('createWsErrorText');

  const name = (nameInput?.value || '').trim();
  const modules = { agenda: true, tracking: true, crm: true, followup: true, health: false };
  planLink?.classList.add('hidden');

  if (name.length < 2 || name.length > 120) {
    if (errorBox && errorText) {
      errorText.textContent = 'O nome do workspace deve ter entre 2 e 120 caracteres.';
      errorBox.classList.remove('hidden');
    }
    return;
  }

  if (errorBox) errorBox.classList.add('hidden');
  if (btn) {
    btn.disabled = true;
    renderHtml(btn, html`<i class="fa-solid fa-circle-notch fa-spin"></i><span>Criando...</span>`);
  }

  try {
    const res = await fetch('/api/workspaces', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, modules }),
    });
    const data = await res.json();
    if (!res.ok) {
      if (res.status === 403 && data.code === 'WORKSPACE_LIMIT_REACHED') {
        await loadSidebarWorkspaces();
        const ownWorkspace = currentActiveWorkspace?.is_owner
          ? currentActiveWorkspace
          : availableWorkspaces?.find((ws) => ws.is_owner);
        const destination = workspacePage(ownWorkspace?.slug, '#plan');
        if (planLink && destination) {
          planLink.href = destination;
          planLink.classList.remove('hidden');
        }
      }
      throw new Error(data.error || 'Não foi possível criar o workspace.');
    }
    closeCreateWorkspaceModal();
    showToast('Workspace criado com sucesso!', 'emerald');
    await loadSidebarWorkspaces();
    if (data.workspace?.slug) navigateToWorkspace(data.workspace.slug, '#workspace-settings');
  } catch (err) {
    if (errorBox && errorText) {
      errorText.textContent = err.message || 'Erro ao criar workspace.';
      errorBox.classList.remove('hidden');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      renderHtml(btn, html`<span>Criar workspace</span>`);
    }
  }
}

document.addEventListener('click', (event) => {
  if (!event.target.closest('#sidebarWorkspaceWrapper')) {
    closeWorkspaceDropdown();
  }
});

Object.defineProperty(window, 'currentUser', {
  configurable: true,
  get: () => currentUser,
  set: (value) => {
    currentUser = value;
  },
});

Object.assign(window, {
  get conversations() {
    return conversations;
  },
  set conversations(v) {
    conversations = v;
  },
  get activePhone() {
    return activePhone;
  },
  set activePhone(v) {
    activePhone = v;
  },
  get activeConversationId() {
    return activeConversationId;
  },
  set activeConversationId(v) {
    activeConversationId = v;
  },
  get activeAiPaused() {
    return activeAiPaused;
  },
  set activeAiPaused(v) {
    activeAiPaused = v;
  },
  get appointments() {
    return appointments;
  },
  set appointments(v) {
    appointments = v;
  },
  get professionals() {
    return professionals;
  },
  set professionals(v) {
    professionals = v;
  },
  get currentConfig() {
    return currentConfig;
  },
  set currentConfig(v) {
    currentConfig = v;
  },
  get highestKnownMsgId() {
    return highestKnownMsgId;
  },
  set highestKnownMsgId(v) {
    highestKnownMsgId = v;
  },
  get highestActiveMsgId() {
    return highestActiveMsgId;
  },
  set highestActiveMsgId(v) {
    highestActiveMsgId = v;
  },
  get isPollingBusy() {
    return isPollingBusy;
  },
  set isPollingBusy(v) {
    isPollingBusy = v;
  },
  get pollingInterval() {
    return pollingInterval;
  },
  set pollingInterval(v) {
    pollingInterval = v;
  },
  get onboardingRefreshInterval() {
    return onboardingRefreshInterval;
  },
  set onboardingRefreshInterval(v) {
    onboardingRefreshInterval = v;
  },
  initTheme,
  toggleTheme,
  toggleSidebarCollapse,
  toggleVerticalMenu,
  closeVerticalMenu,
  selectNavigationTab,
  loadCurrentUser,
  init,
  handleLogout,
  startPolling,
  checkSync,
  showToast,
  syncServerTime,
  getNowBrasilia,
  parseIsoDate,
  getBrasiliaDateParts,
  getBrasiliaDateKey,
  capitalizeFirst,
  formatMessageTime,
  formatConversationItemTime,
  getWhatsAppDateDividerLabel,
  updateLiveBrasiliaClock,
  startLiveBrasiliaSync,
  fetchServerTime,
  revealAccountEntry,
  closeAccountMenu,
  toggleAccountMenu,
  accountMenuNavigate,
  updateAccountThemeLabel,
  isWorkspaceSelected,
  workspaceTeamStructure,
  isSoloWorkspace,
  syncSettingsWarningBadge,
  syncAdaptiveTeamCopy,
  loadSidebarWorkspaces,
  syncWorkspaceGatingUI,
  toggleWorkspaceDropdown,
  closeWorkspaceDropdown,
  triggerCreateWorkspaceFromSidebar,
  openCreateWorkspaceModal,
  closeCreateWorkspaceModal,
  handleCreateWorkspaceSubmit,
});

document.getElementById('navBackdrop')?.addEventListener('click', () => {
  closeVerticalMenu();
});
document.getElementById('verticalMenuContainer')?.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return;
  const brandLink = event.target.closest<HTMLAnchorElement>('a[data-nav-brand-tab]');
  if (brandLink?.dataset.navBrandTab) {
    event.preventDefault();
    void selectNavigationTab(brandLink.dataset.navBrandTab);
    return;
  }
  const navBtn = event.target.closest<HTMLButtonElement>('button[data-nav-tab]');
  if (navBtn?.dataset.navTab) {
    void selectNavigationTab(navBtn.dataset.navTab);
  }
});
document.getElementById('sidebarWorkspaceBtn')?.addEventListener('click', (event) => {
  toggleWorkspaceDropdown(event);
});
document.getElementById('sidebarBtnCreateWorkspace')?.addEventListener('click', (event) => {
  triggerCreateWorkspaceFromSidebar(event);
});
document.getElementById('sidebarCollapseTrigger')?.addEventListener('click', () => {
  toggleSidebarCollapse();
});
document.getElementById('verticalMenuTrigger')?.addEventListener('click', (event) => {
  toggleVerticalMenu(event);
});
document.getElementById('accountMenuTrigger')?.addEventListener('click', () => {
  toggleAccountMenu();
});
document.getElementById('accountQuickMenu')?.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return;
  const navBtn = event.target.closest<HTMLButtonElement>('button[data-nav-tab]');
  if (navBtn?.dataset.navTab) {
    accountMenuNavigate(navBtn.dataset.navTab);
    return;
  }
  const actionBtn = event.target.closest<HTMLButtonElement>('button[data-account-action]');
  if (!actionBtn) return;
  if (actionBtn.dataset.accountAction === 'toggle-theme') {
    toggleTheme();
    updateAccountThemeLabel();
  } else if (actionBtn.dataset.accountAction === 'logout') {
    closeAccountMenu();
    void handleLogout();
  }
});
document
  .querySelector('.pazo-header-account [data-account-action="logout"]')
  ?.addEventListener('click', () => {
    void handleLogout();
  });
document.getElementById('btnCreateFirstWorkspace')?.addEventListener('click', () => {
  openCreateWorkspaceModal();
});
const modalCreateWorkspaceEl = document.getElementById('modalCreateWorkspace');
modalCreateWorkspaceEl?.addEventListener('click', (event) => {
  if (
    event.target === modalCreateWorkspaceEl ||
    (event.target instanceof Element && event.target.closest('[data-close-create-workspace]'))
  ) {
    closeCreateWorkspaceModal();
  }
});
document.getElementById('formCreateWorkspace')?.addEventListener('submit', (event) => {
  void handleCreateWorkspaceSubmit(event);
});

if (typeof window !== 'undefined') {
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => {
      void init();
    });
  } else if (!window.happyDOM) {
    void init();
  }
}
