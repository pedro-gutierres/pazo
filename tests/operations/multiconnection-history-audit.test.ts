import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { auditHistory } from '../../scripts/audit-multiconnection-history.mjs';

const shared = `
  CREATE TABLE users(id INTEGER PRIMARY KEY, session_version INTEGER NOT NULL);
  CREATE TABLE charges(id TEXT PRIMARY KEY, amount_cents INTEGER NOT NULL);
  CREATE TABLE channel_accounts(id INTEGER PRIMARY KEY, tenant_id TEXT, channel TEXT, external_account_id TEXT, connection_version INTEGER);
  CREATE TABLE conversations(id TEXT PRIMARY KEY, tenant_id TEXT, channel_account_id INTEGER);
  CREATE TABLE messages(id INTEGER PRIMARY KEY, tenant_id TEXT, channel_account_id INTEGER, wa_message_id TEXT, content TEXT);
  INSERT INTO users VALUES(1,3);
  INSERT INTO charges VALUES('c1',3000);
  INSERT INTO channel_accounts VALUES(1,'t','whatsapp','1101',2),(2,'t','whatsapp','1102',1);
  INSERT INTO conversations VALUES('conversation','t',1);
  INSERT INTO messages VALUES(1,'t',1,'m1','conteúdo sintético que não deve aparecer no relatório');
`;
const legacy = `
  CREATE TABLE whatsapp_import_batches(object_key TEXT PRIMARY KEY,tenant_id TEXT,phone_number_id TEXT);
  CREATE TABLE whatsapp_history_media(tenant_id TEXT,generation INTEGER,message_id TEXT);
  CREATE TABLE whatsapp_sync(tenant_id TEXT,generation INTEGER,kind TEXT);
  CREATE TABLE followup_jobs(id TEXT PRIMARY KEY,tenant_id TEXT,conversation_id TEXT,status TEXT);
  CREATE TABLE integration_deliveries(id TEXT PRIMARY KEY,tenant_id TEXT,conversation_id TEXT,kind TEXT,status TEXT);
  INSERT INTO whatsapp_import_batches VALUES('object','t','1101');
  INSERT INTO whatsapp_history_media VALUES('t',2,'m1');
  INSERT INTO whatsapp_sync VALUES('t',2,'history');
  INSERT INTO followup_jobs VALUES('job','t','conversation','sent');
  INSERT INTO integration_deliveries VALUES('delivery','t','conversation','meta_capi','sent');
`;

test('T36 · Auditoria detecta perda de histórico, sessão, cobrança e origem divergente sem gravar nem expor conteúdo', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pazo-history-audit-'));
  const before = join(dir, 'before.sqlite');
  const after = join(dir, 'after.sqlite');
  const source = new DatabaseSync(before);
  const target = new DatabaseSync(after);
  t.after(() => {
    target.close();
    source.close();
    rmSync(dir, { recursive: true, force: true });
  });
  source.exec(shared + legacy);
  target.exec(shared + legacy);
  for (const table of [
    'whatsapp_import_batches',
    'whatsapp_history_media',
    'whatsapp_sync',
    'followup_jobs',
    'integration_deliveries',
  ]) {
    target.exec(`ALTER TABLE ${table} ADD COLUMN channel_account_id INTEGER DEFAULT 1;`);
  }
  const baseline = auditHistory(before, after);
  assert.deepEqual(baseline.differences, []);
  assert.deepEqual(baseline.origins, []);

  source.exec("INSERT INTO followup_jobs VALUES('pending','t','conversation','processing')");
  target.exec(`
    DELETE FROM messages;
    UPDATE charges SET amount_cents=2000;
    UPDATE users SET session_version=4;
    UPDATE whatsapp_import_batches SET channel_account_id=2;
    UPDATE whatsapp_history_media SET channel_account_id=2;
    UPDATE whatsapp_sync SET channel_account_id=2;
    UPDATE followup_jobs SET channel_account_id=2;
    UPDATE integration_deliveries SET channel_account_id=2;
  `);
  const report = auditHistory(before, after);
  assert.deepEqual(
    report.differences.map(({ table }) => table),
    ['charges', 'followup_jobs', 'messages', 'users'],
  );
  assert.equal(report.origins.length, 6);
  assert.ok(report.origins.every(({ affected }) => affected === 1));
  assert.doesNotMatch(JSON.stringify(report), /conteúdo sintético|1101|conversation/);
  assert.equal(target.prepare('SELECT amount_cents FROM charges').get()?.amount_cents, 2000);
  assert.equal(source.prepare('SELECT amount_cents FROM charges').get()?.amount_cents, 3000);
  assert.equal(target.prepare('SELECT COUNT(*) AS n FROM messages').get()?.n, 0);
});
