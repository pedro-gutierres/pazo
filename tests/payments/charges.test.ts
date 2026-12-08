import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { ensureConversation } from '../../src/channels';
import {
  pendingInformedCharges,
  recordInformedCharge,
  resolveInformedCharge,
} from '../../src/payments';
import { MockD1Database } from '../helpers/d1-mock';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

function createDb() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite
    .prepare(`INSERT INTO tenants(id, name, preset_id) VALUES ('t1', 'Loja', 'link_sales')`)
    .run();
  db.sqlite.prepare(`INSERT INTO business_addons(tenant_id, addon) VALUES ('t1', 'crm')`).run();
  connectWhatsAppFixture(db.sqlite, 't1', { phone: '100200300' });
  return db;
}

test('Pagamentos (charges): deduplica cobrança informada, vincula contact_id e resolve sem corrida', async () => {
  const db = createDb();
  const d1 = db as unknown as D1Database;
  const userId = Number(
    db.sqlite
      .prepare(
        `INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES('t1','dono@pazo.test','h','Dono','user')`,
      )
      .run().lastInsertRowid,
  );
  const conv = await ensureConversation(d1, 't1', 'whatsapp', '100200300', '5511999990000', 'João');

  await recordInformedCharge(d1, {
    tenantId: 't1',
    conversationId: conv.id,
    subjectType: 'product',
    subjectId: 'curso-1',
    subjectName: 'Curso Completo',
    amountCents: 29700,
    method: 'pix',
  });
  // Repetição idempotente não duplica cobrança informada pendente
  await recordInformedCharge(d1, {
    tenantId: 't1',
    conversationId: conv.id,
    subjectType: 'product',
    subjectId: 'curso-1',
    subjectName: 'Curso Completo',
    amountCents: 29700,
    method: 'pix',
  });

  const listed = await pendingInformedCharges(d1, 't1');
  assert.equal(listed.total, 1);
  assert.equal(listed.claims[0]?.contact_name, 'João');
  assert.equal(listed.claims[0]?.product_name, 'Curso Completo');
  assert.equal(listed.claims[0]?.value_cents, 29700);

  const row = db.sqlite
    .prepare('SELECT contact_id, status FROM charges WHERE id=?')
    .get(listed.claims[0]!.id) as { contact_id: string | null; status: string };
  assert.equal(row.contact_id, conv.contact_id);
  assert.equal(row.status, 'informed');

  const actor = { id: userId, name: 'Dono' };
  const [first, second] = await Promise.allSettled([
    resolveInformedCharge(d1, { tenantId: 't1', id: listed.claims[0]!.id, confirm: true, actor }),
    resolveInformedCharge(d1, { tenantId: 't1', id: listed.claims[0]!.id, confirm: false, actor }),
  ]);
  assert.equal(first.status, 'fulfilled');
  assert.equal(second.status, 'rejected');
  assert.equal((second as PromiseRejectedResult).reason.status, 409);

  const after = db.sqlite
    .prepare('SELECT status, resolved_by, amount_cents FROM charges WHERE id=?')
    .get(listed.claims[0]!.id) as {
    status: string;
    resolved_by: number | null;
    amount_cents: number | null;
  };
  assert.equal(after.status, 'confirmed');
  assert.equal(after.resolved_by, userId);
  assert.equal(after.amount_cents, 29700);
});

test('Pagamentos (charges): grava amount_cents ao confirmar cobrança sem valor prévio e funciona sem CRM', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite
    .prepare(
      `INSERT INTO tenants(id, name, preset_id) VALUES ('t2', 'Loja Sem Funil', 'link_sales')`,
    )
    .run();
  connectWhatsAppFixture(db.sqlite, 't2', { phone: '100200301' });
  const d1 = db as unknown as D1Database;
  const userId = Number(
    db.sqlite
      .prepare(
        `INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES('t2','loja@pazo.test','h','Dono','user')`,
      )
      .run().lastInsertRowid,
  );
  const conv = await ensureConversation(d1, 't2', 'whatsapp', '100200301', '5511977770000', 'Bia');

  await recordInformedCharge(d1, {
    tenantId: 't2',
    conversationId: conv.id,
    subjectType: 'product',
    subjectId: 'p-1',
    subjectName: 'Camiseta',
    amountCents: null,
    method: 'pix',
  });

  const listed = await pendingInformedCharges(d1, 't2');
  assert.equal(listed.total, 1);
  const res = await resolveInformedCharge(d1, {
    tenantId: 't2',
    id: listed.claims[0]!.id,
    confirm: true,
    actor: { id: userId, name: 'Dono' },
    valueCents: 8990,
  });
  assert.equal(res.sale, false);
  const confirmed = db.sqlite
    .prepare('SELECT status, amount_cents FROM charges WHERE id=?')
    .get(listed.claims[0]!.id) as { status: string; amount_cents: number | null };
  assert.equal(confirmed.status, 'confirmed');
  assert.equal(confirmed.amount_cents, 8990);
});
