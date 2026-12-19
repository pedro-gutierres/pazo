import assert from 'node:assert/strict';
import test from 'node:test';
import { business, NOW, order, T, utc } from '../helpers/home-fixtures';
import { seedPersonWithSchedule } from '../helpers/people-fixtures';

type Shop = ReturnType<typeof business>;

const names = async (shop: Shop) =>
  ((await shop.load()).opportunity?.people ?? []).map((person) => person.name);

const visited = new Map<Shop, string[]>();

/** Visitas de um cliente, com o serviço quando ele tem prazo de retorno. */
function visits(shop: Shop, person: number, client: string, days: string[], service?: string) {
  // Cada cliente no seu horário, para não disputarem a mesma pessoa.
  const taken = visited.get(shop) ?? [];
  if (!taken.includes(client)) taken.push(client);
  visited.set(shop, taken);
  const hour = String(8 + taken.indexOf(client)).padStart(2, '0');
  for (const day of days) {
    const id = shop.appointment(
      person,
      `${day} ${hour}:00`,
      `${day} ${hour}:30`,
      'completed',
      client,
    );
    shop.run(
      'UPDATE appointments SET contact_id=?,service_id=? WHERE id=?',
      `c-${client}`,
      service ?? null,
      id,
    );
  }
}

test('Dentista: na hora de voltar, sem quem já marcou, pediu para não ser chamado ou vai ser avisado', async (t) => {
  const shop = business(t, 'agenda_services', 'dentist');
  const ana = seedPersonWithSchedule(shop.db.sqlite, T, { name: 'Ana' });
  shop.run(
    `INSERT INTO catalog_items(id,tenant_id,vertical,kind,name,price_type) VALUES('limpeza',?,'agenda','service','Limpeza','fixed')`,
    T,
  );
  shop.run(
    `INSERT INTO agenda_service_details(tenant_id,item_id,return_after_days) VALUES(?,'limpeza',180)`,
    T,
  );
  for (const name of ['Marina', 'Marcou', 'Cedo', 'Antigo', 'Avisado', 'Conversou'])
    shop.client(name);
  shop.client('Parou', { optOut: true });
  shop.run(
    'UPDATE conversations SET last_outbound_at=? WHERE id=?',
    utc('2026-12-16 10:00'),
    'Conversou',
  );
  for (const name of ['Marina', 'Marcou', 'Avisado', 'Conversou', 'Parou'])
    visits(shop, ana, name, ['2026-06-10'], 'limpeza');
  visits(shop, ana, 'Cedo', ['2026-11-10'], 'limpeza');
  visits(shop, ana, 'Antigo', ['2026-01-10'], 'limpeza');
  const next = shop.appointment(ana, '2026-12-22 10:00', '2026-12-22 11:00', 'scheduled', 'Marcou');
  shop.run("UPDATE appointments SET contact_id='c-Marcou' WHERE id=?", next);
  shop.run(
    `INSERT INTO agenda_returns(tenant_id,appointment_id,contact_id,service_id,due_on,status)
     SELECT tenant_id,id,contact_id,service_id,'2026-12-20','consented' FROM appointments WHERE contact_id='c-Avisado'`,
  );
  const { opportunity } = await shop.load();
  assert.deepEqual([opportunity?.kind, opportunity?.total], ['returns', 1]);
  const [person] = opportunity!.people;
  assert.deepEqual(
    [person!.name, person!.about, person!.since.slice(0, 10)],
    ['Marina', 'Limpeza', '2026-06-10'],
  );
  assert.match(person!.phone!, /^5511/);
});

test('Salão: sumiu é quem vinha sempre e passou bem do costume', async (t) => {
  const shop = business(t, 'agenda_services', 'salon');
  const lia = seedPersonWithSchedule(shop.db.sqlite, T, { name: 'Lia' });
  for (const name of ['Bia', 'Duas', 'Emdia', 'Perdida']) shop.client(name);
  visits(shop, lia, 'Bia', ['2026-08-01', '2026-09-01', '2026-10-01']);
  visits(shop, lia, 'Duas', ['2026-09-01', '2026-10-01']);
  visits(shop, lia, 'Emdia', ['2026-10-01', '2026-11-01', '2026-12-01']);
  visits(shop, lia, 'Perdida', ['2026-03-01', '2026-04-01', '2026-05-01']);
  assert.deepEqual(await names(shop), ['Bia']);
});

