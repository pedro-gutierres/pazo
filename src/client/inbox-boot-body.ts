import { dashboardContext } from './core/context';
(() => {
  try {
    document.body.classList.toggle(
      'pazo-sidebar-collapsed',
      localStorage.getItem('pazo_sidebar_mode') === 'dynamic',
    );
  } catch {
    /* Ignore storage errors. */
  }
  try {
    const accountSlug = dashboardContext?.userSlug;
    if (accountSlug && sessionStorage.getItem('pazo_support_open:' + accountSlug) === '1') {
      document.body.classList.add('pazo-support-open');
    }
  } catch {
    /* Ignore storage errors. */
  }
})();
