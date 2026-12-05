import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Catraca das Fases 4 e 5: o frontend deixa de conversar por globais em `window`, por
// `dashboardState` e por buscas no DOM, e não volta às classes do CSS antigo (`pazo-*`, que
// saiu na Fase 5). Os números só podem cair. Ao migrar uma tela, baixe o
// máximo no mesmo commit; o teste também falha quando a contagem fica abaixo do máximo, para a
// folga não ser reaproveitada depois.
const MAX = {
  windowAssignments: 0,
  dashboardState: 0,
  domQueries: 44,
  oldCssClasses: 0,
};

const PATTERNS: Record<keyof typeof MAX, RegExp> = {
  // Object.assign(window, …), Object.defineProperty(window, …), window.x = …,
  // (window as …).x = … e window[…] = … / (window as …)[…] = …
  windowAssignments:
    /Object\.(?:assign|defineProperty|defineProperties)\(\s*window\b|(?:\bwindow|\(\s*window\s+as\s+[^)]+\))(?:\.\w+|\[[^\]]+\])\s*=(?![=>])/g,
  dashboardState: /\bdashboardState\b/g,
  domQueries: /\b(?:getElementById|querySelector|querySelectorAll)\(/g,
  // Classe `pazo-…`; ficam de fora o atributo `data-pazo-*`, os caminhos `/brand/pazo-…` e os
  // ids preservados (`pazo-context`, `pazo-auth-context`, `pazo-popup-N`, `pazo-field-error-N`).
  oldCssClasses: /(?<![\w/-])pazo-(?!auth-context\b|context\b|popup-|field-error-)/g,
};

// Onde cada contagem procura: as classes antigas também valem para o HTML do servidor.
const SCOPE: Partial<Record<keyof typeof MAX, string[]>> = {
  oldCssClasses: ['src/client', 'src/views'],
};

function clientFiles(dir = 'src/client'): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return clientFiles(full);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [full] : [];
  });
}

function count(pattern: RegExp, dirs = ['src/client']) {
  const perFile = dirs
    .flatMap((dir) => clientFiles(dir))
    .map((file) => ({ file, total: fs.readFileSync(file, 'utf8').match(pattern)?.length ?? 0 }))
    .filter(({ total }) => total > 0)
    .sort((a, b) => b.total - a.total);
  return { total: perFile.reduce((sum, { total }) => sum + total, 0), perFile };
}

for (const key of Object.keys(MAX) as (keyof typeof MAX)[]) {
  test(`Catraca do frontend: ${key} não passa de ${MAX[key]}`, () => {
    const { total, perFile } = count(PATTERNS[key], SCOPE[key]);
    const top = perFile
      .slice(0, 8)
      .map(({ file, total }) => `${file}: ${total}`)
      .join('\n  ');
    assert.ok(
      total <= MAX[key],
      `${key} subiu para ${total} (máximo ${MAX[key]}). Maiores:\n  ${top}`,
    );
    assert.equal(
      total,
      MAX[key],
      `${key} caiu para ${total}: baixe MAX.${key} para ${total} neste mesmo commit.`,
    );
  });
}

test('Catraca do frontend separa classes antigas de ids, atributos e caminhos preservados', () => {
  for (const sample of ['class="pazo-card"', "'.pazo-nav-item'", 'pazo-popover pazo-picker'])
    assert.ok(sample.match(PATTERNS.oldCssClasses), sample);
  for (const kept of [
    'data-pazo-help',
    '/brand/pazo-icon-logo.svg',
    "getElementById('pazo-context')",
    'id="pazo-auth-context"',
    "'pazo-popup-' + n",
    "'pazo-field-error-' + n",
  ])
    assert.equal(kept.match(PATTERNS.oldCssClasses), null, kept);
});

test('Catraca do frontend reconhece todas as formas de publicar em window', () => {
  const samples = [
    'Object.assign(window, { a });',
    "Object.defineProperty(window, 'b', {});",
    'window.c = 1;',
    '(window as any).d = 2;',
    "window['e'] = 3;",
    '(window as unknown as Record<string, unknown>)[key] = value;',
  ];
  for (const sample of samples)
    assert.equal(sample.match(PATTERNS.windowAssignments)?.length, 1, sample);
  for (const ignored of ['if (window.f === 1) {}', 'const g = window.h;', 'window.i => 1'])
    assert.equal(ignored.match(PATTERNS.windowAssignments), null, ignored);
});

// O painel não troca mais o `fetch` do navegador: o cabeçalho de proteção (CSRF) e o do
// negócio ativo só vão junto quando a chamada passa por `apiFetch` (`core/fetch.ts`). As
// páginas públicas (login, cadastro, admin e landing) mandam o cabeçalho por conta própria.
const PUBLIC_PAGES = new Set(
  ['auth/auth-api.ts', 'public/admin-page.ts', 'public/landing-page.ts', 'core/fetch.ts'].map(
    (file) => path.join('src/client', file),
  ),
);

test('O painel chama a API só por apiFetch, que leva o cabeçalho CSRF e o do negócio', () => {
  const raw = clientFiles()
    .filter((file) => !PUBLIC_PAGES.has(file))
    .flatMap((file) =>
      fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .map((line, index) => ({ line, at: `${file}:${index + 1}` }))
        .filter(({ line }) => /(?<![\w.$])fetch\(|\b(?:window|globalThis|self)\.fetch\b/.test(line))
        .map(({ at }) => at),
    );
  assert.deepEqual(raw, [], 'Troque por apiFetch (src/client/core/fetch.ts)');
});

test('Páginas públicas que mudam dados mandam o cabeçalho CSRF por conta própria', () => {
  for (const file of ['src/client/auth/auth-api.ts', 'src/client/public/admin-page.ts']) {
    const code = fs.readFileSync(file, 'utf8');
    for (const call of code.matchAll(
      /fetch\(([^;]*?method: '(?:POST|PATCH|PUT|DELETE)'[^;]*?)\)/gs,
    ))
      assert.match(call[1], /'X-Requested-With': 'Pazo'/, `${file}: ${call[1].slice(0, 80)}`);
  }
});
