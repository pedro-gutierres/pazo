import fs from 'node:fs';
import { build } from 'esbuild';
import {
  CLASSIC_ENTRIES,
  CLIENT_BUILD_OPTIONS,
  PANEL_ENTRIES,
  PUBLIC_MODULE_ENTRIES,
} from './client-entries.mjs';

// public/js é todo gerado aqui: começa vazio, para não publicar pedaços com hash de um build
// anterior nem arquivos de entradas que deixaram de existir.
fs.rmSync('public/js', { recursive: true, force: true });

await Promise.all([
  // Painel: módulos ES com um só grafo. Preact, componentes e estado ficam em pedaços
  // compartilhados, carregados uma vez, e cada tela mantém o nome do arquivo. As páginas
  // públicas em módulo entram no mesmo grafo.
  build({
    ...CLIENT_BUILD_OPTIONS,
    entryPoints: Object.fromEntries(
      [...PANEL_ENTRIES, ...PUBLIC_MODULE_ENTRIES].map(([name, entry]) => [
        name,
        `src/client/${entry}`,
      ]),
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
