import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { concludeForgottenAttendance } from '../../src/agenda/attendance-outcome';
import { ensureConversation } from '../../src/channels';
import { conversationCrm } from '../../src/crm';
import { recordInformedCharge, resolveInformedCharge } from '../../src/payments';
import { expireStaleLeads } from '../../src/crm/stale-leads';
import { MockD1Database } from '../helpers/d1-mock';
import { seedPersonWithSchedule } from '../helpers/people-fixtures';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

const day = 86_400_000;

async function setup() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite
    .prepare(`INSERT INTO tenants(id,name,preset_id) VALUES('t','Studio','agenda_services')`)
    .run();
  db.sqlite.prepare(`INSERT INTO business_addons(tenant_id,addon) VALUES('t','crm')`).run();
  connectWhatsAppFixture(db.sqlite, 't', { phone: '100200300' });
  const professional = seedPersonWithSchedule(db.sqlite, 't', { name: 'Bia', active: 1 });
  const d1 = db as unknown as D1Database;
  const sql = (query: string, ...args: (string | number | null)[]) =>
    db.sqlite.prepare(query).run(...args);
  const row = <T>(query: string, ...args: (string | number | null)[]) =>
    ({ ...(db.sqlite.prepare(query).get(...args) as object) }) as T;
  const slug = (name: string) =>
    row<{ id: string }>('SELECT id FROM crm_stages WHERE tenant_id=? AND slug=?', 't', name).id;
  const lead = (id: string) =>
    row<{ slug: string; lost_reason: string | null; deal_value_cents: number | null }>(
      `SELECT s.slug,c.lost_reason,c.deal_value_cents FROM conversations c
      JOIN crm_effective_stages e ON e.conversation_id=c.id JOIN crm_stages s ON s.id=e.stage_id WHERE c.id=?`,
      id,
    );
  let contact = 0;
  const conversation = async () => {
    const id = (await ensureConversation(d1, 't', 'whatsapp', '100200300', `5511900${++contact}`))
      .id;
    inbound(id);
    return id;
  };
  const inbound = (id: string, origin = 'live', at?: string) =>
    sql(
      `INSERT INTO messages(tenant_id,channel,conversation_id,direction,body,message_origin,created_at,provider_received_at)
      VALUES('t','whatsapp',?,'in','Oi',?,coalesce(?,datetime('now')),coalesce(?,datetime('now')))`,
      id,
      origin,
      at ?? null,
      at ?? null,
    );
  let slot = 0;
  const appointment = (id: string | null, scheduledAt?: string) => {
    const at = scheduledAt ?? `2030-01-01 ${String(8 + slot++).padStart(2, '0')}:00`;
    return Number(
      sql(
        `INSERT INTO appointments(tenant_id,contact_name,scheduled_at,ends_at,status,origin_conversation_id,professional_id,professional_name)
        VALUES('t','Ana',?,strftime('%Y-%m-%d %H:%M',?,'+30 minutes'),'scheduled',?,?,'Bia')`,
        at,
        at,
        id,
        professional,
      ).lastInsertRowid,
    );
  };
  const sale = (id: string, cents: number, at: string) =>
    sql(
      `INSERT INTO conversation_conversions(id,tenant_id,conversation_id,actor_name,value_cents,notes,created_at)
      VALUES(?,'t',?,'Equipe',?,'',?)`,
      crypto.randomUUID(),
      id,
      cents,
      at,
    );
  return { db, d1, sql, row, slug, lead, conversation, inbound, appointment, sale };
}

test('Cliente que já comprou e agenda de novo abre um novo ciclo, com o histórico à parte', async () => {
  const s = await setup();
  const id = await s.conversation();
  s.sale(id, 8000, '2026-01-10 10:00:00');
  assert.deepEqual(s.lead(id), { slug: 'won', lost_reason: null, deal_value_cents: 8000 });

  s.appointment(id);
  assert.deepEqual(s.lead(id), { slug: 'booked', lost_reason: null, deal_value_cents: null });

  s.sale(id, 9500, '2099-01-01 10:00:00');
  assert.deepEqual(s.lead(id), { slug: 'won', lost_reason: null, deal_value_cents: 9500 });
  const crm = (await conversationCrm(s.d1, 't', id, { crm: true, followup: false })).crm as any;
  assert.equal(crm.sale_count, 1);
  assert.equal(crm.sales_total_cents, 9500);
  assert.equal(crm.previous_sale_count, 1);
  assert.equal(crm.previous_sales_cents, 8000);
});

