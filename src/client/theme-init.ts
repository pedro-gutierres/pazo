(() => {
  const contextEl = document.getElementById('pazo-context');
  if (contextEl) {
    try {
      const parsed = JSON.parse(contextEl.textContent || '{}') as NonNullable<
        Window['__PAZO_CONTEXT__']
      >;
      window.__PAZO_CONTEXT__ = parsed;
    } catch {
      window.__PAZO_CONTEXT__ = {};
    }
    try {
      if (!localStorage.getItem('pazo_theme')) localStorage.setItem('pazo_theme', 'light');
      document.documentElement.classList.toggle(
        'dark',
        localStorage.getItem('pazo_theme') !== 'light',
      );
      if (sessionStorage.getItem('pazo_entry_reveal') === '1') {
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          document.documentElement.classList.add('pazo-entry-pending');
        }
        window.setTimeout(() => {
          document.documentElement.classList.remove('pazo-entry-pending', 'pazo-entry-revealing');
          sessionStorage.removeItem('pazo_entry_reveal');
        }, 12000);
      }
    } catch {
      /* Storage may be unavailable in restricted contexts. */
    }
    return;
  }

  try {
    document.documentElement.classList.toggle(
      'dark',
      localStorage.getItem('pazo_theme') === 'dark',
    );
  } catch {
    /* Storage may be unavailable in restricted contexts. */
  }

  function syncPublicThemeToggle() {
    const isDark = document.documentElement.classList.contains('dark');
    const button = document.getElementById('publicThemeToggle');
    if (!button) return;
    button.setAttribute('aria-pressed', String(isDark));
    button.setAttribute('aria-label', isDark ? 'Mudar para tema claro' : 'Mudar para tema escuro');
    button.title = isDark ? 'Tema claro' : 'Tema escuro';
  }

  function togglePublicTheme() {
    const isDark = document.documentElement.classList.toggle('dark');
    try {
      localStorage.setItem('pazo_theme', isDark ? 'dark' : 'light');
    } catch {
      /* Ignore storage failure. */
    }
    syncPublicThemeToggle();
  }

  function bindPublicThemeToggle() {
    syncPublicThemeToggle();
    const button = document.getElementById('publicThemeToggle');
    if (button && !button.dataset.themeBound) {
      button.dataset.themeBound = '1';
      button.addEventListener('click', togglePublicTheme);
    }
  }

  window.togglePublicTheme = togglePublicTheme;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindPublicThemeToggle);
  } else {
    bindPublicThemeToggle();
  }
})();
