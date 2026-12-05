// Entradas e opções do build do frontend, compartilhadas por scripts/build-client.mjs e pelo
// carregador dos testes do painel (tests/helpers/panel-scripts.ts).

/**
 * Scripts do painel, na ordem em que src/views/inbox.ts os carrega. As telas sob demanda
 * (lazyScreens em src/client/core/screens.ts) continuam como entrada, para manter o nome do
 * arquivo, mas não têm <script> no HTML: o `import()` da aba as baixa.
 */
export const PANEL_ENTRIES = [
  ['ui', 'ui.ts'],
  ['inbox/billing', 'billing-page.ts'],
  ['inbox/onboarding', 'onboarding-page.ts'],
  ['inbox/core', 'core/index.ts'],
  ['inbox/chat', 'chat-page.ts'],
  ['inbox/professionals', 'professionals-page.ts'],
  ['inbox/agenda', 'agenda-page.ts'],
  ['inbox/business', 'business-page.ts'],
  ['inbox/catalog', 'catalog-page.ts'],
  ['inbox/rules', 'rules-page.ts'],
  ['inbox/settings', 'settings-page.ts'],
  ['inbox/support', 'support-panel.ts'],
  ['inbox/simulation', 'simulation-page.ts'],
  ['inbox/tracking', 'tracking-page.ts'],
  ['inbox/crm', 'crm-page.ts'],
  ['inbox/followup', 'followup-page.ts'],
  ['inbox/overview', 'overview-page.ts'],
  ['inbox/team', 'team-page.ts'],
];

/**
 * Telas do painel baixadas só ao abrir a aba (`lazyScreens` em src/client/core/screens.ts):
 * continuam como entrada do build, mas o HTML não tem <script> para elas.
 */
export const LAZY_PANEL_ENTRIES = [
  'inbox/catalog',
  'inbox/rules',
  'inbox/settings',
  'inbox/tracking',
  'inbox/crm',
  'inbox/followup',
  'inbox/overview',
  'inbox/team',
];

/**
 * Páginas públicas em módulo ES, no mesmo grafo do painel: dividem com o `ui.js` os módulos de
 * estado compartilhado, como os avisos de campo de `form-ui.ts`.
 */
export const PUBLIC_MODULE_ENTRIES = [['auth-pages', 'auth-pages.ts']];

/** Scripts clássicos: rodam antes da pintura da tela ou fora do painel. */
export const CLASSIC_ENTRIES = [
  ['inbox/boot-body', 'inbox-boot-body.ts'],
  ['theme-init', 'theme-init.ts'],
  ['admin', 'admin-page.ts'],
  ['landing', 'landing-page.ts'],
];

export const CLIENT_BUILD_OPTIONS = {
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  minify: true,
  legalComments: 'none',
};
