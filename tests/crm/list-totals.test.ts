import assert from 'node:assert/strict';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { ensureConversation } from '../../src/channels';
import { followupAudit } from '../../src/crm/followup-repo';
import { pendingInformedCharges } from '../../src/payments';
import { recentIntegrationDeliveries } from '../../src/crm/tracking-settings-repo';
import { MockD1Database } from '../helpers/d1-mock';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

// Listas do CRM com corte fixo: a tela recebe o total para avisar quando mostra só uma parte.

async function setup(t: TestContext) {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite.prepare(`INSERT INTO tenants(id,name) VALUES('t','Studio')`).run();
  connectWhatsAppFixture(db.sqlite, 't', { phone: '100200300' });
  const conn = db as unknown as D1Database;
  const conversation = await ensureConversation(
    conn,
    't',
    'whatsapp',
    '100200300',
    '5511900000001',
  );
  return { db, conn, conversationId: conversation.id };
}

test('Pagamentos informados trazem os 100 mais antigos e o total pendente', async (t) => {
  const { db, conn, conversationId } = await setup(t);
  const insert =
    db.sqlite.prepare(`INSERT INTO charges(id,tenant_id,conversation_id,subject_type,subject_id,subject_name,status,created_at)
    VALUES(?,'t',?,'product',?,'Guia','informed',datetime('2026-12-01 08:00',? || ' minutes'))`);
  for (let index = 0; index < 101; index++)
    insert.run(`claim-${index}`, conversationId, `produto-${index}`, `+${index}`);

  const { claims, total } = await pendingInformedCharges(conn, 't');
  assert.equal(total, 101);
  assert.equal(claims.length, 100);
  assert.equal(claims[0]?.id, 'claim-0');
  assert.equal(claims.at(-1)?.id, 'claim-99');
  assert.ok(claims.every((claim) => !('total' in claim)));
});

test('Auditoria do follow-up traz os 30 próximos, as 30 últimas e o total de cada lista', async (t) => {
  const { db, conn, conversationId } = await setup(t);
  const insert =
    db.sqlite.prepare(`INSERT INTO followup_jobs(channel_account_id,connection_version,ai_version,id,tenant_id,conversation_id,rule_id,
    cycle_anchor_msg_id,step_position,scheduled_for,status,next_attempt_at,created_at,updated_at)
    SELECT channel_account_id,0,0,?1,'t',?2,'regra',?3,0,?4,?5,?6,?7,?8 FROM conversations WHERE id=?2`);
  for (let index = 0; index < 31; index++) {
    const at = 1_800_000_000_000 + index * 60_000;
    insert.run(`next-${index}`, conversationId, index, at, 'pending', at, at, at);
    insert.run(`done-${index}`, conversationId, 1000 + index, at, 'sent', at, at, at);
  }

  const audit = await followupAudit(conn, 't');
  assert.equal(audit.upcoming.length, 30);
  assert.equal(audit.upcoming_total, 31);
  assert.equal(audit.upcoming[0]?.id, 'next-0');
  assert.equal(audit.recent.length, 30);
  assert.equal(audit.recent_total, 31);
  assert.equal(audit.recent[0]?.id, 'done-30');
  assert.ok([...audit.upcoming, ...audit.recent].every((entry) => !('total' in entry)));
});

test('Histórico de disparos traz as 30 entregas mais recentes e o total', async (t) => {
  const { db, conn } = await setup(t);
  const insert = db.sqlite.prepare(`INSERT INTO integration_deliveries(id,tenant_id,kind,target_id,
    event_name,event_id,payload_json,created_at) VALUES(?,'t','webhook','hook','lead.created',?,'{}',
    datetime('2026-12-01 08:00',? || ' minutes'))`);
  for (let index = 0; index < 31; index++)
    insert.run(`delivery-${index}`, `event-${index}`, `+${index}`);

  const { deliveries, total } = await recentIntegrationDeliveries(conn, 't');
  assert.equal(total, 31);
  assert.equal(deliveries.length, 30);
  assert.equal(deliveries[0]?.id, 'delivery-30');
  assert.ok(deliveries.every((delivery) => !('total' in delivery)));
});
