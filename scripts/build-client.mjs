import { build } from 'esbuild';

await Promise.all([
  ['index.js', 'data.js'],
  ['chat-page.js', 'chat.js'],
  ['training-page.js', 'training.js'],
  ['settings-page.js', 'settings.js'],
].map(([entry, output]) => build({
  entryPoints: [`src/client/${entry}`],
  outfile: `public/js/inbox/${output}`,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  logLevel: 'info',
})));
