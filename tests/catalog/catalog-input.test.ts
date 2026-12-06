import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createSessionToken } from '../../src/account';
import { getTenantById } from '../../src/app/tenant-repo';
import { buildCatalogDetailStatements } from '../../src/app/catalog-details';
import { deleteCatalogItem, listCatalog, saveCatalogItem } from '../../src/catalog';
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
  const product = { kind: 'digital', name: 'Guia', revision: current };
  const before = totalChanges();

  for (const [method, route, body, field] of [
    ['POST', catalog, { ...product, name: 5 }, 'name'],
    ['POST', catalog, { ...product, revision: 1 }, 'revision'],
    ['POST', catalog, { ...product, checked: 'sim' }, 'checked'],
    ['POST', catalog, { ...product, no_checkout_url: 'on' }, 'no_checkout_url'],
    ['POST', catalog, { ...product, extra: true }, 'extra'],
    ['PATCH', service, { kind: 'service', professional_ids: ['1'] }, 'professional_ids.0'],
    ['PATCH', service, { kind: 'service', advance_payment: 'yes' }, 'advance_payment'],
    ['PATCH', service, { kind: 'service', payment_methods: 'pix' }, 'payment_methods'],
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
    ['POST', catalog, { name: 'Guia', revision: current }, 400, 'Escolha o tipo do item.'],
    [
      'POST',
      catalog,
      { kind: 'digital', name: 'Guia', duration: '30', revision: current },
      400,
      'Há campos que não se aplicam a esta configuração.',
    ],
    [
      'PATCH',
      service,
      { kind: 'service', name: 'Sessão', revision: 'versão antiga' },
      409,
      'O catálogo mudou. Atualize a página antes de salvar.',
    ],
    [
      'POST',
      catalog,
      { kind: 'digital', name: 'Guia', checkout_url: 'ftp://guia', revision: current },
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
