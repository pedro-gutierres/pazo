import { dashboardMounts } from '../dashboard/mounts';
import { mountBusinessCreation } from '../creation/creation-mount';
import { openBusinessCreation } from '../creation/creation-flow';
import { init } from './session';
import { mountDashboardHeader } from './dashboard-header';
import { mountSidebar } from './sidebar';

mountSidebar();
mountDashboardHeader();
mountBusinessCreation();

dashboardMounts.btnCreateFirstWorkspace?.addEventListener('click', () => {
  openBusinessCreation();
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
