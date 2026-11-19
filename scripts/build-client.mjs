import { build } from 'esbuild';

await Promise.all([
  ['index.ts', 'data.js'],
  ['chat-page.ts', 'chat.js'],
  ['training-page.ts', 'training.js'],
  ['settings-page.ts', 'settings.js'],
  ['agenda-page.ts', 'agenda.js'],
  ['professionals-page.ts', 'professionals.js'],
  ['support-page.ts', 'support.js'],
  ['billing-page.ts', 'billing.js'],
  ['onboarding-page.ts', 'onboarding.js'],
  ['core-page.ts', 'core.js'],
].map(([entry, output]) => build({
  entryPoints: [`src/client/${entry}`],
  outfile: `public/js/inbox/${output}`,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  logLevel: 'info',
})));
