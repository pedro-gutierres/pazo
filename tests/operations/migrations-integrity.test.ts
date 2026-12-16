import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { MockD1Database } from '../helpers/d1-mock';
import { seedBusiness, testDb } from '../helpers/fixtures';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import fs from 'node:fs';

test('Schema e sequência de migrações garantem integridade, chaves estrangeiras e seeds obrigatórios', () => {
  const files = fs
    .readdirSync('migrations')
    .filter((file) => file.endsWith('.sql'))
    .sort();
  assert.ok(files.length >= 1);
  files.forEach((file, idx) => {
    const match = /^(\d{4})_[a-z0-9_]+\.sql$/.exec(file);
    assert.ok(match, `Nome de migração fora do padrão: ${file}`);
    assert.equal(Number(match[1]), idx + 1, `Sequência de migração quebrada em ${file}`);
  });
  const db = new MockD1Database();
  db.sqlite.exec('PRAGMA foreign_keys = ON;');
  db.applyMigrations(path.resolve('migrations'));
  assert.deepEqual(db.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.sqlite.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
  const offers = db.sqlite
    .prepare('SELECT id, plan_id, name FROM plan_offers ORDER BY id')
    .all()
    .map((r) => ({ ...r }));
  assert.deepEqual(offers, [
    { id: 'free-v1', plan_id: 'free', name: 'Free' },
    { id: 'pro-v1', plan_id: 'pro', name: 'Pro' },
    { id: 'ultra-v1', plan_id: 'ultra', name: 'Ultra' },
  ]);
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT count(*) AS n FROM pragma_table_info('tenants') WHERE name IN ('business_kind','business_sector','business_sectors','trial_ends_at','commercial_status','business_niche')",
      )
      .get()?.n,
    0,
  );
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT count(*) AS n FROM pragma_table_info('professionals') WHERE name='specialty'",
      )
      .get()?.n,
    0,
  );
  db.sqlite.exec("INSERT INTO tenants(id,name) VALUES('t-check','Negócio')");
  const ruleColumns = db.sqlite
    .prepare("PRAGMA table_info('rules')")
    .all()
    .map((column) => column.name);
  assert.ok(!ruleColumns.includes('objective_type'));
  for (const steps of [{}, { service_ids: [], products: [] }, { qualification_questions: [] }]) {
    assert.throws(
      () =>
        db.sqlite
          .prepare(
            "INSERT INTO rules(id,tenant_id,name,steps_json) VALUES('bad','t-check','Formato inválido',?)",
          )
          .run(JSON.stringify(steps)),
      /CHECK constraint failed/,
    );
  }
});

test('O schema aceita vários números por canal, mas cada número fica em um negócio só', (t) => {
  const db = testDb(t);
  const names = new Set(
    db.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type='index'")
      .all()
      .map((row) => row.name),
  );
  assert.equal(names.has('idx_connected_workspace_channel'), false);
  assert.equal(names.has('idx_connected_channel_account'), true);
  assert.equal(names.has('idx_channel_accounts_workspace_channel_status'), true);
  assert.equal(names.has('idx_messages_account_external'), true);

  seedBusiness(db.sqlite, { id: 'bela' });
  seedBusiness(db.sqlite, { id: 'outro' });
  connectWhatsAppFixture(db.sqlite, 'bela', { phone: '1101' });
  connectWhatsAppFixture(db.sqlite, 'bela', { phone: '1102' });
  assert.throws(
    () => connectWhatsAppFixture(db.sqlite, 'outro', { phone: '1101' }),
    /UNIQUE constraint failed/,
  );
  assert.deepEqual(db.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
});
