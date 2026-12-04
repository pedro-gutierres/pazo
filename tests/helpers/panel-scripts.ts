// Carrega os scripts do frontend numa janela do happy-dom.
//
// Os scripts do painel (PANEL_ENTRIES) formam um único grafo de módulos, como no navegador com
// <script type="module">: cada módulo compartilhado (Preact, componentes, estado) roda uma vez
// por janela, e cada tela roda quando o teste a pede, na ordem pedida. O pacote usa as mesmas
// opções do build de produção, com modo estrito, como todo módulo ES.
// Os scripts clássicos (CLASSIC_ENTRIES) são lidos já compilados de public/js/.
import fs from 'node:fs';
import { buildSync } from 'esbuild';
import {
  CLASSIC_ENTRIES,
  CLIENT_BUILD_OPTIONS,
  PANEL_ENTRIES,
} from '../../scripts/client-entries.mjs';

type ScriptWindow = { eval(code: string): unknown } & Record<string, any>;

const panelEntries = new Map<string, string>(PANEL_ENTRIES);
const classicEntries = new Set(CLASSIC_ENTRIES.map(([name]: [string, string]) => name));
let registry: string | undefined;

function panelRegistry() {
  registry ??= buildSync({
    ...CLIENT_BUILD_OPTIONS,
    stdin: {
      contents:
        'globalThis.__pazoPanelModules = {' +
        PANEL_ENTRIES.map(
          ([name, entry]: [string, string]) =>
            `${JSON.stringify(name)}: () => require(${JSON.stringify('./src/client/' + entry)})`,
        ).join(',') +
        '};',
      resolveDir: process.cwd(),
      sourcefile: 'panel-registry.js',
      loader: 'js',
    },
    format: 'iife',
    banner: { js: '"use strict";' },
    write: false,
    logLevel: 'silent',
  }).outputFiles[0].text;
  return registry;
}

/** Aceita "inbox/core", "public/js/inbox/core.js" ou "ui". */
export function scriptName(script: string) {
  return script.replace(/^public\/js\//, '').replace(/\.js$/, '');
}

export function isPanelScript(script: string) {
  return panelEntries.has(scriptName(script));
}

export function loadScripts(window: ScriptWindow, scripts: readonly string[]) {
  for (const script of scripts) {
    const name = scriptName(script);
    if (panelEntries.has(name)) {
      if (!window.__pazoPanelModules) window.eval(panelRegistry());
      window.__pazoPanelLoaded ??= new Set<string>();
      const loaded: Set<string> = window.__pazoPanelLoaded;
      if (loaded.has(name))
        throw new Error(`${name} já rodou nesta janela: um módulo do painel roda uma vez só.`);
      loaded.add(name);
      window.__pazoPanelModules[name]();
    } else if (classicEntries.has(name)) {
      window.eval(fs.readFileSync(`public/js/${name}.js`, 'utf8'));
    } else {
      throw new Error(`Script desconhecido: ${script}`);
    }
  }
}
