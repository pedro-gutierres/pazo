// Carrega os scripts do frontend numa janela do happy-dom.
//
// Os scripts do painel (PANEL_TEST_MODULES) formam um único grafo de módulos, como no navegador com
// <script type="module">: cada módulo compartilhado (Preact, componentes, estado) roda uma vez
// por janela, e cada tela roda quando o teste a pede, na ordem pedida. O pacote usa as mesmas
// opções do build de produção, com modo estrito, como todo módulo ES.
// Os scripts clássicos (CLASSIC_ENTRIES) são lidos já compilados de public/js/.
import fs from 'node:fs';
import { assetPath } from '../../src/views/assets';
import { buildSync } from 'esbuild';
import {
  CLASSIC_ENTRIES,
  CLIENT_BUILD_OPTIONS,
  PANEL_TEST_MODULES,
  PUBLIC_MODULE_ENTRIES,
} from '../../scripts/client-entries.mjs';

type ScriptWindow = { eval(code: string): unknown } & Record<string, any>;

// Telas do painel e páginas públicas em módulo: rodam uma vez cada, na ordem pedida pelo teste.
const moduleEntries = new Map<string, string>([...PANEL_TEST_MODULES, ...PUBLIC_MODULE_ENTRIES]);
const classicEntries = new Set(CLASSIC_ENTRIES.map(([name]: [string, string]) => name));
// Módulos que os testes leem diretamente com `panelModule`, pelo caminho em src/client sem
// extensão. Ler um módulo roda o código dele (uma vez por janela), como um `import`.
const readableModules = [
  ...[...moduleEntries.values()].map((file) => file.replace(/\.tsx?$/, '')),
  'core/context',
  'chat/messages',
  'dashboard/shell',
  'core/state',
  'core/navigation',
  'core/session',
  'core/workspaces',
  'creation/creation-flow',
  'core/workspace-permissions',
  'core/router',
  'core/fetch',
  'core/clock',
  'core/theme',
  'core/feedback',
  'core/polling',
  'core/pending-edits',
  'core/screens',
  'business/business-readiness',
  'attendance/attendance-channel-form',
  'simulation/simulation-hooks',
  'channels/whatsapp-connect',
  'ui/confirmation-ui',
  'ui/form-ui',
  'billing/billing-overview',
  'billing/checkout',
  'billing/payment-method',
  '../shared/http',
];

/** Devolve as exportações de um módulo do painel na janela do teste, no lugar das globais. */
export function panelModule(window: ScriptWindow, name: string) {
  if (!window.__pazoPanelModules) window.eval(panelRegistry());
  const load = window.__pazoPanelModules['module:' + name];
  if (!load) throw new Error(`Módulo fora da lista de panel-scripts.ts: ${name}`);
  return load();
}

let registry: string | undefined;

function panelRegistry() {
  registry ??= buildSync({
    ...CLIENT_BUILD_OPTIONS,
    stdin: {
      contents:
        'globalThis.__pazoPanelModules = {' +
        [
          ...[...moduleEntries].map(([name, entry]) => [name, entry]),
          ...readableModules.map((name) => ['module:' + name, name]),
        ]
          .map(
            ([name, entry]) =>
              `${JSON.stringify(name)}: () => require(${JSON.stringify('./src/client/' + entry)})`,
          )
          .join(',') +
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
  return moduleEntries.has(scriptName(script));
}

export function loadScripts(window: ScriptWindow, scripts: readonly string[]) {
  const dashboard = window.document.getElementById('dashboardRoot');
  if (dashboard && !dashboard.firstElementChild)
    panelModule(window, 'dashboard/shell').mountDashboardShell();
  for (const script of scripts) {
    const name = scriptName(script);
    if (moduleEntries.has(name)) {
      if (!window.__pazoPanelModules) window.eval(panelRegistry());
      window.__pazoPanelLoaded ??= new Set<string>();
      const loaded: Set<string> = window.__pazoPanelLoaded;
      if (loaded.has(name))
        throw new Error(`${name} já rodou nesta janela: um módulo do painel roda uma vez só.`);
      loaded.add(name);
      window.__pazoPanelModules[name]();
    } else if (classicEntries.has(name)) {
      window.eval(fs.readFileSync(`public${assetPath(`js/${name}.js`)}`, 'utf8'));
    } else {
      throw new Error(`Script desconhecido: ${script}`);
    }
  }
}
