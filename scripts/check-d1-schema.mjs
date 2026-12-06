import { spawnSync } from 'node:child_process';
import { compareD1Schemas, D1_SCHEMA_QUERY, expectedD1Schema } from './d1-schema.mjs';

function getRemoteD1Schema() {
  const result = spawnSync(
    'wrangler',
    ['d1', 'execute', 'DB', '--remote', '--json', '--command', D1_SCHEMA_QUERY],
    { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || 'Wrangler não conseguiu consultar o D1 remoto.');
  }
  const [schema] = JSON.parse(result.stdout);
  if (!schema?.success || !Array.isArray(schema.results)) {
    throw new Error('Wrangler não retornou o schema do D1 remoto.');
  }
  return schema.results;
}

const local = process.argv.includes('--local');
try {
  const expected = expectedD1Schema();
  if (local) {
    console.log(
      `[D1] Schema local válido (${expected.length} objetos e chaves estrangeiras conferidas).`,
    );
  } else {
    const { missing, changed, unexpected } = compareD1Schemas(expected, getRemoteD1Schema());
    if (missing.length || changed.length || unexpected.length) {
      console.error('[D1] Publicação bloqueada: o schema remoto difere das migrações locais.');
      if (missing.length) console.error(`Ausentes: ${missing.join(', ')}`);
      if (changed.length) console.error(`Diferentes: ${changed.join(', ')}`);
      if (unexpected.length) console.error(`Inesperados: ${unexpected.join(', ')}`);
      console.error('Consulte docs/runbooks/d1-migration.md antes de atualizar o banco.');
      process.exitCode = 1;
    } else {
      console.log(
        `[D1] Schema remoto confere com as migrações locais (${expected.length} objetos).`,
      );
    }
  }
} catch (error) {
  console.error(
    `[D1] Não foi possível verificar o schema ${local ? 'local' : 'remoto'}:`,
    error.message,
  );
  process.exitCode = 1;
}
