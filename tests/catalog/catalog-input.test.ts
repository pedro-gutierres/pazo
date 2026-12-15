import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createSessionToken } from '../../src/account';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { buildCatalogDetailStatements } from '../../src/app/attendance/catalog-details';
import { deleteCatalogItem, listCatalog, parseItem, saveCatalogItem } from '../../src/catalog';
import { BUSINESS_PRESETS } from '../../src/shared/business-presets';
import worker from '../../src/index';
import { tenantAccessFixture } from '../helpers/tenant-access';

const catalog = '/api/catalog';

async function catalogFixture(t: TestContext) {
  const { db, env, owner } = await tenantAccessFixture(t);
  const user = db.sqlite
    .prepare('SELECT id, email, name FROM users WHERE tenant_id=?')
    .get(owner.id) as { id: number; email: string; name: string };
  const token = await createSessionToken(
    { userId: user.id, tenantId: owner.id, email: user.email, name: user.name, role: 'user' },
    env.AUTH_SECRET,
  );
  const raw = (method: string, route: string, body: string) =>
    worker.fetch(
      new Request('https://pazo.test' + route, {
        method,
        body,
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: 'auth_session=' + token,
          'Content-Type': 'application/json',
          'X-Workspace-Id': owner.id,
        },
      }),
      env,
    );
  const revision = async () =>
    ((await (await owner.call('GET', catalog)).json()) as { revision: string }).revision;
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  return {
    db,
    owner,
    raw,
    revision,
    service: catalog + '/' + owner.serviceId,
    totalChanges: () => changes.get()?.total,
  };
}

test('Catálogo indica o campo com tipo inválido ou desconhecido sem alterar o banco', async (t) => {
  const { owner, service, revision, totalChanges } = await catalogFixture(t);
  const current = await revision();
  const product = { kind: 'digital', page: 'products', name: 'Guia', revision: current };
  const before = totalChanges();

  for (const [method, route, body, field] of [
    ['POST', catalog, { ...product, name: 5 }, 'name'],
    ['POST', catalog, { ...product, revision: 1 }, 'revision'],
    ['POST', catalog, { ...product, checked: 'sim' }, 'checked'],
    ['POST', catalog, { ...product, no_checkout_url: 'on' }, 'no_checkout_url'],
    ['POST', catalog, { ...product, extra: true }, 'extra'],
    [
      'PATCH',
      service,
      { kind: 'service', page: 'services', professional_ids: ['1'] },
      'professional_ids.0',
    ],
    [
      'PATCH',
      service,
      { kind: 'service', page: 'services', deposit_percent: 120 },
      'deposit_percent',
    ],
    [
      'PATCH',
      service,
      { kind: 'service', page: 'services', payment_methods: 'pix' },
      'payment_methods',
    ],
    ['DELETE', service, { revision: current, name: 'Sessão' }, 'name'],
    ['DELETE', service, { revision: [current] }, 'revision'],
  ] as const) {
    const response = await owner.call(method, route, body);
    assert.equal(response.status, 400, `${method} ${route} (${field})`);
    assert.deepEqual(await response.json(), {
      error: `Confira o campo “${field}”.`,
      code: 'INVALID_BODY',
    });
    assert.equal(totalChanges(), before, `${method} ${route} (${field})`);
  }
});

test('Catálogo recusa JSON malformado, lista no lugar de objeto e corpo acima de 32 KiB', async (t) => {
  const { owner, raw, service, totalChanges } = await catalogFixture(t);
  const before = totalChanges();

  for (const [method, route] of [
    ['POST', catalog],
    ['PATCH', service],
    ['DELETE', service],
  ] as const) {
    const malformed = await raw(method, route, '{"name":');
    assert.equal(malformed.status, 400, `${method} ${route} malformed`);
    assert.deepEqual(await malformed.json(), {
      error: 'Envie um corpo com JSON válido.',
      code: 'INVALID_JSON',
    });

    const list = await raw(method, route, '[]');
    assert.equal(list.status, 400, `${method} ${route} list`);
    assert.deepEqual(await list.json(), {
      error: 'O corpo da requisição tem formato inválido.',
      code: 'INVALID_BODY',
    });

    const tooLarge = await owner.call(method, route, { name: 'é'.repeat(16_384) });
    assert.equal(tooLarge.status, 413, `${method} ${route} too large`);
    assert.deepEqual(await tooLarge.json(), {
      error: 'Conteúdo maior que o limite permitido.',
      code: 'BODY_TOO_LARGE',
    });
    assert.equal(totalChanges(), before, `${method} ${route}`);
  }
});

