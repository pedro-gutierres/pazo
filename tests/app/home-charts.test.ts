import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { HomeChart, HomeDay } from '../../src/app/workspace/workspace-home-contract';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { loadWorkspaceHome } from '../../src/app/workspace/workspace-home';
import type { HomeChartId, PresetId } from '../../src/shared/business-presets';
import type { Env } from '../../src/shared/types';
import { seedBusiness, testDb } from '../helpers/fixtures';
import { seedPersonWithSchedule } from '../helpers/people-fixtures';
import { aiAnswered } from '../helpers/usage-fixtures';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

const T = 'negocio';
/** Sexta, 18/12/2026, 22h em Brasília: em UTC já é sábado. */
const NOW = Date.parse('2026-12-19T01:00:00Z');
/** Um horário de Brasília como o banco guarda (UTC). */
const utc = (local: string) =>
  new Date(Date.parse(local.replace(' ', 'T') + ':00-03:00'))
    .toISOString()
    .slice(0, 19)
    .replace('T', ' ');

function business(t: TestContext, preset: PresetId, niche: string) {
  const db = testDb(t);
  const env = { DB: db as unknown as D1Database, AUTH_SECRET: 'a'.repeat(32) } as Env;
  const ownerId = seedBusiness(db.sqlite, { id: T, preset, niche });
  const account = connectWhatsAppFixture(db.sqlite, T, { phone: '5511900000000', token: 'enc' });
  aiAnswered(db, T, 'antiga', '2026-01-01T12:00:00.000Z');
  const run = (sql: string, ...values: (string | number | null)[]) =>
    Number(db.sqlite.prepare(sql).run(...values).lastInsertRowid);
  return {
    db,
    run,
    conversation: (id: string, entered: string) =>
      run(
        `INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,crm_entered_at)
         VALUES(?,?,'whatsapp',?,?,?)`,
        id,
        T,
        account,
        `55${id}`,
        utc(entered),
      ),
    appointment: (
      person: number,
      from: string,
      to: string,
      status = 'confirmed',
      contact = 'Marina',
    ) =>
      run(
        `INSERT INTO appointments(tenant_id,professional_id,contact_name,service_name,scheduled_at,ends_at,status)
         VALUES(?,?,?,'Limpeza',?,?,?)`,
        T,
        person,
        contact,
        from,
        to,
        status,
      ),
    load: async (at = NOW) => {
      const loaded = await loadWorkspaceHome(
        env,
        (await getTenantById(env.DB, T))!,
        ownerId,
        true,
        at,
      );
      // Como o painel recebe: passado para JSON.
      const home = JSON.parse(JSON.stringify(loaded)) as typeof loaded;
      return {
        day: <K extends HomeDay['kind']>(kind: K) => {
          assert.equal(home.day?.kind, kind);
          return home.day as Extract<HomeDay, { kind: K }>;
        },
        chart: (id: HomeChartId): HomeChart | undefined =>
          home.charts.find((chart) => chart.id === id),
      };
    },
  };
}

let orderNumber = 0;
function order(
  run: ReturnType<typeof business>['run'],
  at: string,
  cents: number,
  options: { status?: string; items?: [string, number][]; conversation?: string } = {},
) {
  const number = ++orderNumber;
  run(
    `INSERT INTO orders(id,tenant_id,order_number,status,total_cents,conversation_id,created_at)
     VALUES(?,?,?,?,?,?,?)`,
    `o${number}`,
    T,
    number,
    options.status ?? 'done',
    cents,
    options.conversation ?? null,
    utc(at),
  );
  for (const [name, quantity] of options.items ?? [])
    run(
      'INSERT INTO order_items(id,tenant_id,order_id,name,quantity,unit_price_cents,total_cents) VALUES(?,?,?,?,?,100,100)',
      `i${number}${name}`,
      T,
      `o${number}`,
      name,
      quantity,
    );
}

