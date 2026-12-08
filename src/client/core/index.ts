import { isBusinessCreationPath } from '../../shared/dashboard-navigation';
import { dashboardContext } from './context';
import { mountBusinessCreation } from '../creation/creation-mount';
import { openBusinessCreation } from '../creation/creation-flow';
import { init } from './session';
import { mountDashboardHeader } from './dashboard-header';
import { mountSidebar } from './sidebar';

mountSidebar();
mountDashboardHeader();
mountBusinessCreation();

// `/<conta>/novo-negocio` abre a Conta já com as perguntas de criação.
if (
  typeof location !== 'undefined' &&
  isBusinessCreationPath(location.pathname) &&
  dashboardContext?.portal?.kind !== 'team'
) {
  openBusinessCreation();
}
if (typeof window !== 'undefined') {
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => {
      void init();
    });
  } else if (!window.happyDOM) {
    void init();
  }
}
