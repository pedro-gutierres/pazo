import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import worker from '../../src/index';
import { createSessionToken } from '../../src/account/auth';
import { concludeForgottenAttendance } from '../../src/agenda/attendance-outcome';
import { ensureConversation } from '../../src/channels';
import { MockD1Database } from '../helpers/d1-mock';
import type { Env } from '../../src/shared/types';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';
import { seedPersonWithSchedule } from '../helpers/people-fixtures';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

const now = Date.parse('2026-12-03T18:00:00Z'); // 15:00 em São Paulo
const config = {
  business_name: 'Studio Lumi',
};
const catalog = [
  {
    id: 'corte',
    kind: 'service' as const,
    pricing: 'paid' as const,
    name: 'Corte',
    price: '80.00',
    duration: '30 min',
  },
  {
    id: 'avaliacao',
    kind: 'service' as const,
    pricing: 'free' as const,
    name: 'Avaliação',
    duration: '30 min',
  },
];

async function setup() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const env = {
    DB: db as unknown as D1Database,
    AUTH_SECRET: 'auth-for-attendance-tests-32-chars',
  } as Env;
  db.sqlite
    .prepare(
      `INSERT INTO tenants(id,name,preset_id,business_profile) VALUES('t','Studio','agenda_services',?)`,
    )
    .run(JSON.stringify(config));
  db.sqlite.prepare(`INSERT INTO business_addons(tenant_id,addon) VALUES('t','crm')`).run();
  seedCatalogFixture(db.sqlite, 't', catalog);
  connectWhatsAppFixture(db.sqlite, 't', { phone: '100200300' });
  const userId = Number(
    db.sqlite
      .prepare(
        `INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES('t','dona@pazo.example','hash','Dona','user')`,
      )
      .run().lastInsertRowid,
  );
  db.sqlite.prepare('UPDATE tenants SET owner_user_id=? WHERE id=?').run(userId, 't');
  const professional = seedPersonWithSchedule(db.sqlite, 't', { name: 'Bia', active: 1 });
  const token = await createSessionToken(
    {
      userId,
      tenantId: 't',
      email: 'dona@pazo.example',
      name: 'Dona',
      role: 'user',
    },
    env.AUTH_SECRET,
  );
  const call = (method: string, body?: object) =>
    worker.fetch(
      new Request('https://pazo.test/api/appointments/attendance', {
        method,
        body: body ? JSON.stringify(body) : undefined,
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: 'auth_session=' + token,
          'Content-Type': 'application/json',
          'X-Workspace-Id': 't',
        },
      }),
      env,
    );
  let contact = 0;
  const appointment = async (service: string, scheduledAt: string, withConversation = true) => {
    const conversation = withConversation
      ? await ensureConversation(env.DB, 't', 'whatsapp', '100200300', `55119000000${++contact}`)
      : null;
    const id = Number(
      db.sqlite
        .prepare(
          `INSERT INTO appointments(tenant_id,contact_name,service_name,service_id,scheduled_at,ends_at,status,origin_conversation_id,origin_channel,professional_id,professional_name)
          VALUES('t','Ana',?,?,?,strftime('%Y-%m-%d %H:%M',?,'+30 minutes'),'scheduled',?,?,?,'Bia')`,
        )
        .run(
          service === 'corte' ? 'Corte' : 'Avaliação',
          service,
          scheduledAt,
          scheduledAt,
          conversation?.id ?? null,
          conversation?.channel ?? null,
          professional,
        ).lastInsertRowid,
    );
    return { id, conversationId: conversation?.id };
  };
  const stage = (conversationId?: string) => ({
    ...(db.sqlite
      .prepare(
        `SELECT s.slug,c.lost_reason FROM conversations c JOIN crm_stages s ON s.id=c.crm_stage_id WHERE c.id=?`,
      )
      .get(conversationId!) as { slug: string; lost_reason: string | null }),
  });
  const sales = (conversationId?: string) =>
    db.sqlite
      .prepare('SELECT value_cents,notes FROM conversation_conversions WHERE conversation_id=?')
      .all(conversationId!)
      .map((row) => ({ ...row })) as {
      value_cents: number;
      notes: string;
    }[];
  const status = (id: number) =>
    ({
      ...db.sqlite.prepare('SELECT status,payment_status FROM appointments WHERE id=?').get(id),
    }) as {
      status: string;
      payment_status: string | null;
    };
  /** Roda `action` logo depois de a confirmação ler o agendamento, antes de ela gravar. */
  const betweenReadAndWrite = (action: () => Promise<unknown>) => {
    const prepare = db.prepare.bind(db);
    let fired = false;
    db.prepare = (sql: string) => {
      const statement = prepare(sql);
      if (fired || !sql.includes('AS ends FROM appointments a WHERE a.id=?1')) return statement;
      const bind = statement.bind.bind(statement);
      statement.bind = (...values: unknown[]) => {
        const bound = bind(...values);
        const first = bound.first.bind(bound);
        bound.first = (async (column?: string) => {
          const row = await first(column);
          if (!fired) {
            fired = true;
            db.prepare = prepare;
            await action();
          }
          return row;
        }) as typeof bound.first;
        return bound;
      };
      return statement;
    };
  };
  return { db, env, call, appointment, stage, sales, status, betweenReadAndWrite };
}

