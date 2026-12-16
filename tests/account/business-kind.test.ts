import assert from 'node:assert/strict';
import test from 'node:test';
import {
  businessAddonsJsonSql,
  businessKindJsonSql,
  businessKindSnapshot,
} from '../../src/account';
import { testDb } from '../helpers/fixtures';

// A ativação da IA compara o tipo do negócio calculado no SQL com o montado em JS. Sem o json()
// em volta da lista de ferramentas, o D1 devolvia a lista aninhada e o SQLite local devolvia
// texto: os testes passavam e a produção recusava toda ativação de negócio com ferramentas.
test('Tipo do negócio: SQL e JS dão o mesmo valor, com a lista de ferramentas aninhada', (t) => {
  const db = testDb(t);
  db.sqlite
    .prepare(
      "INSERT INTO tenants(id,name,business_profile,preset_id) VALUES('t','T','{}','link_sales')",
    )
    .run();
  db.sqlite
    .prepare("INSERT INTO business_addons(tenant_id,addon) VALUES('t','followup'),('t','crm')")
    .run();
  const row = db.sqlite
    .prepare(
      `SELECT t.vertical, t.niche_template, ${businessAddonsJsonSql('t.id')} AS addons,
        ${businessKindJsonSql('t')} AS kind, json_type(${businessKindJsonSql('t')},'$[2]') AS kind_type
      FROM tenants t WHERE t.id='t'`,
    )
    .get() as {
    vertical: string;
    niche_template: string | null;
    addons: string;
    kind: string;
    kind_type: string;
  };
  assert.equal(row.kind_type, 'array');
  assert.equal(
    businessKindSnapshot({
      vertical: row.vertical,
      niche_template: row.niche_template,
      addons_snapshot: row.addons,
    }),
    row.kind,
  );
  assert.deepEqual(JSON.parse(row.kind)[2], ['crm', 'followup']);
});
