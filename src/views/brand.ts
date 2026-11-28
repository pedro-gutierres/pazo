export const PAZO_FONT_LINK =
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400..800&display=swap">';

export const PAZO_STYLE_LINKS = `
  <link rel="icon" type="image/svg+xml" href="/brand/pazo-mark.svg">
  <link rel="stylesheet" href="/css/pazo.css?v=90">
`;

export const PAZO_PUBLIC_THEME_INIT =
  `<script>try{document.documentElement.classList.toggle('dark',localStorage.getItem('pazo_theme')==='dark');}catch{}</script>`;

export const PAZO_PUBLIC_THEME_BUTTON =
  `<button type="button" id="publicThemeToggle" class="pazo-icon-button pazo-theme-toggle" onclick="togglePublicTheme()" aria-label="Alternar tema claro e escuro" aria-pressed="false" title="Alternar tema">`
  + `<svg class="pazo-theme-sun" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`
  + `<svg class="pazo-theme-moon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`
  + `</button>`;

export const PAZO_PUBLIC_THEME_SCRIPT =
  `<script>(function(){function sync(){var d=document.documentElement.classList.contains('dark');var b=document.getElementById('publicThemeToggle');if(b){b.setAttribute('aria-pressed',String(d));b.setAttribute('aria-label',d?'Mudar para tema claro':'Mudar para tema escuro');b.title=d?'Tema claro':'Tema escuro';}}window.togglePublicTheme=function(){var d=document.documentElement.classList.toggle('dark');try{localStorage.setItem('pazo_theme',d?'dark':'light');}catch{}sync();};sync();})();</script>`;

export const PAZO_UI_SCRIPT = '<script src="/js/ui.js?v=9"></script>';