test('Atendimento que já passou pede confirmação; pago registra uma venda só e fecha o lead', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const s = await setup();
  const past = await s.appointment('corte', '2026-12-03 10:00');
  await s.appointment('corte', '2026-12-03 16:00'); // ainda não aconteceu
  assert.equal(s.stage(past.conversationId).slug, 'booked');

  const list = await (await s.call('GET')).json();
  assert.deepEqual(
    list.to_confirm.map((item: any) => [
      item.id,
      item.value_cents,
      item.free,
      item.has_conversation,
    ]),
    [[past.id, 8000, false, true]],
  );
  assert.deepEqual(list.to_receive, []);

  const early = await s.call('POST', { id: past.id + 1, outcome: 'paid' });
  assert.equal(early.status, 409);
  assert.deepEqual(await early.json(), { error: 'Este atendimento ainda não terminou.' });

  const paid = await s.call('POST', {
    id: past.id,
    outcome: 'paid',
    value: 95.5,
  });
  assert.equal(paid.status, 200);
  assert.equal((await paid.json()).sale, true);
  assert.deepEqual(s.status(past.id), {
    status: 'completed',
    payment_status: 'paid',
  });
  assert.deepEqual(s.sales(past.conversationId), [{ value_cents: 9550, notes: 'Corte em 03/12' }]);
  assert.equal(s.stage(past.conversationId).slug, 'won');

  const again = await s.call('POST', { id: past.id, outcome: 'paid' });
  assert.equal(again.status, 409);
  assert.equal(s.sales(past.conversationId).length, 1);
  assert.deepEqual((await (await s.call('GET')).json()).to_confirm, []);
});

test('Ainda não pagou fica a receber até "Recebi", com o preço do catálogo', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const s = await setup();
  const item = await s.appointment('corte', '2026-12-02 10:00');
  assert.equal((await s.call('POST', { id: item.id, outcome: 'unpaid' })).status, 200);
  assert.deepEqual(s.status(item.id), {
    status: 'completed',
    payment_status: 'pending',
  });
  assert.deepEqual(s.sales(item.conversationId), []);
  const list = await (await s.call('GET')).json();
  assert.deepEqual(list.to_confirm, []);
  assert.deepEqual(
    list.to_receive.map((row: any) => row.id),
    [item.id],
  );

  assert.equal((await s.call('POST', { id: item.id, outcome: 'received' })).status, 200);
  assert.deepEqual(s.status(item.id), {
    status: 'completed',
    payment_status: 'paid',
  });
  assert.deepEqual(s.sales(item.conversationId), [{ value_cents: 8000, notes: 'Corte em 02/12' }]);
  assert.deepEqual((await (await s.call('GET')).json()).to_receive, []);
});

test('Não compareceu marca a falta e leva o lead para Perdido com o motivo', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const s = await setup();
  const item = await s.appointment('corte', '2026-12-03 09:00');
  assert.equal((await s.call('POST', { id: item.id, outcome: 'no_show' })).status, 200);
  assert.deepEqual(s.status(item.id), {
    status: 'no_show',
    payment_status: null,
  });
  assert.deepEqual(s.stage(item.conversationId), {
    slug: 'lost',
    lost_reason: 'Não compareceu',
  });
  assert.deepEqual(s.sales(item.conversationId), []);
});

