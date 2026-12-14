import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { MockD1Database } from '../helpers/d1-mock';

const transitionSql = fs.readFileSync(
  path.resolve('docs/runbooks/d1-updates/multiconnection-01-schema-transition.sql'),
  'utf8',
);

function buildLegacySnapshot(legacyPath: string) {
  const legacy = new DatabaseSync(legacyPath);
  legacy.exec(`
    CREATE TABLE channel_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      external_account_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'connected'
    );
    CREATE TABLE consultive_channel_rules (
      tenant_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      rule_id TEXT,
      allow_catalog_actions INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT '2026-12-01T10:00:00.000Z',
      PRIMARY KEY (tenant_id, channel)
    );
    CREATE TABLE agenda_attendance (
      tenant_id TEXT PRIMARY KEY,
      service_ids_json TEXT NOT NULL,
      delay_tolerance TEXT,
      allow_catalog_actions INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT '2026-12-01T10:00:00.000Z'
    );
    CREATE TABLE store_attendance (
      tenant_id TEXT PRIMARY KEY,
      featured_products_json TEXT NOT NULL,
      allow_catalog_actions INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT '2026-12-01T10:00:00.000Z'
    );
    CREATE TABLE channel_settings (
      tenant_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      typing_indicator_phone_id TEXT,
      PRIMARY KEY (tenant_id, channel)
    );
    CREATE TABLE messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      channel_account_id INTEGER,
      wa_message_id TEXT
    );
  `);
  return legacy;
}

