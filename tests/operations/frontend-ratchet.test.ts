import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Catraca da Fase 4: o frontend deixa de conversar por globais em `window`, por
// `dashboardState` e por buscas no DOM. Os números só podem cair. Ao migrar uma tela, baixe o
// máximo no mesmo commit; o teste também falha quando a contagem fica abaixo do máximo, para a
// folga não ser reaproveitada depois.
const MAX = {
  windowAssignments: 40,
  dashboardState: 110,
  domQueries: 731,
};

const PATTERNS: Record<keyof typeof MAX, RegExp> = {
  // Object.assign(window, …), Object.defineProperty(window, …), window.x = …,
  // (window as …).x = … e window[…] = … / (window as …)[…] = …
  windowAssignments:
    /Object\.(?:assign|defineProperty|defineProperties)\(\s*window\b|(?:\bwindow|\(\s*window\s+as\s+[^)]+\))(?:\.\w+|\[[^\]]+\])\s*=(?![=>])/g,
  dashboardState: /\bdashboardState\b/g,
  domQueries: /\b(?:getElementById|querySelector|querySelectorAll)\(/g,
};

function clientFiles(dir = 'src/client'): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return clientFiles(full);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [full] : [];
  });
}

function count(pattern: RegExp) {
  const perFile = clientFiles()
    .map((file) => ({ file, total: fs.readFileSync(file, 'utf8').match(pattern)?.length ?? 0 }))
    .filter(({ total }) => total > 0)
    .sort((a, b) => b.total - a.total);
  return { total: perFile.reduce((sum, { total }) => sum + total, 0), perFile };
}

for (const key of Object.keys(MAX) as (keyof typeof MAX)[]) {
  test(`Catraca do frontend: ${key} não passa de ${MAX[key]}`, () => {
    const { total, perFile } = count(PATTERNS[key]);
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
