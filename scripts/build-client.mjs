import { build } from 'esbuild';

await Promise.all(
  [
    ['index.ts', 'public/js/inbox/data.js'],
    ['chat-page.ts', 'public/js/inbox/chat.js'],
    ['catalog-page.ts', 'public/js/inbox/catalog.js'],
    ['rules-page.ts', 'public/js/inbox/rules.js'],
    ['training-page.ts', 'public/js/inbox/training.js'],
    ['settings-page.ts', 'public/js/inbox/settings.js'],
    ['agenda-page.ts', 'public/js/inbox/agenda.js'],
    ['professionals-page.ts', 'public/js/inbox/professionals.js'],
    ['support-panel.ts', 'public/js/inbox/support.js'],
    ['simulation-page.ts', 'public/js/inbox/simulation.js'],
    ['overview-page.ts', 'public/js/inbox/overview.js'],
    ['team-page.ts', 'public/js/inbox/team.js'],
    ['tracking-page.ts', 'public/js/inbox/tracking.js'],
    ['crm-page.ts', 'public/js/inbox/crm.js'],
    ['followup-page.ts', 'public/js/inbox/followup.js'],
    ['billing-page.ts', 'public/js/inbox/billing.js'],
    ['onboarding-page.ts', 'public/js/inbox/onboarding.js'],
    ['core-page.ts', 'public/js/inbox/core.js'],
    ['ui.ts', 'public/js/ui.js'],
  ].map(([entry, outfile]) =>
    build({
      entryPoints: [`src/client/${entry}`],
      outfile,
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: 'es2022',
      logLevel: 'info',
    }),
  ),
);
