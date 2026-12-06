import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { compareD1Schemas, D1_SCHEMA_QUERY, expectedD1Schema } from '../../scripts/d1-schema.mjs';

test('Verificação D1 detecta objetos ausentes, alterados e legados', () => {
  const expected = expectedD1Schema();
  const actual = expected.filter((object) => object.name !== 'maintenance_checkpoints');
  const users = actual.find((object) => object.name === 'users');
  assert.ok(users);
  actual.push({ type: 'table', name: 'legacy_users', sql: 'CREATE TABLE legacy_users (id INT)' });
  users.sql = users.sql.replace(', session_version INTEGER NOT NULL DEFAULT 1', '');

  assert.deepEqual(compareD1Schemas(expectedD1Schema(), actual), {
    missing: ['table maintenance_checkpoints'],
    changed: ['table users'],
    unexpected: ['table legacy_users'],
  });
});

test('Verificação D1 ignora formatação e metadados internos, mas não literais', () => {
  const expected = [
    { type: 'table', name: 'sample', sql: "CREATE TABLE sample (value TEXT DEFAULT 'A -- B')" },
  ];
  const database = new DatabaseSync(':memory:');
  try {
    database.exec(`
      CREATE TABLE d1_migrations (name TEXT UNIQUE);
      CREATE TABLE _cf_KV (key BLOB PRIMARY KEY);
      CREATE table "sample" ( value text DEFAULT /* test */ 'A -- B' );
    `);
    const actual = database.prepare(D1_SCHEMA_QUERY).all();
    assert.deepEqual(compareD1Schemas(expected, actual), {
      missing: [],
      changed: [],
      unexpected: [],
    });
    assert.deepEqual(
      compareD1Schemas(expected, [
        { ...expected[0], sql: expected[0].sql.replace("'A -- B'", "'a -- b'") },
      ]).changed,
      ['table sample'],
    );
  } finally {
    database.close();
  }
});

test('Ajuste de regras conserva os dados e os vínculos já existentes no D1', () => {
  const database = new DatabaseSync(':memory:');
  const expected = expectedD1Schema().filter(({ name }) =>
    ['rules', 'consultive_channel_rules', 'rules_tenant', 'idx_consultive_channel_rule'].includes(
      name,
    ),
  );
  const scripts = expected.filter(({ name }) => name !== 'rules').map(({ sql }) => sql);
  const previousRules = expected
    .find(({ name }) => name === 'rules')!
    .sql.replace(
      / {2}steps_json TEXT NOT NULL CHECK[\s\S]+?END\),/,
      '  objective_type TEXT NOT NULL,\n  steps_json TEXT NOT NULL,',
    );
  const adjustment = readFileSync('docs/runbooks/d1-updates/attendance-03-rule-shape.sql', 'utf8');
  try {
    database.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE tenants (id TEXT PRIMARY KEY);
      ${previousRules};
      ${scripts.find((sql) => sql.startsWith('CREATE TABLE'))};
      ${scripts.filter((sql) => sql.startsWith('CREATE INDEX')).join(';\n')};
      INSERT INTO tenants VALUES ('clinic');
      INSERT INTO rules(id,tenant_id,name,objective_type,steps_json,behavior_json,active,created_at,updated_at)
      VALUES ('agenda','clinic','Horários','schedule_service','{"service_ids":["corte"]}','{"tone":"tecnico"}',1,'criada','editada'),
             ('consultive','clinic','Qualificação','qualify_handoff','{"attendance_mode":"chat","qualification_questions":["Qual é sua meta?"]}','{}',1,'criada','editada'),
             ('invalid','clinic','Inconsistente','sell_link','{"faq_items":[]}','{}',0,'criada','editada');
      INSERT INTO consultive_channel_rules(tenant_id,channel,rule_id,allow_catalog_actions,updated_at)
      VALUES ('clinic','whatsapp','agenda',1,'vínculo'),('clinic','instagram','consultive',0,'vínculo');
    `);
    database.exec('BEGIN');
    assert.throws(() => database.exec(adjustment), /NOT NULL constraint failed/);
    database.exec('ROLLBACK');
    assert.equal(database.prepare('SELECT count(*) AS total FROM rules').get()?.total, 3);
    database.exec("DELETE FROM rules WHERE id='invalid'");
    const previous = database
      .prepare(
        'SELECT id,tenant_id,name,steps_json,behavior_json,active,created_at,updated_at FROM rules ORDER BY id',
      )
      .all();
    const links = database.prepare('SELECT * FROM consultive_channel_rules ORDER BY channel').all();
    database.exec(`BEGIN;
${adjustment}
COMMIT;`);
    assert.deepEqual(database.prepare('SELECT * FROM rules ORDER BY id').all(), previous);
    assert.deepEqual(
      database.prepare('SELECT * FROM consultive_channel_rules ORDER BY channel').all(),
      links,
    );
    assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);
    const actual = database
      .prepare(D1_SCHEMA_QUERY)
      .all()
      .filter(({ name }) => name !== 'tenants');
    assert.deepEqual(compareD1Schemas(expected, actual), {
      missing: [],
      changed: [],
      unexpected: [],
    });
    database.exec("DELETE FROM rules WHERE id='agenda'");
    assert.equal(
      database
        .prepare("SELECT rule_id FROM consultive_channel_rules WHERE channel='whatsapp'")
        .get()?.rule_id,
      null,
    );
  } finally {
    database.close();
  }
});
