// Entradas e opções do build do frontend, compartilhadas por scripts/build-client.mjs e pelo
// carregador dos testes do painel (tests/helpers/panel-scripts.ts).

// Módulos carregados pelo roteador na primeira visita à tela.
const lazyPanels = [
  ['inbox/catalog', 'catalog-page.ts'],
  ['inbox/rules', 'rules-page.ts'],
  ['inbox/settings', 'settings-page.ts'],
  ['inbox/tracking', 'tracking-page.ts'],
  ['inbox/crm', 'crm-page.ts'],
  ['inbox/followup', 'followup-page.ts'],
  ['inbox/overview', 'overview-page.ts'],
  ['inbox/team', 'team-page.ts'],
];

export const PANEL_ENTRIES = [['inbox/dashboard', 'dashboard-entry.ts'], ...lazyPanels];
export const LAZY_PANEL_ENTRIES = lazyPanels.map(([name]) => name);

// Os testes de integração também abrem módulos isoladamente para exercitar cada fluxo.
export const PANEL_TEST_MODULES = [
  ...lazyPanels,
  ['inbox/boot-body', 'inbox-boot-body.ts'],
  ['inbox/billing', 'billing-page.ts'],
  ['inbox/onboarding', 'onboarding-page.ts'],
  ['inbox/core', 'core/index.ts'],
  ['inbox/chat', 'chat-page.ts'],
  ['inbox/professionals', 'professionals-page.ts'],
  ['inbox/agenda', 'agenda-page.ts'],
  ['inbox/business', 'business-page.ts'],
  ['inbox/support', 'support-panel.ts'],
  ['inbox/simulation', 'simulation-page.ts'],
];

export const PUBLIC_MODULE_ENTRIES = [
  ['ui', 'ui.ts'],
  ['auth-pages', 'auth-pages.ts'],
];

// O tema roda antes da primeira pintura. Administração e página inicial têm scripts próprios.
export const CLASSIC_ENTRIES = [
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
