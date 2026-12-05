import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

// Catraca da migração do painel para o modo estrito (Fase 1.3–1.4).
// A lista de entradas em tsconfig.client.strict.json só cresce até tsconfig.client.json
// virar estrito na 1.4e (quando este arquivo e tsconfig.client.strict.json são removidos).
const MIN_STRICT_INCLUDES = 11;

test(`Catraca do modo estrito no painel: include tem pelo menos ${MIN_STRICT_INCLUDES} entradas válidas`, () => {
  const config = JSON.parse(fs.readFileSync('tsconfig.client.strict.json', 'utf8')) as {
    compilerOptions?: { strict?: boolean };
    include?: string[];
  };
  assert.equal(
    config.compilerOptions?.strict,
    true,
    'tsconfig.client.strict.json precisa manter strict: true.',
  );
  const includes = config.include ?? [];
  for (const entry of includes) {
    assert.ok(fs.existsSync(entry), `Entrada inexistente em tsconfig.client.strict.json: ${entry}`);
  }
  assert.ok(
    includes.length >= MIN_STRICT_INCLUDES,
    `include de tsconfig.client.strict.json encolheu para ${includes.length} (mínimo ${MIN_STRICT_INCLUDES}).`,
  );
  assert.equal(
    includes.length,
    MIN_STRICT_INCLUDES,
    `include cresceu para ${includes.length}: suba MIN_STRICT_INCLUDES para ${includes.length} neste mesmo commit.`,
  );
});
