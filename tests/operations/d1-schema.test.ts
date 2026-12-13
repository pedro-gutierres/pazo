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
    ['rules', 'rules_tenant'].includes(name),
  );
  const legacyChannelRulesSql = `CREATE TABLE consultive_channel_rules (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK(channel IN ('whatsapp','instagram')),
  rule_id TEXT REFERENCES rules(id) ON DELETE SET NULL,
  allow_catalog_actions INTEGER NOT NULL DEFAULT 0 CHECK(allow_catalog_actions IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (tenant_id, channel)
);
CREATE INDEX idx_consultive_channel_rule ON consultive_channel_rules(rule_id) WHERE rule_id IS NOT NULL`;
  const scripts = expected.filter(({ name }) => name !== 'rules').map(({ sql }) => sql);
  const previousRules = expected
    .find(({ name }) => name === 'rules')!
    .sql.replace(
      / {2}steps_json TEXT NOT NULL CHECK[\s\S]+?0\)\),/,
      '  objective_type TEXT NOT NULL,\n  steps_json TEXT NOT NULL,',
    )
    .replace(
      "  created_at TEXT NOT NULL DEFAULT (datetime('now')),",
      "  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),\n  created_at TEXT NOT NULL DEFAULT (datetime('now')),",
    );
  const adjustment = readFileSync('docs/runbooks/d1-updates/attendance-03-rule-shape.sql', 'utf8');
  try {
    database.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE tenants (id TEXT PRIMARY KEY);
      ${previousRules};
      ${legacyChannelRulesSql};
      ${scripts.filter((sql) => sql.startsWith('CREATE INDEX')).join(';\n')};
      INSERT INTO tenants VALUES ('clinic');
      INSERT INTO rules(id,tenant_id,name,objective_type,steps_json,behavior_json,active,created_at,updated_at)
      VALUES ('consultive-1','clinic','Qualificação','qualify_handoff','{"attendance_mode":"chat","qualification_questions":["Qual é sua meta?"]}','{"tone":"tecnico"}',1,'criada','editada'),
             ('consultive-2','clinic','Reunião','qualify_handoff','{"attendance_mode":"local_agenda_with_room_link","qualification_questions":["Qual seu prazo?"]}','{}',1,'criada','editada'),
             ('invalid','clinic','Inconsistente','sell_link','{"faq_items":[]}','{}',0,'criada','editada');
      INSERT INTO consultive_channel_rules(tenant_id,channel,rule_id,allow_catalog_actions,updated_at)
      VALUES ('clinic','whatsapp','consultive-1',1,'vínculo'),('clinic','instagram','consultive-2',0,'vínculo');
    `);
    database.exec('BEGIN');
    assert.throws(() => database.exec(adjustment), /NOT NULL constraint failed/);
    database.exec('ROLLBACK');
    assert.equal(database.prepare('SELECT count(*) AS total FROM rules').get()?.total, 3);
    database.exec("DELETE FROM rules WHERE id='invalid'");
    const previous = database
      .prepare(
        'SELECT id,tenant_id,name,steps_json,behavior_json,created_at,updated_at FROM rules ORDER BY id',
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
      .filter(
        ({ name }) =>
          !['tenants', 'consultive_channel_rules', 'idx_consultive_channel_rule'].includes(
            String(name),
          ),
      );
    assert.deepEqual(compareD1Schemas(expected, actual), {
      missing: [],
      changed: [],
      unexpected: [],
    });
    database.exec("DELETE FROM rules WHERE id='consultive-1'");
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

test('Ajuste do perfil preserva a finalidade dos dados antigos e pode ser reaplicado', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE tenants (id TEXT PRIMARY KEY, business_profile TEXT)');
    const save = db.prepare('INSERT INTO tenants VALUES (?, ?)');
    save.run(
      'mobile',
      JSON.stringify({
        business_name: 'Estúdio',
        team_structure: 'team',
        offerings: ['in_person_services'],
        in_person_location: 'client_place',
        address: 'Endereço antigo',
        parking: 'Como chegar ao endereço antigo',
        online_service_details: 'Link de uma época anterior',
        delivery_details: 'Envio de uma época anterior',
      }),
    );
    save.run(
      'pickup',
      JSON.stringify({
        business_name: 'Loja',
        offerings: ['physical_products'],
        product_delivery: ['pickup'],
        address: 'Endereço da loja',
        delivery_details: 'Frete de uma época anterior',
      }),
    );
    save.run(
      'shipping',
      JSON.stringify({
        business_name: 'Loja',
        offerings: ['physical_products'],
        product_delivery: ['shipping', 'pickup'],
        delivery_details: 'Entregas nas quartas.',
      }),
    );
    save.run('invalid', '{quebrado');

    const adjustment = readFileSync(
      'docs/runbooks/d1-updates/account-01-business-profile.sql',
      'utf8',
    );
    db.exec(adjustment);
    const read = db.prepare('SELECT business_profile AS profile FROM tenants WHERE id = ?');
    const profile = (id: string) => JSON.parse(String(read.get(id)?.profile));
    assert.deepEqual(profile('mobile'), {
      business_name: 'Estúdio',
      service_location_details:
        'No local do cliente. O negócio não recebe clientes em um endereço fixo.',
      internal_address: 'Endereço antigo',
      internal_parking: 'Como chegar ao endereço antigo',
      internal_online_service_details: 'Link de uma época anterior',
      internal_delivery_details: 'Envio de uma época anterior',
    });
    assert.deepEqual(profile('pickup'), {
      business_name: 'Loja',
      address: 'Endereço da loja',
      delivery_details: 'Retirada no endereço do negócio. Não fazemos envio.',
      internal_delivery_details: 'Frete de uma época anterior',
    });
    assert.match(
      profile('shipping').delivery_details,
      /retirada no endereço do negócio\.\nEntregas nas quartas\./,
    );
    assert.equal(read.get('invalid')?.profile, '{quebrado');
    const after = db.prepare('SELECT * FROM tenants ORDER BY id').all();
    db.exec(adjustment);
    assert.deepEqual(db.prepare('SELECT * FROM tenants ORDER BY id').all(), after);
  } finally {
    db.close();
  }
});

test('Limpeza dos vínculos deixa Consultivo e negócios que ainda precisam migrar', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(readFileSync('migrations/0001_schema.sql', 'utf8'));
    db.exec(`
      CREATE TABLE consultive_channel_rules (
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        channel TEXT NOT NULL CHECK(channel IN ('whatsapp','instagram')),
        rule_id TEXT REFERENCES rules(id) ON DELETE SET NULL,
        allow_catalog_actions INTEGER NOT NULL DEFAULT 0 CHECK(allow_catalog_actions IN (0,1)),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        PRIMARY KEY (tenant_id, channel)
      );
      INSERT INTO tenants(id,name,preset_id) VALUES
        ('agenda-new','Agenda revisada','agenda_services'), ('agenda-old','Agenda a revisar','agenda_services'),
        ('store-new','Loja revisada','link_sales'), ('store-old','Loja a revisar','link_sales'),
        ('consultive','Consultoria','consultive_leads');
      INSERT INTO agenda_attendance(tenant_id,updated_at) VALUES ('agenda-new','seleção');
      INSERT INTO store_attendance(tenant_id) VALUES ('store-new');
      INSERT INTO rules(id,tenant_id,name,steps_json)
        SELECT id,id,name,'{"qualification_questions":["Qual o interesse?"],"attendance_mode":"chat"}' FROM tenants
        WHERE id IN ('agenda-new','agenda-old','store-new','store-old','consultive');
      INSERT INTO consultive_channel_rules(tenant_id,channel,rule_id)
        SELECT tenant_id,'whatsapp',id FROM rules;
    `);
    const adjustment = readFileSync(
      'docs/runbooks/d1-updates/attendance-04-unlink-selected.sql',
      'utf8',
    );
    db.exec(adjustment);
    db.exec(adjustment);
    assert.deepEqual(
      db
        .prepare('SELECT tenant_id FROM consultive_channel_rules ORDER BY tenant_id')
        .all()
        .map(({ tenant_id }) => tenant_id),
      ['agenda-old', 'consultive', 'store-old'],
    );
    assert.equal(db.prepare('SELECT count(*) AS total FROM rules').get()?.total, 5);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    db.close();
  }
});