test('Restaurante: sumiu quem pedia sempre; dois pedidos no mesmo dia contam um', async (t) => {
  const shop = business(t, 'orders_menu', 'restaurant');
  for (const name of ['Rui', 'Ocasional']) shop.client(name);
  for (const day of ['2026-11-06', '2026-11-13', '2026-11-20'])
    order(shop.run, `${day} 20:00`, 5000, { client: 'Rui' });
  for (const at of ['2026-11-13 12:00', '2026-11-13 13:00', '2026-11-20 12:00'])
    order(shop.run, at, 5000, { client: 'Ocasional' });
  const { opportunity } = await shop.load();
  assert.equal(opportunity?.kind, 'lapsed_orders');
  assert.deepEqual(
    opportunity?.people.map((person) => person.name),
    ['Rui'],
  );
});

test('Loja: perguntou e não comprou, sem quem espera a gente, comprou, só deu oi ou já foi chamado', async (t) => {
  const shop = business(t, 'orders_retail', 'clothing_store');
  const last = '2026-12-16 10:00';
  shop.client('Nina', { last });
  shop.client('Hoje', { last: '2026-12-18 20:00' });
  shop.client('Velha', { last: '2026-12-01 10:00' });
  shop.client('Comprou', { last });
  shop.client('Oi', { last, messages: 1 });
  shop.client('Espera', { last, answered: '2026-12-15 10:00' });
  shop.client('Chamada', { last, answered: '2026-12-18 10:00' });
  order(shop.run, '2026-12-16 11:00', 5000, { conversation: 'Comprou' });
  const { opportunity } = await shop.load();
  assert.equal(opportunity?.kind, 'unsold');
  assert.deepEqual(
    opportunity?.people.map((person) => person.name),
    ['Nina'],
  );
});

test('Imobiliária: esfriou quem parou de responder e não tem visita marcada', async (t) => {
  const shop = business(t, 'consultive_leads', 'real_estate');
  const breno = seedPersonWithSchedule(shop.db.sqlite, T, { name: 'Breno' });
  shop.client('Caio', { last: '2026-12-12 10:00' });
  shop.client('Recente', { last: '2026-12-17 10:00' });
  shop.client('Visita', { last: '2026-12-12 10:00' });
  const visit = shop.appointment(breno, '2026-12-22 10:00', '2026-12-22 11:00');
  shop.run("UPDATE appointments SET contact_id='c-Visita' WHERE id=?", visit);
  const { opportunity } = await shop.load();
  assert.equal(opportunity?.kind, 'cooling');
  assert.deepEqual(
    opportunity?.people.map((person) => person.name),
    ['Caio'],
  );
});

test('Conserto: orçamento sem resposta vem no bloco, e não em Precisa de você', async (t) => {
  const shop = business(t, 'quotes_services', 'phone_repair');
  shop.client('Ana');
  const quote = (number: number, sent: string) =>
    shop.run(
      `INSERT INTO quotes(id,tenant_id,quote_number,contact_id,conversation_id,channel,customer_name,service_name,status,sent_at)
       VALUES(?,?,?,'c-Ana','Ana','whatsapp','Ana','Troca de tela','sent',?)`,
      `q${number}`,
      T,
      number,
      utc(sent),
    );
  quote(1, '2026-12-15 10:00');
  quote(2, '2026-12-18 20:00');
  const { opportunity, needs } = await shop.load();
  assert.deepEqual([opportunity?.kind, opportunity?.total], ['stalled_quotes', 1]);
  assert.equal(opportunity?.people[0]?.about, 'Troca de tela');
  assert.ok(!needs.some((need) => need.tab === 'orcamentos'));
});

test('Quem só acompanha não vê o bloco, e sem ninguém para chamar ele não existe', async (t) => {
  const shop = business(t, 'orders_retail', 'clothing_store');
  assert.equal((await shop.load()).opportunity, null);
  shop.client('Nina', { last: '2026-12-16 10:00' });
  assert.equal((await shop.load(NOW, false)).opportunity, null);
});