test('Serviço gratuito e agendamento manual concluem sem venda', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const s = await setup();
  const free = await s.appointment('avaliacao', '2026-12-03 09:00');
  const manual = await s.appointment('corte', '2026-12-03 09:30', false);
  const list = await (await s.call('GET')).json();
  assert.deepEqual(
    list.to_confirm.map((row: any) => [row.free, row.has_conversation]),
    [
      [true, true],
      [false, false],
    ],
  );
  assert.equal((await s.call('POST', { id: free.id, outcome: 'done' })).status, 200);
  assert.deepEqual(s.status(free.id), {
    status: 'completed',
    payment_status: null,
  });
  assert.deepEqual(s.sales(free.conversationId), []);
  assert.equal(s.stage(free.conversationId).slug, 'booked');

  assert.equal((await s.call('POST', { id: manual.id, outcome: 'paid' })).status, 200);
  assert.deepEqual(s.status(manual.id), {
    status: 'completed',
    payment_status: 'paid',
  });
  assert.equal(
    s.db.sqlite.prepare('SELECT count(*) AS n FROM conversation_conversions').get()!.n,
    0,
  );

  const invalid = await s.call('POST', { id: free.id, outcome: 'maybe' });
  assert.equal(invalid.status, 400);
});

test('Pago e Não compareceu ao mesmo tempo chegam a um só resultado', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const s = await setup();

  // Ana marca "Pago" e, entre a leitura e a gravação dela, Bia marca "Não compareceu".
  const missed = await s.appointment('corte', '2026-12-03 09:00');
  let other: Response | undefined;
  s.betweenReadAndWrite(async () => {
    other = await s.call('POST', { id: missed.id, outcome: 'no_show' });
  });
  const late = await s.call('POST', { id: missed.id, outcome: 'paid', value: 80 });
  assert.equal(other?.status, 200);
  assert.equal(
    late.status,
    409,
    'quem chegou depois é avisado de que o atendimento já foi resolvido',
  );
  assert.deepEqual(s.status(missed.id), { status: 'no_show', payment_status: null });
  assert.deepEqual(s.sales(missed.conversationId), [], 'falta não vira venda');
  assert.equal(s.stage(missed.conversationId).slug, 'lost');

  // Na ordem inversa, o pagamento vale e a falta atrasada não apaga a venda.
  const paid = await s.appointment('corte', '2026-12-03 10:00');
  s.betweenReadAndWrite(async () => {
    other = await s.call('POST', { id: paid.id, outcome: 'paid', value: 80 });
  });
  const lateNoShow = await s.call('POST', { id: paid.id, outcome: 'no_show' });
  assert.equal(other?.status, 200);
  assert.equal(lateNoShow.status, 409);
  assert.deepEqual(s.status(paid.id), { status: 'completed', payment_status: 'paid' });
  assert.equal(s.sales(paid.conversationId).length, 1);
  assert.equal(s.stage(paid.conversationId).slug, 'won');
});

test('Confirmação manual não sobrescreve o atendimento que a rotina de 14 dias já concluiu', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const s = await setup();
  const old = await s.appointment('corte', '2026-11-10 09:00');
  s.betweenReadAndWrite(() => concludeForgottenAttendance(s.env.DB, now));
  const late = await s.call('POST', { id: old.id, outcome: 'paid', value: 80 });
  assert.equal(late.status, 409);
  assert.deepEqual(s.status(old.id), { status: 'completed', payment_status: null });
  assert.deepEqual(s.sales(old.conversationId), []);
});

test('Para confirmar e A receber trazem o total, os mais antigos primeiro, e uma lista não esconde a outra', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const s = await setup();
  const pad = (value: number) => String(value).padStart(2, '0');
  // 101 horários passados para confirmar, entre 25 e 30/11, de meia em meia hora.
  for (let index = 0; index < 101; index++) {
    const day = 25 + Math.floor(index / 20);
    const hour = 8 + Math.floor((index % 20) / 2);
    await s.appointment('corte', `2026-11-${day} ${pad(hour)}:${pad((index % 2) * 30)}`, false);
  }
  // Três atendimentos feitos e ainda não pagos, mais novos que todos os de cima.
  for (const time of ['09:00', '10:00', '11:00']) {
    const { id } = await s.appointment('corte', `2026-12-02 ${time}`, false);
    s.db.sqlite
      .prepare(`UPDATE appointments SET status='completed',payment_status='pending' WHERE id=?`)
      .run(id);
  }

  const list = await (await s.call('GET')).json();
  assert.equal(list.to_confirm.length, 100);
  assert.equal(list.to_confirm_total, 101);
  assert.equal(list.to_confirm[0].scheduled_at, '2026-11-25 08:00');
  assert.equal(list.to_confirm.at(-1).scheduled_at, '2026-11-29 17:30');
  assert.deepEqual(
    list.to_receive.map((item: { scheduled_at: string }) => item.scheduled_at),
    ['2026-12-02 09:00', '2026-12-02 10:00', '2026-12-02 11:00'],
  );
  assert.equal(list.to_receive_total, 3);
});