test('T36 · Transição local preserva vínculos, divide Consultivo divergente, é idempotente e mantém integridade D1', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pazo-t36-'));
  const legacyPath = path.join(dir, 'anterior.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const legacy = buildLegacySnapshot(legacyPath);
  legacy.exec(`
    INSERT INTO channel_accounts (id, tenant_id, channel, external_account_id, status) VALUES
      (10, 't-agenda', 'whatsapp', '5511000010', 'connected'),
      (20, 't-consult', 'whatsapp', '5511000020', 'connected'),
      (21, 't-consult', 'instagram', '17841400021', 'connected'),
      (30, 't-store', 'whatsapp', '5511000030', 'connected');
    INSERT INTO agenda_attendance (tenant_id, service_ids_json, delay_tolerance, allow_catalog_actions)
      VALUES ('t-agenda', '["srv-corte"]', '10 minutos', 0);
    INSERT INTO store_attendance (tenant_id, featured_products_json, allow_catalog_actions)
      VALUES ('t-store', '[{"id":"prod-a"}]', 1);
    INSERT INTO consultive_channel_rules (tenant_id, channel, rule_id, allow_catalog_actions) VALUES
      ('t-consult', 'whatsapp', 'rule-wa', 0),
      ('t-consult', 'instagram', 'rule-ig', 1);
    INSERT INTO channel_settings (tenant_id, channel, typing_indicator_phone_id)
      VALUES ('t-agenda', 'whatsapp', '5511000010');
    INSERT INTO messages (tenant_id, channel_account_id, wa_message_id) VALUES
      ('t-agenda', 10, 'wamid.shared.1'),
      ('t-consult', 20, 'wamid.shared.1');
  `);
  legacy.close();

  const target = new MockD1Database();
  t.after(() => target.sqlite.close());
  target.applyMigrations(path.resolve('migrations'));
  target.sqlite.exec(`
    INSERT INTO tenants (id, slug, name, preset_id, active) VALUES
      ('t-agenda', 't-agenda', 'Studio Bela', 'agenda_services', 1),
      ('t-consult', 't-consult', 'Mentoria Horizonte', 'consultive_leads', 1),
      ('t-store', 't-store', 'Bela Cursos', 'link_sales', 1);
    INSERT INTO channel_accounts (id, tenant_id, channel, external_account_id, status, ai_enabled) VALUES
      (10, 't-agenda', 'whatsapp', '5511000010', 'connected', 1),
      (20, 't-consult', 'whatsapp', '5511000020', 'connected', 1),
      (21, 't-consult', 'instagram', '17841400021', 'connected', 0),
      (30, 't-store', 'whatsapp', '5511000030', 'connected', 0);
    INSERT INTO rules (id, tenant_id, name, steps_json, behavior_json) VALUES
      ('rule-wa', 't-consult', 'Regra WA', '{"qualification_questions":[],"attendance_mode":"chat"}', '{}'),
      ('rule-ig', 't-consult', 'Regra IG', '{"qualification_questions":[],"attendance_mode":"chat"}', '{}');
    DELETE FROM attendance_profiles;
  `);

  target.sqlite.exec(`ATTACH DATABASE '${legacyPath.replace(/'/g, "''")}' AS anterior;`);
  target.sqlite.exec(transitionSql);

  // Idempotência: rodar de novo não falha nem duplica linhas.
  target.sqlite.exec(transitionSql);
  // Uma edição fora da projeção impede reutilizar o recorte de conversão como reparo.
  target.sqlite.exec(
    "UPDATE agenda_attendance SET delay_tolerance='20 minutos' WHERE tenant_id='t-agenda'",
  );
  assert.throws(() => target.sqlite.exec(transitionSql), /CHECK constraint failed/);
  assert.equal(target.sqlite.isTransaction, false);
  assert.equal(
    target.sqlite
      .prepare("SELECT delay_tolerance FROM agenda_attendance WHERE tenant_id='t-agenda'")
      .get()?.delay_tolerance,
    '20 minutos',
  );
  target.sqlite.exec(
    "UPDATE agenda_attendance SET delay_tolerance='10 minutos' WHERE tenant_id='t-agenda'",
  );
  target.sqlite.exec(
    'DROP VIEW temp.transition_issues; DROP VIEW temp.transition_consultive; DROP TABLE temp.transition_guard',
  );
  target.sqlite.exec('DETACH DATABASE anterior;');

  // Perfis criados: 3 padrões + 1 instagram-migrated no Consultivo divergente.
  const profiles = target.sqlite
    .prepare('SELECT tenant_id, id, is_default FROM attendance_profiles ORDER BY tenant_id, id')
    .all() as Array<{ tenant_id: string; id: string; is_default: number }>;
  assert.deepEqual(
    profiles.map((r) => [r.tenant_id, r.id, r.is_default]),
    [
      ['t-agenda', 'default', 1],
      ['t-consult', 'default', 1],
      ['t-consult', 'instagram-migrated', 0],
      ['t-store', 'default', 1],
    ],
  );

  // Vínculos: IG do Consultivo foi ligado ao perfil instagram-migrated, WA ao default.
  const bindings = target.sqlite
    .prepare(
      'SELECT channel_account_id, attendance_id FROM attendance_bindings ORDER BY channel_account_id',
    )
    .all() as Array<{ channel_account_id: number; attendance_id: string }>;
  assert.deepEqual(
    bindings.map((r) => [r.channel_account_id, r.attendance_id]),
    [
      [10, 'default'],
      [20, 'default'],
      [21, 'instagram-migrated'],
      [30, 'default'],
    ],
  );

  // Regras consultivas migradas preservando regra e permissão extra de cada perfil.
  const consultRules = target.sqlite
    .prepare(
      'SELECT attendance_id, rule_id, allow_catalog_actions FROM consultive_attendance_rules ORDER BY attendance_id',
    )
    .all() as Array<{ attendance_id: string; rule_id: string; allow_catalog_actions: number }>;
  assert.deepEqual(
    consultRules.map((r) => [r.attendance_id, r.rule_id, r.allow_catalog_actions]),
    [
      ['default', 'rule-wa', 0],
      ['instagram-migrated', 'rule-ig', 1],
    ],
  );

  assert.equal(
    target.sqlite
      .prepare("SELECT delay_tolerance FROM agenda_attendance WHERE tenant_id='t-agenda'")
      .get()?.delay_tolerance,
    '10 minutos',
  );

  // Digitação migrada apenas para o número exato (10).
  const settings = target.sqlite
    .prepare('SELECT channel_account_id, typing_indicator FROM channel_settings')
    .all() as Array<{ channel_account_id: number; typing_indicator: number }>;
  assert.deepEqual(
    settings.map((r) => [r.channel_account_id, r.typing_indicator]),
    [[10, 1]],
  );

  // PRAGMA foreign_key_check vazio e integrity_check ok.
  assert.deepEqual(target.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
  assert.deepEqual(
    target.sqlite
      .prepare('PRAGMA integrity_check')
      .all()
      .map((r) => (r as { integrity_check: string }).integrity_check),
    ['ok'],
  );
});

test('T36 · Dados históricos ambíguos abortam a transição com segurança sem gravação destrutiva', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pazo-t36-ambiguous-'));
  const legacyPath = path.join(dir, 'anterior.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const legacy = buildLegacySnapshot(legacyPath);
  legacy.exec(`
    INSERT INTO channel_accounts (id, tenant_id, channel, external_account_id, status)
      VALUES (10, 't-agenda', 'whatsapp', '5511000010', 'connected');
    INSERT INTO agenda_attendance (tenant_id, service_ids_json, allow_catalog_actions)
      VALUES ('t-agenda', '["srv-corte"]', 0);
    -- Linha ambígua: mensagem WhatsApp sem channel_account_id comprovável.
    INSERT INTO messages (tenant_id, channel_account_id, wa_message_id)
      VALUES ('t-agenda', NULL, 'wamid.orphan.1');
  `);
  legacy.close();

  const target = new MockD1Database();
  t.after(() => target.sqlite.close());
  target.applyMigrations(path.resolve('migrations'));
  target.sqlite.exec(`
    INSERT INTO tenants (id, slug, name, preset_id, active) VALUES ('t-agenda', 't-agenda', 'Studio Bela', 'agenda_services', 1);
    INSERT INTO channel_accounts (id, tenant_id, channel, external_account_id, status) VALUES (10, 't-agenda', 'whatsapp', '5511000010', 'connected');
    DELETE FROM attendance_profiles;
  `);

  target.sqlite.exec(`ATTACH DATABASE '${legacyPath.replace(/'/g, "''")}' AS anterior;`);
  assert.throws(() => target.sqlite.exec(transitionSql), /CHECK constraint failed/);

  // Rollback completo: nenhuma linha foi gravada em attendance_profiles ou attendance_bindings.
  assert.equal(
    (target.sqlite.prepare('SELECT count(*) AS n FROM attendance_profiles').get() as { n: number })
      .n,
    0,
  );
  assert.equal(
    (target.sqlite.prepare('SELECT count(*) AS n FROM attendance_bindings').get() as { n: number })
      .n,
    0,
  );
  assert.deepEqual(target.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
});

for (const channel of ['whatsapp', 'instagram'] as const) {
  for (const other of ['missing', 'null', 'same-rule'] as const) {
    test(`T36 · Consultivo preserva a seleção de ${channel} com configuração vizinha ${other}`, (t) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pazo-t36-pair-'));
      const legacyPath = path.join(dir, 'anterior.sqlite');
      t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
      const legacy = buildLegacySnapshot(legacyPath);
      const opposite = channel === 'whatsapp' ? 'instagram' : 'whatsapp';
      legacy.exec(`
        INSERT INTO channel_accounts (id, tenant_id, channel, external_account_id) VALUES
          (11, 'consult', 'whatsapp', '111'), (12, 'consult', 'instagram', '222');
      `);
      const insert = legacy.prepare(
        "INSERT INTO consultive_channel_rules(tenant_id, channel, rule_id, allow_catalog_actions) VALUES ('consult', ?, ?, ?)",
      );
      insert.run(channel, 'rule', 1);
      if (other !== 'missing') insert.run(opposite, other === 'same-rule' ? 'rule' : null, 0);
      legacy.close();
      const target = new MockD1Database();
      t.after(() => target.sqlite.close());
      target.applyMigrations(path.resolve('migrations'));
      target.sqlite.exec(`
        INSERT INTO tenants (id, slug, name, preset_id) VALUES ('consult', 'consult', 'Consultivo', 'consultive_leads');
        INSERT INTO channel_accounts (id, tenant_id, channel, external_account_id) VALUES
          (11, 'consult', 'whatsapp', '111'), (12, 'consult', 'instagram', '222');
        INSERT INTO rules (id, tenant_id, name, steps_json)
          VALUES ('rule', 'consult', 'Regra', '{"qualification_questions":[],"attendance_mode":"chat"}');
      `);
      target.sqlite.prepare('ATTACH DATABASE ? AS anterior').run(legacyPath);
      target.sqlite.exec(transitionSql);
      target.sqlite.exec(transitionSql);
      const actual = target.sqlite
        .prepare(`
        SELECT a.channel, r.rule_id, COALESCE(r.allow_catalog_actions,0) AS allowed
        FROM channel_accounts a
        JOIN attendance_bindings b ON b.channel_account_id = a.id AND b.tenant_id = a.tenant_id
        LEFT JOIN consultive_attendance_rules r USING (tenant_id, attendance_id)
      `)
        .all();
      assert.deepEqual(
        Object.fromEntries(
          actual.map(({ channel, rule_id, allowed }) => [String(channel), [rule_id, allowed]]),
        ),
        { [channel]: ['rule', 1], [opposite]: [other === 'same-rule' ? 'rule' : null, 0] },
      );
      assert.deepEqual(target.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
    });
  }
}
