import {
  openCreateWorkspaceModal,
  closeCreateWorkspaceModal,
  handleCreateWorkspaceSubmit,
} from './workspaces';
import { init } from './session';
import { mountDashboardHeader } from './dashboard-header';
import { mountSidebar } from './sidebar';

mountSidebar();
mountDashboardHeader();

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
