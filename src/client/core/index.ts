import {
  openCreateWorkspaceModal,
  closeCreateWorkspaceModal,
  handleCreateWorkspaceSubmit,
} from './workspaces';
import { init, handleLogout } from './session';
import { toggleTheme, updateAccountThemeLabel } from './theme';
import { closeAccountMenu, toggleAccountMenu, accountMenuNavigate } from './navigation';
import { mountSidebar } from './sidebar';

mountSidebar();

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
