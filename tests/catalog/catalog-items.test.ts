import { confirmSelection } from '../helpers/confirm-selection';
import { testDefaultPreset } from '../helpers/workspace-create';
import type { VerticalId } from '../../src/shared/vertical-contract';
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertNotFoundWithoutChanges } from '../helpers/tenant-access';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { claudeText, claudeToolUse, lastToolResult } from '../helpers/rule-fixtures';
import { account, api, immediate, operate, ready, setup } from '../helpers/account-fixtures';
import { inbound, mockNetwork } from '../helpers/reply-fixtures';

test('Catálogo vincula serviços e produtos aas regras e preserva dados operacionais', async () => {
  const { db, env } = setup();
  const owner = await account(env);
  const other = await account(env);
  await ready(db, owner.id);
  const first = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(owner.id)
    .first<number>('id');
  const newPro = await api(env, '/api/professionals', owner.cookie, {
    name: 'Outra profissional',
    workingDays: [0, 1, 2, 3, 4, 5, 6],
  });
  const second = ((await newPro.json()) as any).id;
  const read = async () => {
    const response = await api(env, '/api/catalog', owner.cookie);
    assert.equal(response.status, 200);
    return response.json() as Promise<any>;
  };
  let directory = await read();
  assert.ok(directory.items[0].id);
  const write = async (data: object, id?: string, status = id ? 200 : 201) => {
    directory = await read();
    const response = await api(
      env,
      '/api/catalog' + (id ? '/' + id : ''),
      owner.cookie,
      { revision: directory.revision, ...data },
      id ? 'PATCH' : 'POST',
    );
    const result = (await response.json()) as any;
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };

  const service = {
    kind: 'service',
    page: 'services',
    modality: 'presencial',
    name: 'Limpeza',
    pricing: 'paid',
    duration: '30',
    price: '120,50',
    currency: 'USD',
    professional_ids: [first],
  };
  const advance = {
    deposit_percent: 30,
    payment_methods: ['Pix', 'Boleto'],
    payment_instructions: 'Sinal de 30% antes do atendimento.',
  };
  const item = (await write({ ...service, ...advance, category: 'Categoria legada' })).item;
  assert.equal(item.price, '120.50');
  assert.equal(item.currency, 'USD');
  assert.equal(item.modality, 'presencial');
  assert.deepEqual(item.payment_methods, advance.payment_methods);
  assert.equal(item.payment_instructions, advance.payment_instructions);
  await write({ ...service, modality: undefined }, undefined, 400);
  await write({ ...service, modality: 'invalida' }, undefined, 400);
  await write({ ...service, ...advance, payment_methods: ['inválido'] }, undefined, 400);
  await write({ ...service, ...advance, payment_instructions: 'a'.repeat(1001) }, undefined, 400);
  await write({ ...service, duration: undefined }, undefined, 400);
  await write({ ...service, duration: '1h' }, undefined, 400);
  await write({ ...service, duration: '721' }, undefined, 400);
  await write({ ...service, price: 'R$ 120' }, undefined, 400);
  await write({ ...service, price: '' }, undefined, 400);
  await write({ ...service, currency: 'CAD' }, undefined, 400);
  const secondService = (
    await write({ ...service, name: 'Revisão', duration: '45', price: '180', currency: 'BRL' })
  ).item;
  const firstFree = (await write({ ...service, ...advance, name: 'Retorno', pricing: 'free' }))
    .item;
  assert.equal(firstFree.deposit_percent, undefined);
  assert.equal(firstFree.payment_methods, undefined);
  assert.equal(firstFree.payment_instructions, undefined);
  const secondFree = (await write({ ...service, name: 'Consulta de cortesia', pricing: 'free' }))
    .item;
  const physical = {
    kind: 'physical',
    page: 'products',
    pricing: 'paid',
    name: 'Kit',
    note: 'Kit de cuidados',
    fulfillment: 'Retirada na loja',
    checkout_url: 'https://example.test/kit',
    price: '20,50',
    currency: 'USD',
  };
  const product = (await write(physical)).item;
  assert.equal(product.price, '20.50');
  assert.equal(product.currency, 'USD');
  assert.equal(product.payment_instructions, undefined);
  const gift = (
    await write({
      kind: 'digital',
      page: 'products',
      pricing: 'free',
      name: 'E-book de brinde',
      note: 'Guia rápido de cuidados',
      price: '99',
      no_checkout_url: true,
      payment_instructions: 'Enviamos o PDF por e-mail',
      fulfillment: 'Na hora, por e-mail',
    })
  ).item;
  assert.equal(gift.pricing, 'free');
  assert.equal(gift.price, undefined);
  assert.equal(gift.eligible, true);
  assert.deepEqual(gift.pending, []);
  const giftLink = (
    await write({
      kind: 'digital',
      page: 'products',
      pricing: 'free',
      name: 'Checklist grátis',
      note: 'Checklist',
      fulfillment: 'Download',
      confirm_incomplete: true,
    })
  ).item;
  assert.deepEqual(giftLink.pending, ['Link de entrega']);
  await write({ ...physical, name: 'Preço com letras', price: '20USD' }, undefined, 400);
  await write({ ...physical, name: 'Moeda inválida', currency: 'CAD' }, undefined, 400);
  const draft = {
    kind: 'digital',
    page: 'products',
    name: 'Guia',
    checkout_url: 'https://example.test/guia',
  };
  assert.match((await write(draft, undefined, 409)).error, /Confirme o salvamento/);
  assert.ok(!(await read()).items.some((row: any) => row.name === draft.name));
  const incomplete = (await write({ ...draft, confirm_incomplete: true })).item;
  assert.equal(incomplete.eligible, false);
  assert.deepEqual(incomplete.pending, [
    'Descrição',
    'Condição de pagamento',
    'Preço',
    'Como o cliente recebe o acesso',
  ]);
  await write(
    { kind: 'digital', page: 'products', name: 'Guia', checkout_url: 'javascript:void(0)' },
    incomplete.id,
    400,
  );

  const selectionPath = '/api/attendance/selection';
  const chooseOffers = async (
    vertical: 'agenda' | 'store',
    offers: object,
    cookie = owner.cookie,
  ) => {
    const current = ((await (await api(env, selectionPath, cookie)).json()) as any).selection;
    return confirmSelection((impactId) =>
      api(
        env,
        selectionPath,
        cookie,
        {
          vertical,
          updated_at: current?.updated_at ?? null,
          allow_catalog_actions: false,
          ...offers,
          impactId,
        },
        'PUT',
      ),
    );
  };
  const setVertical = (vertical: string) =>
    db.sqlite
      .prepare('UPDATE tenants SET preset_id=? WHERE id=?')
      .run(
        vertical === 'agenda'
          ? 'agenda_services_products'
          : testDefaultPreset(vertical as VerticalId),
        owner.id,
      );
  setVertical('store');
  assert.equal((await chooseOffers('store', { products: [{ id: incomplete.id }] })).status, 400);
  setVertical('agenda');
  const digital = (
    await write(
      {
        ...draft,
        pricing: 'paid',
        note: 'Guia em PDF',
        price: '15',
        fulfillment: 'Link enviado por e-mail',
      },
      incomplete.id,
    )
  ).item;
  assert.equal(digital.currency, 'BRL');
  const paidSteps = { service_ids: [item.id, secondService.id] };
  await assertNotFoundWithoutChanges(
    db,
    () => chooseOffers('agenda', paidSteps, other.cookie),
    'PUT /api/attendance/selection',
  );
  assert.equal((await chooseOffers('agenda', { service_ids: [] })).status, 400);
  const mixed = await chooseOffers('agenda', { service_ids: [item.id, firstFree.id] });
  assert.equal(mixed.status, 200);
  assert.deepEqual(((await mixed.json()) as any).selection.service_ids, [item.id, firstFree.id]);
  assert.equal(
    (await chooseOffers('agenda', { service_ids: [firstFree.id, secondFree.id] })).status,
    200,
  );
  assert.equal((await chooseOffers('agenda', paidSteps)).status, 200);
  const products = [{ id: digital.id, guidance: 'Quando pedir o guia' }, { id: product.id }];
  const faq_items = [
    {
      question: 'Como recebo o guia?',
      answer: 'O acesso chega por e-mail.',
      target_id: digital.id,
    },
  ];
  const objections = [
    {
      trigger: 'Não sei se vou usar tudo.',
      response: 'O kit pode ser usado por etapas.',
      target_id: product.id,
    },
  ];
  setVertical('store');
  const sell = await chooseOffers('store', { products });
  assert.equal(sell.status, 200);
  assert.deepEqual(((await sell.json()) as any).selection.products, products);
  const commonPath = '/api/attendance/settings';
  const { settings: prior } = (await (await api(env, commonPath, owner.cookie)).json()) as any;
  const common = await api(
    env,
    commonPath,
    owner.cookie,
    {
      updated_at: prior.updated_at,
      behavior: { ...immediate, price_strategy: 'valor_produto' },
      faq_items,
      objections,
    },
    'PUT',
  );
  assert.equal(common.status, 200);
  const { settings } = (await common.json()) as any;
  assert.deepEqual(settings.faq_items, faq_items);
  assert.deepEqual(settings.objections, objections);
  setVertical('agenda');
  const guidePayment = {
    ...draft,
    pricing: 'paid',
    note: 'Guia em PDF',
    price: '15',
    fulfillment: 'Enviado por e-mail',
    no_checkout_url: true,
  };
  assert.match((await write(guidePayment, digital.id, 409)).error, /Confirme o salvamento/);
  const manualPayment = (
    await write(
      { ...guidePayment, payment_instructions: 'Pague por Pix após a confirmação.' },
      digital.id,
    )
  ).item;
  assert.equal(manualPayment.eligible, true);
  assert.equal(manualPayment.no_checkout_url, true);
  assert.equal(manualPayment.checkout_url, undefined);
  assert.equal(
    (await read()).items.find((row: any) => row.id === digital.id).payment_instructions,
    'Pague por Pix após a confirmação.',
  );

  assert.deepEqual((await read()).items.find((row: any) => row.id === item.id).professional_ids, [
    first,
  ]);
  assert.equal(
    (
      await api(
        env,
        '/api/professionals',
        owner.cookie,
        { id: second, catalogScope: { mode: 'only', ids: [item.id] } },
        'PATCH',
      )
    ).status,
    200,
  );
  assert.deepEqual(
    (await read()).items.find((row: any) => row.id === item.id).professional_ids.sort(),
    [first, second].sort(),
  );
  const edited = await write({ ...service, name: 'Limpeza completa', price: '130' }, item.id);
  assert.deepEqual(edited.item.professional_ids, [first]);
  assert.equal(edited.item.category, 'Categoria legada');
  assert.equal(edited.item.deposit_percent, 30);
  assert.equal(
    (
      await api(
        env,
        '/api/professionals',
        owner.cookie,
        {
          id: second,
          catalogScope: { mode: 'only', ids: [item.id] },
          expectedCatalogScope: {
            scope: JSON.stringify({ mode: 'only', ids: [item.id] }),
          },
        },
        'PATCH',
      )
    ).status,
    409,
  );
  assert.match(
    (await write({ ...service, name: 'Limpeza completa', checked: false }, item.id, 409)).error,
    /Atendimento da Agenda/,
  );
  setVertical('store');
  assert.match(
    (await write({ ...physical, note: '', confirm_incomplete: true }, product.id, 409)).error,
    /Atendimento da Loja/,
  );
  await write({ ...physical, checkout_url: 'https://example.test/kit-atual' }, product.id);
  setVertical('agenda');
  assert.equal((await operate(env, owner.cookie)).status, 200);

  const invalidBooking = mockNetwork((body, call) => {
    if (call === 1) {
      return claudeToolUse('agendar_horario', {
        customer_name: 'Cliente',
        service_name: 'Limpeza completa',
        professional_id: second,
        scheduled_at: '2030-01-02 11:00',
      });
    }
    assert.equal(lastToolResult(body)?.ok, false);
    return claudeText('Profissional indisponível para esse serviço.');
  });
  try {
    await inbound(env, owner.id, 'catalog-invalid-professional');
    assert.equal(
      await db
        .prepare('SELECT count(*) AS n FROM appointments WHERE tenant_id=?1')
        .bind(owner.id)
        .first('n'),
      0,
    );
    const prompt = invalidBooking.calls.find((call) => call.url.includes('anthropic'))!.body
      .system[0].text;
    assert.match(prompt, /Limpeza completa[^\n]*?US\$ 130,00[^\n]*?Pix, Boleto[^\n]*?Sinal de 30%/);
    assert.match(prompt, /Revisão[^\n]*?R\$ 180,00/);
    assert.doesNotMatch(prompt, /MEIO LEGADO|Revisão[^\n]*?Pagamento antecipado/);
  } finally {
    invalidBooking.restore();
  }

  const validBooking = mockNetwork((body, call) => {
    if (call === 1) {
      return claudeToolUse('agendar_horario', {
        customer_name: 'Cliente',
        service_name: 'Revisão',
        professional_id: first,
        scheduled_at: '2030-01-02 11:00',
      });
    }
    assert.equal(lastToolResult(body)?.ok, true);
    return claudeText('Reservado!');
  });
  try {
    await inbound(env, owner.id, 'catalog-valid-professional');
    const appointment = await db
      .prepare('SELECT service_name,duration,professional_id FROM appointments WHERE tenant_id=?1')
      .bind(owner.id)
      .first();
    assert.deepEqual(
      { ...appointment },
      { service_name: 'Revisão', duration: '45 min', professional_id: first },
    );
  } finally {
    validBooking.restore();
  }
  setVertical('store');
  const connected = (await getTenantById(env.DB, owner.id))!.whatsapp;
  if (connected?.ai_enabled !== 1) assert.equal((await operate(env, owner.cookie)).status, 200);
  const sales = mockNetwork('Você pode pagar em https://example.test/kit');
  try {
    await inbound(env, owner.id, 'catalog-old-link');
    const body = sales.calls.find((call) => call.body?.type === 'text')!.body.text.body;
    assert.doesNotMatch(body, /https?:/);
    const simulation = await api(env, '/api/attendance/simulation', owner.cookie, {
      requestId: crypto.randomUUID(),
      ruleId: 'attendance:business',
      channel: 'instagram',
      message: 'Quero comprar o kit',
    });
    assert.equal(simulation.status, 200);
    const prompts = sales.calls
      .filter((call) => call.url.includes('anthropic'))
      .map((call) => JSON.stringify(call.body.system));
    assert.equal(prompts.length, 2);
    for (const prompt of prompts) {
      assert.match(prompt, /https:\/\/example\.test\/kit-atual/);
      assert.match(prompt, /US\$ 20,50/);
      assert.match(
        prompt,
        /- Guia \(Produto digital\)[^\\]*\| Sem link de pagamento \| Como pagar: Pague por Pix após a confirmação/,
      );
      assert.match(prompt, /ordem de preferência das ofertas prioritárias da regra/);
      assert.match(prompt, /- Guia \(Produto digital\).*- Kit \(Produto físico\)/);
      assert.match(prompt, /Sobre: Guia \| Pergunta: Como recebo o guia\?/);
      assert.match(prompt, /Sobre: Kit \| Objeção: Não sei se vou usar tudo\./);
      assert.match(
        prompt,
        /explique o valor do produto destacando benefícios ou características descritas no catálogo/,
      );
      assert.doesNotMatch(prompt, /https:\/\/example\.test\/guia/);
    }
  } finally {
    sales.restore();
  }
  const remove = async (id: string, revision: string) =>
    api(env, '/api/catalog/' + id, owner.cookie, { revision }, 'DELETE');
  const beforeRemoval = await read();
  const linkedRemoval = await remove(product.id, beforeRemoval.revision);
  assert.equal(linkedRemoval.status, 409);
  assert.match(((await linkedRemoval.json()) as any).error, /Atendimento da Loja/);
  setVertical('agenda');
  const linkedServiceRemoval = await remove(item.id, (await read()).revision);
  assert.equal(linkedServiceRemoval.status, 409);
  assert.match(
    ((await linkedServiceRemoval.json()) as any).error,
    /Retire o serviço.*Atendimento da Agenda/,
  );
  const spare = (await write({ ...physical, name: 'Produto avulso' })).item;
  assert.equal((await remove(spare.id, beforeRemoval.revision)).status, 409);
  const latest = await read();
  const removed = await remove(spare.id, latest.revision);
  assert.equal(removed.status, 200);
  assert.ok(!(await read()).items.some((row: any) => row.id === spare.id));

  const spareService = (await write({ ...service, name: 'Serviço avulso' })).item;
  await db
    .prepare('UPDATE agenda_schedules SET catalog_scope_json=?1 WHERE person_id=?2')
    .bind(JSON.stringify({ mode: 'only', ids: [spareService.id, item.id] }), first)
    .run();
  await db
    .prepare('UPDATE agenda_schedules SET catalog_scope_json=?1 WHERE person_id=?2')
    .bind(JSON.stringify({ mode: 'only', ids: [spareService.id] }), second)
    .run();
  const removedService = await remove(spareService.id, (await read()).revision);
  assert.equal(removedService.status, 200);
  const afterServiceRemoval = await read();
  assert.equal(((await removedService.json()) as any).revision, afterServiceRemoval.revision);
  assert.ok(!afterServiceRemoval.items.some((row: any) => row.id === spareService.id));
  const scope = async (id: number) =>
    db
      .prepare('SELECT catalog_scope_json FROM agenda_schedules WHERE person_id=?1')
      .bind(id)
      .first();
  assert.equal(
    (await scope(first))?.catalog_scope_json,
    JSON.stringify({ mode: 'only', ids: [item.id] }),
  );
  assert.deepEqual(
    { ...(await scope(second)) },
    { catalog_scope_json: JSON.stringify({ mode: 'only', ids: [] }) },
  );
  assert.ok((await getTenantById(db, owner.id))?.agenda_ready_at);
});

test('Catálogo aceita serviço com preço a combinar e produto incompleto', async () => {
  const { env } = setup();
  const owner = await account(env);
  const create = async (kind: string, name: string, checked: boolean) => {
    const directory = (await (await api(env, '/api/catalog', owner.cookie)).json()) as {
      revision: string;
    };
    return api(env, '/api/catalog', owner.cookie, {
      revision: directory.revision,
      name,
      kind,
      page: kind === 'service' ? 'services' : 'products',
      checked,
      ...(kind === 'physical'
        ? { confirm_incomplete: true }
        : { duration: '30', modality: 'presencial' }),
    });
  };
  for (const [kind, name] of [
    ['service', 'Novo serviço'],
    ['physical', 'Novo produto'],
  ]) {
    for (const checked of [true, false]) {
      const response = await create(kind, name + (checked ? '' : ' arquivado'), checked);
      assert.equal(response.status, 201);
      const { item } = (await response.json()) as any;
      assert.equal(item.checked, checked);
      // Sem preço, o serviço fica a combinar; o produto ainda precisa do resto.
      assert.equal(item.eligible, kind === 'service' && checked);
      assert.equal(item.pending.length > 0, kind === 'physical');
    }
  }
});