test('Agenda: hoje é quem vem hoje, não quem foi marcado hoje, e o cancelado sai', async (t) => {
  const shop = business(t, 'agenda_services', 'dentist');
  const ana = seedPersonWithSchedule(shop.db.sqlite, T, {
    name: 'Ana',
    startHour: '08:00',
    endHour: '18:00',
  });
  shop.appointment(ana, '2026-12-18 09:00', '2026-12-18 10:00');
  shop.appointment(ana, '2026-12-18 15:00', '2026-12-18 16:00', 'scheduled');
  shop.appointment(ana, '2026-12-18 16:00', '2026-12-18 17:00', 'canceled');
  shop.appointment(ana, '2026-12-21 10:00', '2026-12-21 11:00', 'scheduled', 'Pedro');
  const { day, chart } = await shop.load(Date.parse('2026-12-18T16:00:00Z'));
  const today = day('agenda');
  assert.deepEqual(
    today.appointments.map((item) => [item.start, item.end, item.state]),
    [
      ['09:00', '10:00', 'confirmed'],
      ['15:00', '16:00', 'open'],
    ],
  );
  assert.deepEqual([today.now, today.from, today.to], ['13:00', 8, 18]);
  assert.deepEqual(today.people, [{ id: ana, name: 'Ana' }]);
  assert.equal(today.next?.start, '15:00');
  // Ninguém trabalha no sábado e no domingo: não são dias livres.
  assert.deepEqual(
    chart('upcoming')?.points?.map((point) => [point.label, point.value]),
    [
      ['2026-12-21', 1],
      ['2026-12-22', 0],
      ['2026-12-23', 0],
      ['2026-12-24', 0],
      ['2026-12-25', 0],
    ],
  );
});

test('Agenda: horário fora da escala e que passa da meia-noite aparece inteiro', async (t) => {
  const shop = business(t, 'agenda_services', 'salon');
  const hours = { startHour: '09:00', endHour: '18:00' };
  seedPersonWithSchedule(shop.db.sqlite, T, { name: 'Lia', ...hours });
  const bruna = seedPersonWithSchedule(shop.db.sqlite, T, {
    name: 'Bruna',
    workingDays: '[1]',
    ...hours,
  });
  shop.appointment(bruna, '2026-12-18 07:30', '2026-12-18 08:00');
  shop.appointment(bruna, '2026-12-18 23:00', '2026-12-19 00:30');
  const today = (await shop.load()).day('agenda');
  assert.deepEqual([today.from, today.to], [7, 24]);
  assert.equal(today.appointments[1]!.end, '24:00');
  assert.deepEqual(
    today.people.map((person) => person.name),
    ['Lia', 'Bruna'],
  );
});

test('Salão vê faltas da semana; dentista vê os retornos marcados', async (t) => {
  const salon = business(t, 'agenda_services', 'salon');
  const lia = seedPersonWithSchedule(salon.db.sqlite, T, { name: 'Lia' });
  salon.appointment(lia, '2026-12-17 09:00', '2026-12-17 10:00', 'no_show');
  salon.appointment(lia, '2026-12-16 09:00', '2026-12-16 10:00', 'completed');
  salon.appointment(lia, '2026-12-01 09:00', '2026-12-01 10:00', 'no_show');
  const missed = (await salon.load()).chart('no_shows');
  assert.deepEqual([missed?.total, missed?.of], [1, 2]);
  assert.equal(missed?.points?.find((point) => point.label === '2026-12-17')?.value, 1);

  const clinic = business(t, 'agenda_services', 'dentist');
  assert.equal((await clinic.load()).chart('returns_booked'), undefined, 'sem dado, não aparece');
});