test('Perdido volta para Novo quando o contato escreve de novo, mas não com histórico importado', async () => {
  const s = await setup();
  const id = await s.conversation();
  s.sql(
    `UPDATE conversations SET crm_stage_id=?,lost_reason='Preço',stage_updated_at=datetime('now','-1 day') WHERE id=?`,
    s.slug('lost'),
    id,
  );
  s.inbound(id, 'history', '2020-01-01 10:00:00');
  assert.equal(s.lead(id).slug, 'lost');
  s.inbound(id);
  assert.deepEqual(s.lead(id), { slug: 'new', lost_reason: null, deal_value_cents: null });
});

test('Pagamento informado e qualificação de um cliente que já comprou reabrem o lead', async () => {
  const s = await setup();
  const paid = await s.conversation();
  s.sale(paid, 5000, '2026-01-10 10:00:00');
  await recordInformedCharge(s.d1, {
    tenantId: 't',
    conversationId: paid,
    subjectId: 'guia',
    subjectName: 'Guia',
    amountCents: 2900,
  });
  assert.equal(s.lead(paid).slug, 'new');
  const claim = s.row<{ id: string }>('SELECT id FROM charges WHERE conversation_id=?', paid);
  await resolveInformedCharge(s.d1, {
    tenantId: 't',
    id: claim.id,
    confirm: true,
    actor: {
      id: Number(
        s.sql(
          `INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES('t','e@pazo.example','h','Equipe','user')`,
        ).lastInsertRowid,
      ),
      name: 'Equipe',
    },
  });
  assert.deepEqual(s.lead(paid), { slug: 'won', lost_reason: null, deal_value_cents: 2900 });

  const asked = await s.conversation();
  s.sale(asked, 5000, '2026-01-10 10:00:00');
  const message = s.row<{ id: number }>(
    'SELECT id FROM messages WHERE conversation_id=? ORDER BY id DESC',
    asked,
  ).id;
  s.sql(
    `INSERT INTO attendance_qualification_evidence(tenant_id,conversation_id,rule_id,rule_version,question_id,message_id,excerpt)
    VALUES('t',?,'r','1',1,?,'quero de novo')`,
    asked,
    message,
  );
  assert.deepEqual(s.lead(asked), {
    slug: 'qualifying',
    lost_reason: null,
    deal_value_cents: null,
  });
});

test('Lead aberto sem resposta há 15 dias vai para Perdido; quem tem agenda, pagamento ou conversa recente fica', async () => {
  const s = await setup();
  const old = new Date(Date.now() - 16 * day).toISOString().slice(0, 19).replace('T', ' ');
  const stale = await s.conversation();
  const recent = await s.conversation();
  const booked = await s.conversation();
  const claimed = await s.conversation();
  for (const id of [stale, recent, booked, claimed])
    s.sql(
      'UPDATE conversations SET last_inbound_at=?,crm_entered_at=?,stage_updated_at=? WHERE id=?',
      old,
      old,
      old,
      id,
    );
  s.sql(
    `UPDATE messages SET created_at=? WHERE conversation_id IN (?,?,?)`,
    old,
    stale,
    booked,
    claimed,
  );
  s.appointment(booked);
  s.sql(
    `UPDATE conversations SET stage_updated_at=?,crm_stage_id=? WHERE id=?`,
    old,
    s.slug('qualifying'),
    booked,
  );
  await recordInformedCharge(s.d1, {
    tenantId: 't',
    conversationId: claimed,
    subjectId: 'guia',
    subjectName: 'Guia',
    amountCents: null,
  });
  s.sql('UPDATE conversations SET stage_updated_at=? WHERE id=?', old, claimed);

  assert.deepEqual(await expireStaleLeads(s.d1), { expired: 1 });
  assert.deepEqual(s.lead(stale), {
    slug: 'lost',
    lost_reason: 'Sem resposta',
    deal_value_cents: null,
  });
  assert.equal(s.lead(recent).slug, 'new');
  assert.equal(s.lead(booked).slug, 'qualifying');
  assert.equal(s.lead(claimed).slug, 'new');

  s.inbound(stale);
  assert.deepEqual(s.lead(stale), { slug: 'new', lost_reason: null, deal_value_cents: null });
});

