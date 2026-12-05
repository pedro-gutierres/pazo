import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { INBOX_HTML } from '../../src/views/inbox';
import {
  CLASSIC_ENTRIES,
  LAZY_PANEL_ENTRIES,
  PANEL_ENTRIES,
  PUBLIC_MODULE_ENTRIES,
} from '../../scripts/client-entries.mjs';

const chunksDir = 'public/js/inbox/chunks';

function collectJs(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? collectJs(full) : entry.name.endsWith('.js') ? [full] : [];
  });
}

function relativeImports(file: string) {
  const code = fs.readFileSync(file, 'utf8');
  return [...code.matchAll(/(?:\bimport|\bfrom)\s*["'](\.[^"']+)["']/g)].map(([, specifier]) =>
    path.resolve(path.dirname(file), specifier),
  );
}

test('Painel carrega o Preact uma vez só, num pedaço compartilhado', () => {
  // Texto fixo do Preact (namespace do MathML), ausente do código do Pazo.
  const marker = 'http://www.w3.org/1998/Math/MathML';
  const withPreact = collectJs('public/js').filter((file) =>
    fs.readFileSync(file, 'utf8').includes(marker),
  );
  assert.equal(withPreact.length, 1, `Preact em: ${withPreact.join(', ')}`);
  assert.ok(withPreact[0].startsWith(path.join(chunksDir) + path.sep), withPreact[0]);
});

test('Cada tela do painel é um módulo com o nome de sempre e todo pedaço compartilhado é usado', () => {
  const imported = new Set<string>();
  for (const [name] of [...PANEL_ENTRIES, ...PUBLIC_MODULE_ENTRIES]) {
    const file = path.join('public/js', name + '.js');
    assert.ok(fs.existsSync(file), file);
    for (const target of relativeImports(file)) imported.add(target);
  }
  const chunks = collectJs(chunksDir);
  assert.ok(chunks.length > 0);
  for (const chunk of chunks) for (const target of relativeImports(chunk)) imported.add(target);
  for (const target of imported) assert.ok(fs.existsSync(target), `import sem arquivo: ${target}`);
  for (const chunk of chunks)
    assert.ok(imported.has(path.resolve(chunk)), `pedaço que ninguém importa: ${chunk}`);
  for (const chunk of chunks) assert.match(path.basename(chunk), /^chunk-[A-Z0-9]{8}\.js$/);
});

test('Painel carrega os clássicos antes e as telas como módulos, na ordem do build', () => {
  const tags = [...INBOX_HTML.matchAll(/<script\b([^>]*)\bsrc="\/js\/([^"?]+)\.js\?v=[^"]+"/g)].map(
    ([, attrs, name]) => ({ name, module: /\btype="module"/.test(attrs) }),
  );
  const classic = new Set(CLASSIC_ENTRIES.map(([name]) => name));
  const modules = tags.filter((tag) => tag.module).map((tag) => tag.name);
  const lazy = new Set(LAZY_PANEL_ENTRIES);
  assert.deepEqual(
    modules,
    PANEL_ENTRIES.map(([name]) => name).filter((name) => !lazy.has(name)),
  );
  // Cada tela sob demanda é baixada pelo import() da aba, em src/client/core/screens.ts.
  const screens = fs.readFileSync('src/client/core/screens.ts', 'utf8');
  for (const [name, file] of PANEL_ENTRIES.filter(([name]) => lazy.has(name)))
    assert.ok(screens.includes(`import('../${file.replace(/\.tsx?$/, '')}')`), name);
  const firstModule = tags.findIndex((tag) => tag.module);
  for (const [index, tag] of tags.entries()) {
    if (tag.module) continue;
    assert.ok(classic.has(tag.name), `script clássico fora da lista: ${tag.name}`);
    assert.ok(index < firstModule, `${tag.name} deve rodar antes das telas`);
  }
  assert.deepEqual(
    tags.filter((tag) => !tag.module).map((tag) => tag.name),
    ['theme-init', 'inbox/boot-body'],
  );
});
