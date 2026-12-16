// Catraca da própria suíte: mantém os testes divididos por assunto e com nomes que explicam o que
// cada um protege (AGENTS.md, regra 8).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const LINE_LIMIT = 900;

/** Arquivos que já passavam do teto. O número só desce: ao dividir ou enxugar, baixe-o aqui. */
const FROZEN_LINES: Readonly<Record<string, number>> = {
  'tests/channels/multichannel.test.ts': 1526,
  'tests/operations/architecture.test.ts': 1380,
  'tests/operations/tenant-scope.test.ts': 1376,
  'tests/crm/tracking.test.ts': 1274,
  'tests/account/workspace.test.ts': 1270,
  'tests/channels/whatsapp-connect.test.ts': 1134,
  'tests/account/team-portal.test.ts': 1020,
  'tests/crm/crm-followup.test.ts': 1009,
  'tests/channels/connection-isolation.test.ts': 985,
};

/** Nomes de etapa de trabalho não dizem o que o teste protege e envelhecem no dia seguinte. */
const WORK_STAGE_NAME = /\b(lote|fase|sprint|marco|etapa)[\s_-]*\d|^T\d{2}\b/i;

const files = fs
  .readdirSync('tests', { recursive: true, encoding: 'utf8' })
  .map((file) => `tests/${file.replaceAll('\\', '/')}`)
  .filter((file) => file.endsWith('.ts'));
const read = (file: string) => fs.readFileSync(file, 'utf8');
const lineCount = (file: string) => read(file).trimEnd().split('\n').length;

test('Arquivo de teste novo cabe no teto de linhas, e os antigos só encolhem', () => {
  assert.ok(files.length > 100, 'A busca não encontrou a suíte.');
  for (const file of files) {
    const lines = lineCount(file);
    const frozen = FROZEN_LINES[file];
    if (frozen === undefined)
      assert.ok(lines <= LINE_LIMIT, `${file}: ${lines} linhas. Divida por assunto.`);
    else
      assert.equal(
        lines,
        frozen,
        lines > frozen
          ? `${file} cresceu. Ponha o teste novo em um arquivo do assunto dele.`
          : `${file} encolheu: baixe o número em FROZEN_LINES (ou tire, se coube em ${LINE_LIMIT}).`,
      );
  }
  for (const file of Object.keys(FROZEN_LINES))
    assert.ok(
      files.includes(file) && lineCount(file) > LINE_LIMIT,
      `${file}: tire de FROZEN_LINES.`,
    );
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