test('Atendimento sem confirmação há 14 dias é concluído sem venda e com nota', async () => {
  const s = await setup();
  const now = Date.parse('2026-12-20T12:00:00Z');
  const forgotten = s.appointment(null, '2026-12-01 10:00');
  const recent = s.appointment(null, '2026-12-10 10:00');
  assert.deepEqual(await concludeForgottenAttendance(s.d1, now), { concluded: 1 });
  assert.deepEqual(
    s.row('SELECT status,payment_status,notes FROM appointments WHERE id=?', forgotten),
    {
      status: 'completed',
      payment_status: null,
      notes: 'Concluído sem confirmação depois de 14 dias.',
    },
  );
  assert.equal(
    s.row<{ status: string }>('SELECT status FROM appointments WHERE id=?', recent).status,
    'scheduled',
  );
  assert.equal(s.row<{ n: number }>('SELECT count(*) AS n FROM conversation_conversions').n, 0);
});

test('Descartar e confirmar o mesmo pagamento ao mesmo tempo chega a um só resultado', async () => {
  const s = await setup();
  const actor = (email: string) => ({
    id: Number(
      s.sql(
        `INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES('t',?,'h','Equipe','user')`,
        email,
      ).lastInsertRowid,
    ),
    name: 'Equipe',
  });
  const ana = actor('ana@pazo.example');
  const bia = actor('bia@pazo.example');
  const id = await s.conversation();
  await recordInformedCharge(s.d1, {
    tenantId: 't',
    conversationId: id,
    subjectId: 'guia',
    subjectName: 'Guia',
    amountCents: 2900,
  });
  const claim = s.row<{ id: string }>('SELECT id FROM charges WHERE conversation_id=?', id);

  // As duas pessoas abrem o aviso pendente; Ana descarta enquanto Bia confirma.
  const results = await Promise.allSettled([
    resolveInformedCharge(s.d1, { tenantId: 't', id: claim.id, confirm: false, actor: ana }),
    resolveInformedCharge(s.d1, { tenantId: 't', id: claim.id, confirm: true, actor: bia }),
  ]);
  assert.deepEqual(
    results.map((result) => result.status),
    ['fulfilled', 'rejected'],
    'quem chegou depois recebe o aviso de que o pagamento já foi resolvido',
  );
  const late = results[1] as PromiseRejectedResult;
  assert.equal(late.reason.status, 409);

  const status = s.row<{ status: string }>('SELECT status FROM charges WHERE id=?', claim.id);
  assert.equal(status.status, 'discarded');
  const sales = s.row<{ total: number }>(
    'SELECT count(*) AS total FROM conversation_conversions WHERE conversation_id=?',
    id,
  );
  assert.equal(sales.total, 0, 'pagamento descartado não vira venda');
  assert.notEqual(s.lead(id).slug, 'won');

  // Na ordem inversa, a confirmação vale e o descarte atrasado não apaga a venda.
  const other = await s.conversation();
  await recordInformedCharge(s.d1, {
    tenantId: 't',
    conversationId: other,
    subjectId: 'guia',
    subjectName: 'Guia',
    amountCents: 2900,
  });
  const second = s.row<{ id: string }>('SELECT id FROM charges WHERE conversation_id=?', other);
  const reversed = await Promise.allSettled([
    resolveInformedCharge(s.d1, { tenantId: 't', id: second.id, confirm: true, actor: bia }),
    resolveInformedCharge(s.d1, { tenantId: 't', id: second.id, confirm: false, actor: ana }),
  ]);
  assert.deepEqual(
    reversed.map((result) => result.status),
    ['fulfilled', 'rejected'],
  );
  assert.equal((reversed[1] as PromiseRejectedResult).reason.status, 409);
  assert.equal(s.lead(other).slug, 'won');
});
