import { openCreateWorkspaceModal } from './workspaces';
import { init } from './session';
import { mountDashboardHeader } from './dashboard-header';
import { mountSidebar } from './sidebar';
import { mountWorkspaceDialog } from './workspace-dialog';

mountSidebar();
mountDashboardHeader();
mountWorkspaceDialog();

document.getElementById('btnCreateFirstWorkspace')?.addEventListener('click', () => {
  openCreateWorkspaceModal();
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
