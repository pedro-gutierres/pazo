// Catraca da própria suíte: mantém os testes divididos por assunto e com nomes que explicam o que
// cada um protege (AGENTS.md, regra 8).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const LINE_LIMIT = 900;

/** Nomes de etapa de trabalho não dizem o que o teste protege e envelhecem no dia seguinte. */
const WORK_STAGE_NAME = /\b(lote|fase|sprint|marco|etapa)[\s_-]*\d|^T\d{2}\b/i;

const files = fs
  .readdirSync('tests', { recursive: true, encoding: 'utf8' })
  .map((file) => `tests/${file.replaceAll('\\', '/')}`)
  .filter((file) => file.endsWith('.ts'));
const read = (file: string) => fs.readFileSync(file, 'utf8');

test('Todo arquivo de teste cabe no teto de linhas', () => {
  assert.ok(files.length > 100, 'A busca não encontrou a suíte.');
  for (const file of files) {
    const lines = read(file).trimEnd().split('\n').length;
    assert.ok(lines <= LINE_LIMIT, `${file}: ${lines} linhas. Divida por assunto.`);
  }
});

test('Arquivos e títulos de teste dizem o assunto, não a etapa do trabalho', () => {
  for (const sample of ['lote09-release', 'T17: envio', 'Fase 6: ícones'])
    assert.match(sample, WORK_STAGE_NAME);
  assert.doesNotMatch('Falha no indicador não repete por lote', WORK_STAGE_NAME);
  for (const file of files) {
    assert.doesNotMatch(file.split('/').at(-1)!, WORK_STAGE_NAME);
    for (const [, title] of read(file).matchAll(/\btest\(\s*['"`]([^'"`]+)/g))
      assert.doesNotMatch(title, WORK_STAGE_NAME, file);
  }
});

test('Testes da interface perguntam se algo aparece por isVisible, sem ler a classe de estilo', () => {
  for (const file of files.filter((item) => item.startsWith('tests/frontend/')))
    assert.doesNotMatch(
      read(file),
      /classList\s*\.contains\(\s*['"](?:hidden|opacity-0)['"]/,
      `${file}: use isVisible (tests/helpers/visibility.ts).`,
    );
});