test('Restaurante: pedido às 21h30 conta hoje e o costume só vem com 3 semanas', async (t) => {
  const shop = business(t, 'orders_menu', 'restaurant');
  order(shop.run, '2026-12-18 12:10', 5000, {
    status: 'preparing',
    items: [
      ['Lasanha', 2],
      ['Nhoque', 1],
    ],
  });
  order(shop.run, '2026-12-18 21:30', 3000, { status: 'new', items: [['Lasanha', 1]] });
  order(shop.run, '2026-12-18 21:40', 9000, { status: 'canceled', items: [['Nhoque', 9]] });
  order(shop.run, '2026-12-18 21:45', 9000, { status: 'awaiting_payment' });
  for (const day of ['2026-12-11', '2026-12-04']) order(shop.run, `${day} 12:30`, 4000);
  let loaded = await shop.load();
  let today = loaded.day('orders_hours');
  assert.deepEqual([today.count, today.cents, today.first], [2, 8000, false]);
  assert.match(today.now, /^\d\d:\d\d$/);
  assert.deepEqual(today.stages, { new: 1, preparing: 1, out: 0, ready: 0 });
  assert.equal(today.hours.find((hour) => hour.hour === 21)?.value, 1);
  assert.equal(today.hours[0]?.usual, undefined, 'duas semanas ainda não são costume');
  assert.deepEqual(loaded.chart('top_items_today')?.rows, [
    { label: 'Lasanha', value: 3 },
    { label: 'Nhoque', value: 1 },
  ]);
  assert.equal(loaded.chart('sales_week')?.total, 8000);

  order(shop.run, '2026-11-27 12:30', 4000);
  order(shop.run, '2026-12-10 12:30', 4000);
  loaded = await shop.load();
  today = loaded.day('orders_hours');
  assert.equal(today.hours.find((hour) => hour.hour === 12)?.usual, 1);
});

test('Comparação com a semana passada pede 3 semanas de histórico', async (t) => {
  const shop = business(t, 'orders_menu', 'restaurant');
  order(shop.run, '2026-12-18 12:00', 8000);
  order(shop.run, '2026-12-10 12:00', 4000);
  assert.equal((await shop.load()).chart('sales_week')?.previous, undefined);
  order(shop.run, '2026-12-01 12:00', 4000);
  assert.equal((await shop.load()).chart('sales_week')?.previous, 4000);
});

test('Restaurante antes do primeiro pedido do dia mostra os mais pedidos da semana', async (t) => {
  const shop = business(t, 'orders_menu', 'restaurant');
  order(shop.run, '2026-12-16 12:00', 8000, { items: [['Lasanha', 2]] });
  const loaded = await shop.load();
  assert.equal(loaded.chart('top_items_today'), undefined);
  assert.equal(loaded.chart('top_items_week')?.total, 2);
  assert.equal(loaded.day('orders_hours').count, 0);
});

test('Loja de roupas: semana de vendas, pedidos para separar e contatos que compraram', async (t) => {
  const shop = business(t, 'orders_retail', 'clothing_store');
  shop.conversation('c1', '2026-12-17 10:00');
  shop.conversation('c2', '2026-12-18 21:50');
  order(shop.run, '2026-12-18 10:00', 18900, {
    status: 'new',
    items: [['Vestido', 1]],
    conversation: 'c1',
  });
  const loaded = await shop.load();
  const today = loaded.day('sales_week');
  assert.deepEqual(
    [today.source, today.count, today.cents, today.first, today.to_prepare],
    ['orders', 1, 18900, true, 1],
  );
  assert.equal(today.days.length, 7);
  assert.equal(today.days.at(-1)?.label, '2026-12-18');
  const contacts = loaded.chart('new_contacts');
  assert.deepEqual([contacts?.total, contacts?.bought], [2, 1]);
  assert.equal(contacts?.points?.at(-1)?.value, 1);
});

