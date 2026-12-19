import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { WorkspaceHome } from '../../src/app/workspace/workspace-home-contract';
import { READY_NICHE_IDS, type ReadyNicheId, resolveNichePack } from '../../src/shared/niche-packs';
import { setupSteps } from '../../src/shared/setup-steps';
import { PRESET_IDS } from '../../src/shared/business-presets';
import { connectInstagramFixture } from '../helpers/fixtures';
import { ownerCall, type SignedCall } from '../helpers/session-fixtures';
import { tenantAccessFixture } from '../helpers/tenant-access';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

/** Negócio novo, criado pelo caminho real, com a sessão do dono. */
async function newBusiness(t: TestContext, niche: ReadyNicheId) {
  const { db, env, owner } = await tenantAccessFixture(t);
  db.sqlite.prepare('UPDATE tenants SET active=0 WHERE id=?').run(owner.id);
  const created = await owner.call('POST', '/api/workspaces', {
    niche,
    name: 'Negócio Novo',
    requestId: crypto.randomUUID(),
  });
  assert.equal(created.status, 201, await created.clone().text());
  const { workspace } = (await created.json()) as { workspace: { id: string } };
  const call = await ownerCall(env, db, workspace.id);
  const connect = (channel: 'whatsapp' | 'instagram') =>
    channel === 'whatsapp'
      ? connectWhatsAppFixture(db.sqlite, workspace.id, {
          phone: '5511999990000',
          displayPhone: '(11) 99999-0000',
          token: 'enc',
          health: 'connected',
          diagnosedAt: new Date().toISOString(),
          bindProfile: null,
        })
      : connectInstagramFixture(db.sqlite, workspace.id, {
          externalId: '1784',
          username: 'negocionovo',
          token: 'enc',
        });
  return { id: workspace.id, db, call, connect };
}

async function read(response: Response): Promise<WorkspaceHome> {
  assert.equal(response.status, 200, await response.clone().text());
  return (await response.json()) as WorkspaceHome;
}
const home = async (call: SignedCall) => read(await call('GET', '/api/workspace/home'));
const save = async (call: SignedCall, body: object) =>
  read(await call('PUT', '/api/workspace/setup', body));
const start = async (call: SignedCall) => read(await call('POST', '/api/workspace/setup/start'));
const pending = (data: WorkspaceHome) =>
  data.setup!.steps.filter((step) => !step.done).map((step) => step.id);

