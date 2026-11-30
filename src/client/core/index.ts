import './fetch';
import {
  isWorkspaceSelected,
  navigateToWorkspace,
  closeWorkspaceDropdown,
  loadSidebarWorkspaces,
  toggleWorkspaceDropdown,
  triggerCreateWorkspaceFromSidebar,
  openCreateWorkspaceModal,
  closeCreateWorkspaceModal,
  handleCreateWorkspaceSubmit,
} from './workspaces';
import { lastNavHash, selectNavigationTab } from './router';
import { coreState } from './state';
import { startPolling, checkSync, pollingState } from './polling';
import { onboardingRefreshIntervalRef, loadCurrentUser, init, handleLogout } from './session';
import { initTheme, toggleTheme, updateAccountThemeLabel } from './theme';
import {
  toggleSidebarCollapse,
  toggleVerticalMenu,
  closeVerticalMenu,
  revealAccountEntry,
  closeAccountMenu,
  toggleAccountMenu,
  accountMenuNavigate,
} from './navigation';
import { showToast } from './feedback';
import {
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
} from './clock';
import {
  workspaceTeamStructure,
  isSoloWorkspace,
  syncSettingsWarningBadge,
  syncAdaptiveTeamCopy,
  syncWorkspaceGatingUI,
} from './workspace-permissions';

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

document.addEventListener('click', (event) => {
  if (!event.target.closest('#sidebarWorkspaceWrapper')) {
    closeWorkspaceDropdown();
  }
});

Object.defineProperty(window, 'currentUser', {
  configurable: true,
  get: () => coreState.currentUser,
  set: (value) => {
    coreState.currentUser = value;
  },
});

Object.assign(window, {
  get conversations() {
    return coreState.conversations;
  },
  set conversations(v) {
    coreState.conversations = v;
  },
  get activePhone() {
    return coreState.activePhone;
  },
  set activePhone(v) {
    coreState.activePhone = v;
  },
  get activeConversationId() {
    return coreState.activeConversationId;
  },
  set activeConversationId(v) {
    coreState.activeConversationId = v;
  },
  get activeAiPaused() {
    return coreState.activeAiPaused;
  },
  set activeAiPaused(v) {
    coreState.activeAiPaused = v;
  },
  get appointments() {
    return coreState.appointments;
  },
  set appointments(v) {
    coreState.appointments = v;
  },
  get professionals() {
    return coreState.professionals;
  },
  set professionals(v) {
    coreState.professionals = v;
  },
  get currentConfig() {
    return coreState.currentConfig;
  },
  set currentConfig(v) {
    coreState.currentConfig = v;
  },
  get highestKnownMsgId() {
    return coreState.highestKnownMsgId;
  },
  set highestKnownMsgId(v) {
    coreState.highestKnownMsgId = v;
  },
  get highestActiveMsgId() {
    return coreState.highestActiveMsgId;
  },
  set highestActiveMsgId(v) {
    coreState.highestActiveMsgId = v;
  },
  get isPollingBusy() {
    return pollingState.isPollingBusy;
  },
  set isPollingBusy(v) {
    pollingState.isPollingBusy = v;
  },
  get pollingInterval() {
    return pollingState.pollingInterval;
  },
  set pollingInterval(v) {
    pollingState.pollingInterval = v;
  },
  get onboardingRefreshInterval() {
    return onboardingRefreshIntervalRef.value;
  },
  set onboardingRefreshInterval(v) {
    onboardingRefreshIntervalRef.value = v;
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
modalCreateWorkspaceEl?.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeCreateWorkspaceModal();
});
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