test('Catálogo mantém as regras de cada tipo de item e salva corpos válidos', async (t) => {
  const { owner, service, revision, totalChanges } = await catalogFixture(t);
  const current = await revision();

  const before = totalChanges();
  for (const [method, route, body, status, error] of [
    [
      'POST',
      catalog,
      { page: 'products', name: 'Guia', revision: current },
      400,
      'Escolha o tipo do item.',
    ],
    // Cada página só aceita o que é dela: nada de serviço em Produtos nem de Cardápio na Agenda.
    [
      'POST',
      catalog,
      { page: 'services', kind: 'digital', name: 'Guia', revision: current },
      400,
      'Escolha o tipo do item.',
    ],
    [
      'POST',
      catalog,
      { page: 'menu', name: 'Pizza', price: '50', revision: current },
      400,
      'Esse tipo de item não faz parte deste negócio.',
    ],
    [
      'PATCH',
      service,
      { page: 'products', kind: 'physical', name: 'Sessão', revision: current },
      400,
      'Este item mora em outra página do catálogo.',
    ],
    [
      'POST',
      catalog,
      { kind: 'digital', page: 'products', name: 'Guia', duration: '30', revision: current },
      400,
      'Há campos que não se aplicam a esta configuração.',
    ],
    [
      'PATCH',
      service,
      { kind: 'service', page: 'services', name: 'Sessão', revision: 'versão antiga' },
      409,
      'O catálogo mudou. Atualize a página antes de salvar.',
    ],
    [
      'POST',
      catalog,
      {
        kind: 'digital',
        page: 'products',
        name: 'Guia',
        checkout_url: 'ftp://guia',
        revision: current,
      },
      400,
      'Informe um link HTTP ou HTTPS válido.',
    ],
  ] as const) {
    const response = await owner.call(method, route, body);
    assert.equal(response.status, status, `${method} ${route}`);
    assert.equal(((await response.json()) as { error: string }).error, error, `${method} ${route}`);
  }
  assert.equal(totalChanges(), before);

  const created = await owner.call('POST', catalog, {
    kind: 'digital',
    page: 'products',
    name: 'Guia',
    price: '10',
    checkout_url: 'https://loja.test/guia',
    fulfillment: 'Enviado por e-mail.',
    confirm_incomplete: true,
    revision: current,
  });
  assert.equal(created.status, 201);
  const { item, revision: next } = (await created.json()) as {
    item: { id: string; name: string; checkout_url: string };
    revision: string;
  };
  assert.deepEqual([item.name, item.checkout_url], ['Guia', 'https://loja.test/guia']);

  const removed = await owner.call('DELETE', catalog + '/' + item.id, { revision: next });
  assert.equal(removed.status, 200);
  const { items } = (await removed.json()) as { items: { id: string }[] };
  assert.equal(
    items.some((entry) => entry.id === item.id),
    false,
  );
});

test('Serviço do domínio salva e remove item do catálogo sem HTTP', async (t) => {
  const { env, owner } = await tenantAccessFixture(t);
  const tenant = await getTenantById(env.DB, owner.id);
  assert.ok(tenant);

  const initial = await listCatalog(env.DB, tenant);
  const saved = await saveCatalogItem({
    db: env.DB,
    tenant,
    input: {
      kind: 'digital',
      page: 'products',
      name: 'E-book Direto',
      note: 'Importado sem HTTP',
      pricing: 'paid',
      price: '49.90',
      currency: 'BRL',
      checkout_url: 'https://loja.test/ebook',
      fulfillment: 'Link imediato por e-mail.',
      revision: initial.revision,
    },
    buildDetailStatements: (item, rev) => buildCatalogDetailStatements(env.DB, owner.id, item, rev),
  });
  assert.equal(saved.created, true);
  assert.equal(saved.item.name, 'E-book Direto');
  assert.equal(saved.item.eligible, true);

  const reloadedTenant = await getTenantById(env.DB, owner.id);
  assert.ok(reloadedTenant);
  const deleted = await deleteCatalogItem({
    db: env.DB,
    tenant: reloadedTenant,
    itemId: saved.item.id,
    revision: saved.revision,
  });
  assert.equal(
    deleted.items.some((entry) => entry.id === saved.item.id),
    false,
  );
});