const HOURS = { days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' };
const SCHEDULE = { kind: 'schedule', others: [], hours: HOURS };
const DELIVERY = {
  kind: 'delivery',
  mode: 'both',
  zones: [
    { name: 'Centro', fee: '5' },
    { name: 'Jardins', fee: '' },
  ],
  minutes: 45,
  pix: true,
  pix_key: 'pix@negocio.com',
  on_delivery: false,
};
const offers = (...names: string[]) => ({
  kind: 'offers',
  offers: names.map((name) => ({ name, price: '50' })),
});

/** O que o dono responde em cada nicho, depois da conexão. */
const ANSWERS: Record<ReadyNicheId, object[]> = {
  dentist: [
    { kind: 'offers', offers: [{ name: 'Limpeza', key: 'dentist:limpeza', price: '' }] },
    SCHEDULE,
    {
      kind: 'questions',
      answers: { insurance: false, first_visit: 'evaluation_free', urgency: true },
    },
  ],
  salon: [
    offers('Corte feminino'),
    SCHEDULE,
    { kind: 'questions', answers: { walk_in: true, sells_products: false } },
  ],
  aesthetics: [
    offers('Limpeza de pele'),
    SCHEDULE,
    {
      kind: 'questions',
      answers: { evaluation_first: true, packages: false, injectables: false },
    },
  ],
  restaurant: [
    offers('Marmita'),
    DELIVERY,
    { kind: 'questions', answers: { custom_preparation: true }, hours: HOURS },
  ],
  clothing_store: [
    offers('Vestido'),
    DELIVERY,
    {
      kind: 'questions',
      answers: { fit: 'regular', try_on: true, exchange_policy: 'Até 7 dias, com etiqueta' },
    },
  ],
  online_sales: [
    {
      kind: 'offers',
      offers: [
        {
          name: 'Curso online',
          price: '97',
          note: 'Curso com 20 aulas',
          link: 'https://pay.example.test/curso',
          digital: true,
        },
      ],
      fulfillment: 'O acesso chega por e-mail',
    },
    { kind: 'questions', answers: { refund_policy: '7 dias' } },
    { kind: 'questions', answers: { after_sale_support: 'Por aqui mesmo' } },
  ],
  phone_repair: [
    { kind: 'offers', offers: [{ name: 'Troca de tela', price: '' }] },
    {
      kind: 'questions',
      answers: { brands: 'Apple e Samsung', parts: 'original', warranty: '90 dias' },
    },
    {
      kind: 'questions',
      answers: { same_day: true, pickup: false },
      deposit: { percent: 30, pix_key: 'pix@negocio.com' },
    },
  ],
  real_estate: [
    { kind: 'questions', answers: { sells: true, rents: false, regions: 'Moema' } },
    { kind: 'lead_questions', questions: ['Em qual região você procura?'] },
    { kind: 'questions', answers: { financing_help: true, creci: 'CRECI-SP 1' } },
  ],
};

test('Cada nicho tem quatro passos, o primeiro é conectar, e as perguntas existem no pacote', () => {
  for (const niche of READY_NICHE_IDS) {
    for (const preset of PRESET_IDS) {
      const pack = resolveNichePack(preset, niche);
      if (pack.id !== niche) continue;
      const steps = setupSteps(preset, niche);
      assert.equal(steps.length, 4, niche);
      assert.equal(steps[0]!.kind, 'channels', niche);
      const known = new Set(pack.questions.map((question) => question.id));
      for (const step of steps)
        for (const question of step.questions ?? [])
          assert.ok(known.has(question), `${niche}: ${question}`);
    }
  }
  for (const preset of PRESET_IDS) assert.ok(setupSteps(preset).length >= 2, preset);
});

for (const niche of READY_NICHE_IDS) {
  test(`${niche}: do primeiro passo à IA ligada, sem sair do Início`, async (t) => {
    const { call, connect } = await newBusiness(t, niche);
    let data = await home(call);
    assert.equal(data.moment, 'setup');
    assert.equal(pending(data).length, 4);

    data = await save(call, { kind: 'channels', choice: 'whatsapp' });
    assert.equal(data.setup!.channels.choice, 'whatsapp');
    assert.equal(pending(data).length, 4, 'escolher ainda não é conectar');
    connect('whatsapp');

    for (const [index, body] of ANSWERS[niche].entries()) {
      data = await save(call, body);
      assert.equal(pending(data).length, ANSWERS[niche].length - 1 - index, JSON.stringify(body));
    }
    assert.equal(data.moment, 'setup', 'a IA só liga quando o dono manda');
    data = await start(call);
    assert.equal(data.moment, 'live');
    assert.equal(data.setup, null);
  });
}

test('Dentista: cada resposta vai para o lugar dela, e responder de novo não repete nada', async (t) => {
  const { id, db, call } = await newBusiness(t, 'dentist');
  const body = {
    kind: 'offers',
    offers: [
      { name: 'Limpeza', key: 'dentist:limpeza', price: '' },
      { name: 'Clareamento', key: 'dentist:clareamento', price: '800', from: true },
      { name: 'Faceta', price: '1200,50' },
    ],
  };
  await save(call, body);
  let data = await save(call, { kind: 'schedule', others: ['Dra. Ana'], hours: HOURS });
  assert.equal(data.setup!.people!.others.join(), 'Dra. Ana');
  assert.deepEqual(data.setup!.hours, HOURS);
  const people = db.sqlite
    .prepare(
      `SELECT p.name,s.working_days,s.start_hour,s.end_hour FROM business_people p
       JOIN agenda_schedules s ON s.person_id=p.id WHERE p.tenant_id=? AND p.active=1 ORDER BY p.id`,
    )
    .all(id) as { name: string; working_days: string; start_hour: string }[];
  assert.equal(people.length, 2);
  assert.equal(people[1]!.name, 'Dra. Ana');
  assert.deepEqual(JSON.parse(people[0]!.working_days), HOURS.days);

  const rows = data.setup!.offers;
  assert.deepEqual(
    rows.map(({ name, price, from }) => ({ name, price, from })),
    [
      { name: 'Limpeza', price: '', from: undefined },
      { name: 'Clareamento', price: '800,00', from: true },
      { name: 'Faceta', price: '1200,50', from: undefined },
    ],
  );
  assert.equal(rows[0]!.key, 'dentist:limpeza');

  // Tira um, muda o preço de outro e repete a equipe sem a segunda pessoa.
  data = await save(call, {
    kind: 'offers',
    offers: rows.slice(0, 2).map((row) => ({ ...row, price: row.price ? '900' : '' })),
  });
  assert.deepEqual(
    data.setup!.offers.map((row) => [row.id, row.price]),
    [
      [rows[0]!.id, ''],
      [rows[1]!.id, '900,00'],
    ],
  );
  data = await save(call, SCHEDULE);
  assert.deepEqual(data.setup!.people!.others, []);
  const selection = (await (await call('GET', '/api/attendance/selection')).json()) as {
    selection: { service_ids: string[]; allow_catalog_actions: boolean };
  };
  assert.deepEqual(selection.selection.service_ids, [rows[0]!.id, rows[1]!.id]);
  assert.equal(selection.selection.allow_catalog_actions, true);
});

test('Restaurante: bairros, Pix e horário valem em Pedidos e nas Configurações', async (t) => {
  const { call } = await newBusiness(t, 'restaurant');
  let data = await save(call, DELIVERY);
  assert.deepEqual(
    data.setup!.delivery!.zones.map(({ name, fee }) => ({ name, fee })),
    [
      { name: 'Centro', fee: '5,00' },
      { name: 'Jardins', fee: '' },
    ],
  );
  const [first] = data.setup!.delivery!.zones;
  data = await save(call, { ...DELIVERY, zones: [{ ...first, fee: '7' }] });
  assert.deepEqual(data.setup!.delivery!.zones, [{ ...first, fee: '7,00' }]);
  await save(call, {
    kind: 'questions',
    answers: { custom_preparation: false },
    hours: { days: [5, 6], start: '18:00', end: '23:00' },
  });
  const orders = (await (await call('GET', '/api/orders/attendance')).json()) as {
    attendance: Record<string, unknown>;
  };
  assert.equal(orders.attendance.pix_key, 'pix@negocio.com');
  assert.equal(orders.attendance.accepts_pay_on_delivery, false);
  assert.equal(
    orders.attendance.order_hours,
    'Sexta-feira: 18:00 às 23:00 | Sábado: 18:00 às 23:00',
  );
  const business = (await (await call('GET', '/api/business/config')).json()) as {
    config: { hours: string };
  };
  assert.equal(business.config.hours, orders.attendance.order_hours);

  // Só retirada: não sobra bairro e a forma de pagar é obrigatória.
  data = await save(call, { ...DELIVERY, mode: 'pickup', zones: [] });
  assert.deepEqual(data.setup!.delivery!.zones, []);
  const nothing = await call('PUT', '/api/workspace/setup', {
    ...DELIVERY,
    pix: false,
    on_delivery: false,
  });
  assert.equal(nothing.status, 400);
  const noZone = await call('PUT', '/api/workspace/setup', { ...DELIVERY, zones: [] });
  assert.equal(noZone.status, 400);
  const noKey = await call('PUT', '/api/workspace/setup', { ...DELIVERY, pix_key: '' });
  assert.equal(noKey.status, 400);
});

test('Imobiliária: mudar as perguntas da IA atualiza as mesmas perguntas, sem criar outras', async (t) => {
  const { id, db, call } = await newBusiness(t, 'real_estate');
  await save(call, { kind: 'lead_questions', questions: ['Quantos quartos você precisa?'] });
  const data = await save(call, {
    kind: 'lead_questions',
    questions: ['Quantos quartos você precisa?', 'Em qual região você procura?'],
  });
  assert.deepEqual(data.setup!.lead_questions, [
    'Quantos quartos você precisa?',
    'Em qual região você procura?',
  ]);
  const { total } = db.sqlite
    .prepare('SELECT count(*) AS total FROM rules WHERE tenant_id=?')
    .get(id) as { total: number };
  assert.equal(total, 1);
});

test('Os dois canais: só termina com os dois conectados, e a IA liga nos dois', async (t) => {
  const { call, connect } = await newBusiness(t, 'salon');
  await save(call, { kind: 'channels', choice: 'both' });
  for (const body of ANSWERS.salon) await save(call, body);
  connect('instagram');
  let data = await home(call);
  assert.deepEqual(pending(data), ['channels']);
  assert.equal(data.setup!.channels.instagram, '@negocionovo');
  const early = await call('POST', '/api/workspace/setup/start');
  assert.equal(early.status, 409);
  assert.equal((await home(call)).moment, 'setup', 'nada liga pela metade');
  connect('whatsapp');
  data = await start(call);
  assert.equal(data.moment, 'live');
  const { access } = (await (await call('GET', '/api/onboarding')).json()) as {
    access: { channels: Record<string, { can_operate: boolean }> };
  };
  assert.equal(access.channels.whatsapp!.can_operate, true);
  assert.equal(access.channels.instagram!.can_operate, true);
});

test('Sem preço só onde dá: cardápio e venda por link pedem o valor', async (t) => {
  const menu = await newBusiness(t, 'restaurant');
  const noPrice = await menu.call('PUT', '/api/workspace/setup', {
    kind: 'offers',
    offers: [{ name: 'Marmita', price: '' }],
  });
  assert.equal(noPrice.status, 400);
  assert.match(((await noPrice.json()) as { error: string }).error, /preço de Marmita/);
  // Passo de outro tipo de negócio não grava nada.
  const foreign = await menu.call('PUT', '/api/workspace/setup', SCHEDULE);
  assert.equal(foreign.status, 400);
});
