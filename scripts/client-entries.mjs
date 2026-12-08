// Entradas e opções do build do frontend, compartilhadas por scripts/build-client.mjs e pelo
// carregador dos testes do painel (tests/helpers/panel-scripts.ts).

// Módulos carregados pelo roteador na primeira visita à tela.
const lazyPanels = [
  ['inbox/catalog', 'catalog/catalog-page.ts'],
  ['inbox/connections', 'channels/connections-page.ts'],
  ['inbox/rules', 'rules/rules-page.ts'],
  ['inbox/settings', 'business/settings-page.ts'],
  ['inbox/tracking', 'tracking/tracking-page.ts'],
  ['inbox/crm', 'crm/crm-page.ts'],
  ['inbox/followup', 'crm/followup-page.ts'],
  ['inbox/overview', 'overview/overview-page.ts'],
  ['inbox/home', 'home/home-page.ts'],
  ['inbox/orders', 'verticals/orders/orders-page.ts'],
  ['inbox/quotes', 'verticals/quotes/quotes-page.ts'],
  ['inbox/team', 'team/team-page.ts'],
  ['inbox/simulation', 'simulation/simulation-page.ts'],
];

export const PANEL_ENTRIES = [['inbox/dashboard', 'dashboard/dashboard-entry.ts'], ...lazyPanels];
export const LAZY_PANEL_ENTRIES = lazyPanels.map(([name]) => name);

// Os testes de integração também abrem módulos isoladamente para exercitar cada fluxo.
export const PANEL_TEST_MODULES = [
  ...lazyPanels,
  ['inbox/boot-body', 'dashboard/inbox-boot-body.ts'],
  ['inbox/billing', 'billing/billing-page.ts'],
  ['inbox/onboarding', 'onboarding/onboarding-page.ts'],
  ['inbox/core', 'core/index.ts'],
  ['inbox/chat', 'chat/chat-page.ts'],
  ['inbox/professionals', 'agenda/professionals-page.ts'],
  ['inbox/agenda', 'agenda/agenda-page.ts'],
  ['inbox/business', 'business/business-page.ts'],
  ['inbox/support', 'support/support-panel.ts'],
];

export const PUBLIC_MODULE_ENTRIES = [
  ['ui', 'ui/ui.ts'],
  ['auth-pages', 'auth/auth-pages.ts'],
];

// O tema roda antes da primeira pintura. Administração e página inicial têm scripts próprios.
export const CLASSIC_ENTRIES = [
  ['theme-init', 'public/theme-init.ts'],
  ['admin', 'public/admin-page.ts'],
  ['landing', 'public/landing-page.ts'],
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