test('Cada página de oferta grava só os campos dela, e quem vende pelo link exige o link', async (t) => {
  const { db, owner, revision } = await catalogFixture(t);
  const setPreset = (preset: string) =>
    db.sqlite.prepare('UPDATE tenants SET preset_id=? WHERE id=?').run(preset, owner.id);
  const post = async (body: object) => {
    const response = await owner.call('POST', catalog, { ...body, revision: await revision() });
    return { status: response.status, body: (await response.json()) as any };
  };

  setPreset('link_sales');
  const noLink = await post({
    page: 'products',
    kind: 'digital',
    name: 'Curso',
    no_checkout_url: true,
  });
  assert.deepEqual(
    [noLink.status, noLink.body.error],
    [400, 'Informe o link de compra deste produto.'],
  );
  const course = await post({
    page: 'products',
    kind: 'digital',
    name: 'Curso',
    checkout_url: 'https://loja.test/curso',
    confirm_incomplete: true,
  });
  assert.equal(course.status, 201);
  assert.equal(course.body.item.vertical, 'store');
  const service = await post({ page: 'services', name: 'Mentoria', duration: '30' });
  assert.deepEqual(
    [service.status, service.body.error],
    [400, 'Esse tipo de item não faz parte deste negócio.'],
  );

  setPreset('orders_menu');
  for (const [body, error] of [
    [
      { page: 'menu', name: 'Pizza', checkout_url: 'https://x.test' },
      'Há campos que não se aplicam a esta configuração.',
    ],
    [
      { page: 'menu', name: 'Pizza', duration: '30' },
      'Há campos que não se aplicam a esta configuração.',
    ],
    [{ page: 'menu', kind: 'digital', name: 'Pizza' }, 'Escolha o tipo do item.'],
    [
      { page: 'menu', name: 'Pizza', price_type: 'quote' },
      'Escolha se o preço é fixo ou sai das opções.',
    ],
    [
      { page: 'products', kind: 'physical', name: 'Pizza' },
      'Esse tipo de item não faz parte deste negócio.',
    ],
  ] as const) {
    const result = await post(body);
    assert.deepEqual([result.status, result.body.error], [400, error], JSON.stringify(body));
  }
  const pizza = await post({
    page: 'menu',
    name: 'Pizza',
    category: 'Pizzas',
    price_type: 'by_option',
  });
  assert.equal(pizza.status, 201);
  assert.deepEqual(
    [
      pizza.body.item.vertical,
      pizza.body.item.kind,
      pizza.body.item.price_type,
      pizza.body.item.eligible,
    ],
    ['orders', 'physical', 'by_option', true],
  );
  const soda = await post({ page: 'menu', name: 'Refrigerante', price: '8' });
  assert.deepEqual([soda.status, soda.body.item.price_cents], [201, 800]);
  // O curso da Loja não vira item do Cardápio: fica fora de qualquer página e não pode ser editado nela.
  const moved = await owner.call('PATCH', catalog + '/' + course.body.item.id, {
    page: 'menu',
    name: 'Curso',
    price: '10',
    revision: await revision(),
  });
  assert.equal(
    ((await moved.json()) as { error: string }).error,
    'Este item mora em outra página do catálogo.',
  );
});

test('Catálogo: serviço sob orçamento guarda as perguntas e só cobra preço quando é "a partir de"', () => {
  const page = BUSINESS_PRESETS.quotes_services.offerPages[0]!;
  type Body = Parameters<typeof parseItem>[0];
  const quote = parseItem(
    { page: 'services', name: 'Tatuagem', questions: [' Em que parte? ', '', 'Tamanho?'] } as Body,
    'tattoo',
    undefined,
    page,
  );
  assert.deepEqual(
    [quote.vertical, quote.kind, quote.price_type, quote.price_cents ?? null, quote.questions],
    ['quotes', 'service', 'quote', null, ['Em que parte?', 'Tamanho?']],
  );
  const from = parseItem(
    { page: 'services', name: 'Fine line', price_type: 'from', price: '300' } as Body,
    'fine',
    undefined,
    page,
  );
  assert.deepEqual([from.price_type, from.price_cents], ['from', 30000]);
  // Editar sem mandar as perguntas mantém as que já existiam.
  assert.deepEqual(
    parseItem({ page: 'services', name: 'Tatuagem' } as Body, 'tattoo', quote, page).questions,
    ['Em que parte?', 'Tamanho?'],
  );
  assert.throws(
    () =>
      parseItem({ page: 'services', name: 'X', price_type: 'from' } as Body, 'x', undefined, page),
    /preço/i,
  );
  assert.throws(
    () =>
      parseItem(
        { page: 'services', name: 'X', price_type: 'by_option' } as Body,
        'x',
        undefined,
        page,
      ),
    /sob orçamento/,
  );
  assert.throws(
    () =>
      parseItem(
        { page: 'services', name: 'X', questions: Array(9).fill('Pergunta?') } as Body,
        'x',
        undefined,
        page,
      ),
    /até 8 perguntas/,
  );
});

test('Serviço guarda depois de quantos dias chamar o cliente de volta', async (t) => {
  const { db, owner, service, revision } = await catalogFixture(t);
  const patch = async (extra: object) =>
    owner.call('PATCH', service, {
      kind: 'service',
      page: 'services',
      name: 'Limpeza',
      duration: '45',
      modality: 'presencial',
      pricing: 'free',
      revision: await revision(),
      ...extra,
    });
  const saved = await patch({ return_after_days: 180 });
  assert.equal(saved.status, 200);
  const body = (await saved.json()) as { item: { return_after_days?: number } };
  assert.equal(body.item.return_after_days, 180);
  assert.equal(
    (
      db.sqlite
        .prepare('SELECT return_after_days FROM agenda_service_details WHERE item_id=?')
        .get(owner.serviceId) as { return_after_days: number }
    ).return_after_days,
    180,
  );
  const tooFar = await patch({ return_after_days: 900 });
  assert.equal(tooFar.status, 400);
  // Sem o campo, o prazo some.
  const cleared = await patch({ return_after_days: null });
  assert.equal(cleared.status, 200);
  assert.equal(
    ((await cleared.json()) as { item: { return_after_days?: number } }).item.return_after_days,
    undefined,
  );
});
