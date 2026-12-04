import fs from 'node:fs';
import { build } from 'esbuild';
import { CLASSIC_ENTRIES, CLIENT_BUILD_OPTIONS, PANEL_ENTRIES } from './client-entries.mjs';

// Os pedaços compartilhados têm hash no nome; os de um build anterior não servem mais.
fs.rmSync('public/js/inbox/chunks', { recursive: true, force: true });

await Promise.all([
  // Painel: módulos ES com um só grafo. Preact, componentes e estado ficam em pedaços
  // compartilhados, carregados uma vez, e cada tela mantém o nome do arquivo.
  build({
    ...CLIENT_BUILD_OPTIONS,
    entryPoints: Object.fromEntries(
      PANEL_ENTRIES.map(([name, entry]) => [name, `src/client/${entry}`]),
    ),
    outdir: 'public/js',
    chunkNames: 'inbox/chunks/[name]-[hash]',
    format: 'esm',
    splitting: true,
    logLevel: 'info',
  }),
  ...CLASSIC_ENTRIES.map(([name, entry]) =>
    build({
      ...CLIENT_BUILD_OPTIONS,
      entryPoints: [`src/client/${entry}`],
      outfile: `public/js/${name}.js`,
      format: 'iife',
      logLevel: 'info',
    }),
  ),
]);
