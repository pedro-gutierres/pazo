import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { handleAdminBillingRoutes as billingAdmin } from '../../src/routes/admin-billing-routes';
import { AppError } from '../../src/shared/errors';
import { tenantAccessFixture } from '../helpers/tenant-access';

async function billingFixture(t: TestContext) {
  const { db, env, owner } = await tenantAccessFixture(t);
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  const admin = (route: string, body: string) => {
    const request = new Request('https://pazo.test' + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    return billingAdmin(request, env, new URL(request.url));
  };
  return { env, owner, admin, totalChanges: () => changes.get()?.total };
}

const invalid =
  (message: string, code = 'INVALID_BODY', status = 400) =>
  (error: unknown) => {
    assert.ok(error instanceof AppError);
    assert.deepEqual([error.status, error.code, error.message], [status, code, message]);
    return true;
  };

test('Plano indica o campo com tipo inválido e recusa corpo malformado sem alterar o banco', async (t) => {
  const { owner, totalChanges } = await billingFixture(t);
  const before = totalChanges();

  for (const [route, body, field] of [
    ['/api/billing/checkout', { plan: 1, cycle: 'monthly' }, 'plan'],
    ['/api/billing/preview', { plan: 'pro', cycle: ['monthly'] }, 'cycle'],
    ['/api/billing/renewal', { enabled: 'sim' }, 'enabled'],
    ['/api/billing/confirm', { session_id: 5 }, 'session_id'],
    ['/api/billing/payment-method/confirm', { setup_intent_id: null }, 'setup_intent_id'],
    ['/api/billing/payment-method/default', { id: 3 }, 'id'],
    ['/api/billing/payment-method/remove', {}, 'id'],
    ['/api/billing/accept-offer', { id: 'm1', offer_id: 'pro-v2', fingerprint: [] }, 'fingerprint'],
    ['/api/billing/preview-offer', { id: 7 }, 'id'],
  ] as const) {
    const response = await owner.call('POST', route, body);
    assert.equal(response.status, 400, `${route} (${field})`);
    assert.deepEqual(await response.json(), {
      error: `Confira o campo “${field}”.`,
      code: 'INVALID_BODY',
    });
  }

  const tooLarge = await owner.call('POST', '/api/billing/checkout', { extra: 'é'.repeat(16_384) });
  assert.equal(tooLarge.status, 413);
  assert.deepEqual(await tooLarge.json(), {
    error: 'Conteúdo maior que o limite permitido.',
    code: 'BODY_TOO_LARGE',
  });
  const list = await owner.call('POST', '/api/billing/checkout', [{ plan: 'pro' }]);
  assert.equal(list.status, 400);
  assert.deepEqual(await list.json(), {
    error: 'O corpo da requisição tem formato inválido.',
    code: 'INVALID_BODY',
  });
  assert.equal(totalChanges(), before);
});

test('Administração de ofertas confere o formato e mantém as mensagens de cada operação', async (t) => {
  const { env, admin, totalChanges } = await billingFixture(t);
  const before = totalChanges();

  for (const [route, body, field] of [
    ['/api/admin/billing/offers', { plan_id: 1 }, 'plan_id'],
    ['/api/admin/billing/offers', { plan_id: 'pro', workspaces: '3' }, 'workspaces'],
    ['/api/admin/billing/offers', { plan_id: 'pro', prices: [] }, 'prices'],
    ['/api/admin/billing/migrations', { tenant_id: 5 }, 'tenant_id'],
    ['/api/admin/billing/resolve-review', { id: false }, 'id'],
  ] as const) {
    await assert.rejects(
      admin(route, JSON.stringify(body)),
      invalid(`Confira o campo “${field}”.`),
    );
  }
  await assert.rejects(
    admin('/api/admin/billing/offers', '{"plan_id":'),
    invalid('Envie um corpo com JSON válido.', 'INVALID_JSON'),
  );
  await assert.rejects(
    admin('/api/admin/billing/offers', JSON.stringify({ name: 'é'.repeat(16_384) })),
    invalid('Conteúdo maior que o limite permitido.', 'BODY_TOO_LARGE', 413),
  );

  Object.assign(env, { BILLING_EMAIL_API_KEY: 'chave', BILLING_EMAIL_FROM: 'pazo@example.test' });
  for (const [route, error] of [
    ['/api/admin/billing/offers', 'Informe a oferta, os limites e os dois preços.'],
    ['/api/admin/billing/migrations', 'Informe o negócio e a nova oferta.'],
    ['/api/admin/billing/resolve-review', 'Informe a revisão.'],
  ] as const) {
    await assert.rejects(
      admin(route, JSON.stringify({ professionals: 2 })),
      (refusal) =>
        refusal instanceof AppError && refusal.status === 400 && refusal.message === error,
      route,
    );
  }
  assert.equal(totalChanges(), before);
});
