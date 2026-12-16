import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { transformSync } from 'esbuild';
import { PANEL_ENTRIES, PUBLIC_MODULE_ENTRIES } from '../../scripts/client-entries.mjs';
import { assetPath } from '../../src/views/assets';
import { REGISTER_HTML } from '../../src/views/register';
import { LOGIN_HTML } from '../../src/views/login';
import { INBOX_HTML } from '../../src/views/inbox';
import fs from 'node:fs';
import vm from 'node:vm';

test('Scripts públicos compilados são JS válido e páginas SSR não têm script JS inline', () => {
  const collectJs = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? collectJs(full) : entry.name.endsWith('.js') ? [full] : [];
    });
  const bundles = collectJs('public/js');
  assert.ok(bundles.length >= 20);
  const panelModules = new Set(
    [...PANEL_ENTRIES, ...PUBLIC_MODULE_ENTRIES].map(([name]) =>
      path.join('public', assetPath(`js/${name}.js`)),
    ),
  );
  for (const file of bundles) {
    const code = fs.readFileSync(file, 'utf8');
    if (!panelModules.has(file) && !file.startsWith(path.join('public/js/inbox/chunks/'))) {
      new vm.Script(code, { filename: file });
      continue;
    }
    // O painel e as páginas públicas em módulo são ES: confere a sintaxe como módulo e cada
    // import relativo.
    assert.doesNotThrow(() => transformSync(code, { format: 'esm', loader: 'js' }), file);
    for (const [, specifier] of code.matchAll(/(?:\bimport|\bfrom)\s*["'](\.[^"']+)["']/g))
      assert.ok(
        fs.existsSync(path.resolve(path.dirname(file), specifier)),
        `${file} importa ${specifier}, que não existe`,
      );
  }
  for (const html of [REGISTER_HTML, LOGIN_HTML, INBOX_HTML]) {
    for (const match of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
      const attrs = match[1] || '';
      const body = match[2].trim();
      if (!body) continue;
      assert.match(
        attrs,
        /type="application\/json"/,
        `Script inline JS inesperado em página SSR: ${body.slice(0, 80)}`,
      );
      assert.doesNotThrow(() => JSON.parse(body));
    }
  }
});
