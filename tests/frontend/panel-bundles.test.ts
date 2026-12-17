import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import manifest from '../../public/asset-manifest.json';
import { ADMIN_HTML } from '../../src/views/admin';
import { LANDING_HTML } from '../../src/views/landing';
import { legalPageHtml } from '../../src/views/legal';
import { htmlResponse } from '../../src/shared/http';
import { LOGIN_HTML } from '../../src/views/login';
import { REGISTER_HTML } from '../../src/views/register';
import { teamInviteHtml, teamLoginHtml } from '../../src/views/team-auth';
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
  return [...code.matchAll(/(?:\bimport\(?|\bfrom)\s*["'](\.[^"']+)["']/g)].map(([, specifier]) =>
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

test('Cada tela do painel é um módulo com hash e todo pedaço compartilhado é usado', () => {
  const imported = new Set<string>();
  for (const [name] of [...PANEL_ENTRIES, ...PUBLIC_MODULE_ENTRIES]) {
    const url = manifest[`js/${name}.js`];
    assert.match(url, /-[A-Z0-9]{8}\.js$/);
    const file = path.join('public', url);
    assert.ok(fs.existsSync(file), file);
    for (const target of relativeImports(file)) imported.add(target);
  }
  const chunks = collectJs(chunksDir);
  assert.ok(chunks.length > 0);
  for (const chunk of chunks) for (const target of relativeImports(chunk)) imported.add(target);
  for (const target of imported) assert.ok(fs.existsSync(target), `import sem arquivo: ${target}`);
  for (const chunk of chunks)
    assert.ok(imported.has(path.resolve(chunk)), `pedaço que ninguém importa: ${chunk}`);
  for (const chunk of chunks)
    assert.match(path.basename(chunk), /^(?:chunk|runtime)-[A-Z0-9]{8}\.js$/);
});

test('Painel entrega uma raiz, a preparação do tema e uma entrada em módulo', () => {
  const names = new Map(Object.entries(manifest).map(([name, url]) => [url, name]));
  const tags = [...INBOX_HTML.matchAll(/<script\b([^>]*)\bsrc="([^"?]+)"/g)].map(
    ([, attrs, url]) => ({
      name: names.get(url)?.slice(3, -3),
      module: /\btype="module"/.test(attrs),
    }),
  );
  const classic = new Set(CLASSIC_ENTRIES.map(([name]) => name));
  const modules = tags.filter((tag) => tag.module).map((tag) => tag.name);
  const lazy = new Set(LAZY_PANEL_ENTRIES);
  assert.deepEqual(modules, ['inbox/dashboard']);
  assert.match(INBOX_HTML, /<div id="dashboardRoot"[^>]*><\/div>/);
  assert.doesNotMatch(INBOX_HTML, /<main(?:\s|>)/);
  // Cada tela sob demanda é baixada pelo import() da aba, em src/client/core/router.ts.
  const screens = fs.readFileSync('src/client/core/router.ts', 'utf8');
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
    ['theme-init'],
  );
});

test('HTML público e painel referenciam somente arquivos de build presentes no manifesto', () => {
  const urls = new Set(Object.values(manifest));
  const team = {
    id: 'team',
    slug: 'equipe',
    name: 'Equipe',
    owner_user_id: 1,
    created_at: '',
    updated_at: '',
  };
  for (const html of [
    ADMIN_HTML,
    LANDING_HTML,
    LOGIN_HTML,
    REGISTER_HTML,
    INBOX_HTML,
    legalPageHtml('/termos'),
    teamLoginHtml(team),
    teamInviteHtml(team, 'convite'),
  ]) {
    assert.ok(html);
    assert.equal(htmlResponse(html).headers.get('cache-control'), 'no-store');
    const references = [...html.matchAll(/(?:href|src)="(\/(?:js|css)\/[^"]+)"/g)];
    assert.ok(references.length > 1);
    for (const [, url] of references) {
      assert.ok(urls.has(url), `Arquivo fora do manifesto: ${url}`);
      assert.ok(fs.existsSync(path.join('public', url)), url);
    }
  }
  for (const [name] of CLASSIC_ENTRIES) {
    assert.match(manifest[`js/${name}.js`], /-[A-Z0-9]{8}\.js$/);
  }
  const css = manifest['css/tailwind.css'];
  const cssContents = fs.readFileSync(path.join('public', css), 'utf8');
  assert.match(cssContents, /@font-face\{font-family:Onest/);
  assert.match(cssContents, /\.pz-dashboard\{/);
  const cssHash = createHash('sha256').update(cssContents).digest('hex');
  assert.equal(css, `/css/tailwind-${cssHash.slice(0, 16)}.css`);
  const headers = fs.readFileSync('public/_headers', 'utf8');
  for (const directory of ['js', 'css']) {
    assert.ok(
      headers.includes(`/${directory}/*\n  Cache-Control: public, max-age=31536000, immutable`),
    );
  }
});

test('O painel pronto carrega inteiro no navegador, na ordem em que o build juntou os módulos', () => {
  const runtime = fs.readdirSync(chunksDir).find((name) => name.startsWith('runtime-'))!;
  const files = [
    path.join('public', manifest['js/inbox/dashboard.js']),
    path.join(chunksDir, runtime),
  ].map((file) => pathToFileURL(path.resolve(file)).href);
  // Processo separado: o painel liga relógios e guarda estado que não podem vazar para outros testes.
  const script = `
    import { Window } from 'happy-dom';
    const window = new Window({ url: 'https://pazo.dev/ana/negocios' });
    window.document.write(process.env.PANEL_HTML);
    window.fetch = () => new Promise(() => {});
    for (const key of Object.getOwnPropertyNames(window))
      if (!(key in globalThis)) globalThis[key] = window[key];
    Object.assign(globalThis, { window, document: window.document, location: window.location,
      fetch: window.fetch, Event: window.Event, CustomEvent: window.CustomEvent });
    for (const file of ${JSON.stringify(files)}) await import(file);
    console.log('carregou');
    process.exit(0);`;
  const html = INBOX_HTML.replace(/<script\b[^>]*\bsrc=[^>]*><\/script>/g, '');
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
    env: { ...process.env, PANEL_HTML: html },
    timeout: 20_000,
  });
  assert.match(run.stdout, /carregou/, run.stderr);
});
