// Entradas e opções do build do frontend, compartilhadas por scripts/build-client.mjs e pelo
// carregador dos testes do painel (tests/helpers/panel-scripts.ts).

/** Scripts do painel, na ordem em que src/views/inbox.ts os carrega. */
export const PANEL_ENTRIES = [
  ['inbox/data', 'index.ts'],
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

/** Scripts clássicos: rodam antes da pintura da tela ou fora do painel. */
export const CLASSIC_ENTRIES = [
  ['inbox/boot-body', 'inbox-boot-body.ts'],
  ['theme-init', 'theme-init.ts'],
  ['auth-pages', 'auth-pages.ts'],
  ['admin', 'admin-page.ts'],
  ['landing', 'landing-page.ts'],
  ['ui', 'ui.ts'],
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
