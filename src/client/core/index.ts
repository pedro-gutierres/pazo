import {
  isWorkspaceSelected,
  navigateToWorkspace,
  closeWorkspaceDropdown,
  toggleWorkspaceDropdown,
  triggerCreateWorkspaceFromSidebar,
  openCreateWorkspaceModal,
  closeCreateWorkspaceModal,
  handleCreateWorkspaceSubmit,
} from './workspaces';
import { lastNavHash, selectNavigationTab } from './router';
import { init, handleLogout } from './session';
import { toggleTheme, updateAccountThemeLabel } from './theme';
import {
  toggleSidebarCollapse,
  toggleVerticalMenu,
  closeVerticalMenu,
  closeAccountMenu,
  toggleAccountMenu,
  accountMenuNavigate,
} from './navigation';
document.getElementById('sidebarWorkspacesList')?.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return;
  const slug = event.target.closest<HTMLButtonElement>('button[data-workspace-slug]')?.dataset
    .workspaceSlug;
  if (!slug) return;
  const view = document.body.dataset.view;
  const sectionHash =
    isWorkspaceSelected() && view && !['unavailable', 'equipe', 'account'].includes(view)
      ? lastNavHash
      : '';
  navigateToWorkspace(slug, sectionHash);
});

document.addEventListener('click', (event) => {
  if (!(event.target instanceof Element) || !event.target.closest('#sidebarWorkspaceWrapper')) {
    closeWorkspaceDropdown();
  }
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
  .querySelector('.pz-header-account [data-account-action="logout"]')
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