test('Venda por link: vendas das conversas e de contato a venda; origem só com anúncio', async (t) => {
  const shop = business(t, 'link_sales', 'online_sales');
  shop.conversation('c1', '2026-12-17 10:00');
  shop.conversation('c2', '2026-12-17 11:00');
  shop.run(
    `INSERT INTO conversation_conversions(id,tenant_id,conversation_id,actor_name,value_cents,notes,idempotency_key,created_at)
     VALUES('v1',?,'c1','Dono',29700,'','k1',?)`,
    T,
    utc('2026-12-18 21:30'),
  );
  let loaded = await shop.load();
  assert.deepEqual(loaded.day('sales_week').cents, 29700);
  assert.equal(loaded.day('sales_week').first, true);
  assert.deepEqual(loaded.chart('contact_to_sale')?.rows, [
    { label: 'contacts', value: 2 },
    { label: 'bought', value: 1 },
  ]);
  assert.equal(loaded.chart('contact_sources'), undefined);
  assert.ok(loaded.chart('new_contacts'), 'os contatos ocupam o lugar vazio');
  shop.run(
    `INSERT INTO conversation_attributions(id,tenant_id,conversation_id,source_type,source_message_id,occurred_at)
     VALUES('a1',?,'c1','meta_ctwa','m1','2026-12-17T13:00:00.000Z')`,
    T,
  );
  loaded = await shop.load();
  assert.deepEqual(loaded.chart('contact_sources')?.rows, [
    { label: 'ads', value: 1 },
    { label: 'direct', value: 1 },
  ]);
});

test('Celular: aprovados por trecho do mês e o que mais pedem', async (t) => {
  const shop = business(t, 'quotes_services', 'phone_repair');
  const quote = (number: number, service: string, status: string, approvedAt: string | null) =>
    shop.run(
      `INSERT INTO quotes(id,tenant_id,quote_number,service_name,status,approved_cents,approved_at,created_at)
       VALUES(?,?,?,?,?,?,?,?)`,
      `q${number}`,
      T,
      number,
      service,
      status,
      approvedAt ? 30000 : null,
      approvedAt && utc(approvedAt),
      utc('2026-12-02 10:00'),
    );
  quote(1, 'Tela', 'approved', '2026-12-05 10:00');
  quote(2, 'Tela', 'done', '2026-12-18 21:30');
  quote(3, 'Bateria', 'waiting', null);
  const loaded = await shop.load();
  assert.deepEqual(loaded.day('quotes'), {
    kind: 'quotes',
    waiting: 1,
    sent: 0,
    approved: 1,
    approved_cents: 30000,
  });
  assert.deepEqual(loaded.chart('quotes_approved')?.points, [
    { label: '1 a 7', value: 30000, count: 1 },
    { label: '8 a 14', value: 0, count: 0 },
    { label: '15 a 18', value: 30000, count: 1 },
  ]);
  assert.deepEqual(loaded.chart('quotes_services')?.rows, [
    { label: 'Tela', value: 2 },
    { label: 'Bateria', value: 1 },
  ]);
});

test('Imobiliária: etapas do Funil do dono, contatos e visitas de hoje', async (t) => {
  const shop = business(t, 'consultive_leads', 'real_estate');
  shop.conversation('c1', '2026-12-18 10:00');
  shop.conversation('c2', '2026-12-18 11:00');
  shop.db.sqlite
    .prepare(
      "UPDATE crm_stages SET name='Primeiro contato' WHERE tenant_id=? AND is_default_initial=1",
    )
    .run(T);
  const breno = seedPersonWithSchedule(shop.db.sqlite, T, { name: 'Breno' });
  shop.appointment(breno, '2026-12-18 15:00', '2026-12-18 16:00');
  const funnel = (await shop.load()).day('funnel');
  assert.deepEqual([funnel.new_contacts, funnel.visits], [2, 1]);
  assert.deepEqual(funnel.stages, [{ name: 'Primeiro contato', count: 2 }]);
});

test('Conversas da IA: cada conversa conta uma vez no dia, e fora do horário só com escala', async (t) => {
  const shop = business(t, 'agenda_services', 'dentist');
  for (const at of ['13:00', '15:00']) aiAnswered(shop.db, T, 'c1', `2026-12-18T${at}:00.000Z`);
  aiAnswered(shop.db, T, 'c2', '2026-12-19T00:30:00.000Z');
  let chart = (await shop.load()).chart('ai_conversations');
  assert.equal(chart?.total, 2);
  assert.equal(chart?.outside_hours, undefined);
  seedPersonWithSchedule(shop.db.sqlite, T, {
    name: 'Ana',
    startHour: '08:00',
    endHour: '18:00',
  });
  chart = (await shop.load()).chart('ai_conversations');
  assert.equal(chart?.outside_hours, 1);
});
