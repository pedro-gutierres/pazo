import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../src/index';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { account, api, setup } from '../helpers/account-fixtures';
import {
  billingIntent,
  catalogPrice,
  configureBilling,
  paidBillingFixture,
  signedEvent,
  subscriptionEvent,
  subscriptionObject,
} from '../helpers/stripe-fixtures';

test('Cobrança desabilitada sem configuração; escolhas devem ocorrer no checkout', async () => {
  const { env } = setup();
  const user = await account(env);
  assert.equal(
    (
      await api(env, '/api/billing/checkout', user.cookie, {
        plan: 'pro',
        cycle: 'monthly',
        autoRenew: true,
      })
    ).status,
    503,
  );
  configureBilling(env);
  assert.equal(
    (await api(env, '/api/billing/checkout', user.cookie, { cycle: 'monthly' })).status,
    400,
  );
});

test('Credenciais de sandbox e produção não podem ser misturadas para abrir contratação', async () => {
  const { env } = setup();
  const user = await account(env);
  configureBilling(env);
  for (const patch of [
    { STRIPE_PUBLISHABLE_KEY: 'pk_live_wrong' },
    { STRIPE_SECRET_KEY: 'sk_live_wrong' },
    { STRIPE_ENVIRONMENT: 'live' },
  ]) {
    configureBilling(env);
    Object.assign(env, patch);
    const response = await api(env, '/api/billing', user.cookie);
    assert.equal(((await response.json()) as any).enabled, false);
    assert.equal(
      (
        await api(env, '/api/billing/checkout', user.cookie, {
          plan: 'pro',
          cycle: 'monthly',
          autoRenew: true,
        })
      ).status,
      503,
    );
  }
});

test('Rota /checkout redireciona para o card flutuante no painel sem expor segredos', async () => {
  const { env } = setup();
  const response = await worker.fetch(
    new Request('https://pazo.test/checkout?plan=pro&cycle=monthly'),
    env,
  );
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get('location')!);
  assert.equal(location.pathname, '/inbox');
  assert.equal(location.searchParams.get('checkout_plan'), 'pro');
  assert.equal(location.searchParams.get('checkout_cycle'), 'monthly');
  assert.equal(location.searchParams.get('tab'), 'plan');
});

test('Checkout cria sessão Elements na Stripe com vínculo no servidor e confirma localmente sem depender de webhook', async () => {
  const { env } = setup();
  configureBilling(env);
  const user = await account(env);
  const original = fetch;
  let postedBody = '';
  const nowSec = Math.floor(Date.now() / 1000),
    endSec = nowSec + 30 * 86400;
  let sessionPaid = false;
  globalThis.fetch = async (input, init) => {
    const url = String(input),
      method = init?.method || 'GET';
    if (url.includes('/v1/prices/')) return Response.json(catalogPrice('price_pro_monthly'));
    if (url.includes('/v1/checkout/sessions/cs_test') && method === 'GET') {
      return Response.json({
        id: 'cs_test',
        status: sessionPaid ? 'complete' : 'open',
        payment_status: sessionPaid ? 'paid' : 'unpaid',
        client_secret: 'cs_secret_test',
        subscription: 'sub_test',
        invoice: 'in_test',
        created: nowSec,
        metadata: {
          tenant_id: user.id,
          checkout_intent: new URLSearchParams(postedBody).get('metadata[checkout_intent]'),
        },
        line_items: { data: [{ price: 'price_pro_monthly', quantity: 1 }] },
      });
    }
    if (url.endsWith('/v1/checkout/sessions') && method === 'POST') {
      postedBody = String(init?.body || '');
      const form = new URLSearchParams(postedBody);
      assert.equal(form.get('mode'), 'subscription');
      assert.equal(form.get('ui_mode'), 'elements');
      assert.equal(form.get('line_items[0][price]'), 'price_pro_monthly');
      assert.equal(form.get('metadata[tenant_id]'), user.id);
      assert.equal(form.get('subscription_data[metadata][tenant_id]'), user.id);
      assert.ok(form.get('metadata[checkout_intent]'));
      assert.equal(form.get('payment_method_types[0]'), null);
      return Response.json({ id: 'cs_test', client_secret: 'cs_secret_test' });
    }
    if (url.includes('/v1/subscriptions/sub_test'))
      return Response.json(
        subscriptionObject(
          user.id,
          new URLSearchParams(postedBody).get('metadata[checkout_intent]')!,
          {
            current_period_start: nowSec,
            current_period_end: endSec,
            items: {
              data: [
                {
                  id: 'si_1',
                  price: { id: 'price_pro_monthly' },
                  quantity: 1,
                  current_period_start: nowSec,
                  current_period_end: endSec,
                },
              ],
            },
          },
        ),
      );
    if (url.includes('/v1/invoices/in_test'))
      return Response.json({
        id: 'in_test',
        status: 'paid',
        customer: 'cus_test',
        subscription: 'sub_test',
        currency: 'brl',
        amount_paid: 19700,
        lines: {
          data: [
            { price: 'price_pro_monthly', quantity: 1, period: { start: nowSec, end: endSec } },
          ],
        },
      });
    throw new Error('Unexpected fetch ' + url);
  };
  try {
    const result = await api(env, '/api/billing/checkout', user.cookie, {
      plan: 'pro',
      cycle: 'monthly',
      tenant_id: 'outro',
      priceId: 'barato',
    });
    assert.equal(result.status, 200);
    const payload = (await result.json()) as any;
    assert.equal(payload.sessionId, 'cs_test');
    assert.equal(payload.clientSecret, 'cs_secret_test');
    assert.equal(payload.publishableKey, 'pk_test_mock');
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'free');
    assert.equal(
      (await api(env, '/api/billing/checkout', user.cookie, { plan: 'pro', cycle: 'monthly' }))
        .status,
      200,
    );
    sessionPaid = true;
    const confirm = await api(env, '/api/billing/confirm', user.cookie, { session_id: 'cs_test' });
    assert.equal(confirm.status, 200);
    const confirmData = (await confirm.json()) as any;
    assert.equal(confirmData.confirmed, true);
    assert.equal(confirmData.plan, 'pro');
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'active');
  } finally {
    globalThis.fetch = original;
  }
});

test('Sandbox não libera assinatura em teste sem STRIPE_TEST_ENTITLEMENTS', async () => {
  const { db, env } = setup();
  configureBilling(env);
  delete env.STRIPE_TEST_ENTITLEMENTS;
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const response = await signedEvent(env, subscriptionEvent(user.id, intent));
  assert.equal(response.status, 200);
  assert.equal(((await response.json()) as any).sandbox_access_disabled, true);
  assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'free');
});

test('Preço externo divergente impede checkout sem criar sessão', async () => {
  const { env } = setup();
  configureBilling(env);
  const user = await account(env);
  const original = fetch;
  let posted = false;
  globalThis.fetch = async (_input, init) => {
    if (init?.method === 'POST') posted = true;
    return Response.json({
      id: 'price_pro_monthly',
      active: true,
      currency: 'usd',
      unit_amount: 199,
      recurring: { interval: 'month', interval_count: 1 },
    });
  };
  try {
    assert.equal(
      (
        await api(env, '/api/billing/checkout', user.cookie, {
          plan: 'pro',
          cycle: 'monthly',
          autoRenew: true,
        })
      ).status,
      503,
    );
    assert.equal(posted, false);
  } finally {
    globalThis.fetch = original;
  }
});

test('Outro ciclo expira o checkout anterior e cria uma nova sessão Stripe', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const original = fetch;
  const writes: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input),
      method = init?.method || 'GET';
    if (url.includes('/v1/prices/')) return Response.json(catalogPrice('price_pro_yearly'));
    if (method === 'GET' && url.includes('/v1/checkout/sessions/cs_test'))
      return Response.json({
        id: 'cs_test',
        status: 'open',
        payment_status: 'unpaid',
        client_secret: 'cs_secret_old',
        line_items: { data: [{ price: 'price_pro_monthly', quantity: 1 }] },
      });
    writes.push(url);
    if (url.endsWith('/v1/checkout/sessions/cs_test/expire')) {
      return Response.json({ id: 'cs_test', status: 'expired' });
    }
    const form = new URLSearchParams(String(init?.body || ''));
    assert.equal(form.get('mode'), 'subscription');
    assert.equal(form.get('ui_mode'), 'elements');
    assert.equal(form.get('line_items[0][price]'), 'price_pro_yearly');
    return Response.json({ id: 'cs_yearly', client_secret: 'cs_secret_yearly' });
  };
  try {
    const response = await api(env, '/api/billing/checkout', user.cookie, {
      plan: 'pro',
      cycle: 'yearly',
    });
    assert.equal(response.status, 200);
    assert.equal(writes.length, 2);
    assert.ok(writes[0].endsWith('/v1/checkout/sessions/cs_test/expire'));
    assert.ok(writes[1].endsWith('/v1/checkout/sessions'));
    assert.equal(
      (
        await db
          .prepare('SELECT status FROM checkout_intents WHERE id=?1')
          .bind(intent)
          .first<any>()
      ).status,
      'failed',
    );
    const pending = await db
      .prepare(
        "SELECT billing_cycle,auto_renew,transaction_id FROM checkout_intents WHERE status='pending'",
      )
      .first<{
        billing_cycle: string;
        auto_renew: number;
        transaction_id: string;
      }>();
    assert.equal(pending?.billing_cycle, 'yearly');
    assert.equal(pending?.auto_renew, 1);
    assert.equal(pending?.transaction_id, 'cs_yearly');
  } finally {
    globalThis.fetch = original;
  }
});

test('A paid session on a pending checkout cannot be replaced with a new purchase', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  await billingIntent(db, user.id);
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    assert.equal(init?.method, 'GET');
    if (url.includes('/v1/prices/price_pro_monthly'))
      return Response.json(catalogPrice('price_pro_monthly'));
    assert.ok(url.includes('/v1/checkout/sessions/cs_test'));
    return Response.json({ id: 'cs_test', status: 'complete', payment_status: 'paid' });
  };
  try {
    const response = await api(env, '/api/billing/checkout', user.cookie, {
      plan: 'pro',
      cycle: 'monthly',
    });
    assert.equal(response.status, 409);
    assert.equal(((await response.json()) as any).code, 'PAYMENT_PENDING');
    assert.equal(
      (await db.prepare('SELECT status FROM checkout_intents').first<any>()).status,
      'pending',
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('A paid period blocks direct Free selection even when auto-renewal was canceled', async () => {
  const f = await paidBillingFixture();
  try {
    await f.db
      .prepare(
        'UPDATE users SET auto_renew=0,renewal_canceled_at=?2 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)',
      )
      .bind(f.user.id, f.end)
      .run();
    const response = await api(f.env, '/api/billing/free', f.user.cookie, {});
    assert.equal(response.status, 409);
    assert.equal(((await response.json()) as any).code, 'FREE_UNAVAILABLE');
    const billing = (await api(f.env, '/api/billing', f.user.cookie).then((r) => r.json())) as any;
    assert.equal(billing.can_select_free, false);
    assert.equal(billing.plan, 'pro');
    assert.equal(billing.ends_at, f.end);
    assert.equal(f.state.calls.length, 0);
  } finally {
    f.restore();
  }
});

test('O portal de cobrança usa somente o vínculo da clínica autenticada e gera uma sessão a cada pedido', async () => {
  const f = await paidBillingFixture();
  const other = await account(f.env);
  const mockFetch = globalThis.fetch;
  let sessions = 0;
  globalThis.fetch = async (input, init) => {
    if (!String(input).endsWith('/v1/billing_portal/sessions')) return mockFetch(input, init);
    const form = new URLSearchParams(String(init?.body || ''));
    assert.equal(form.get('customer'), 'cus_test');
    const url = `https://billing.stripe.com/p/session/test_${++sessions}`;
    return Response.json({ url });
  };
  try {
    assert.equal((await api(f.env, '/api/billing/portal', '', {})).status, 401);
    assert.equal((await api(f.env, '/api/billing/portal', other.cookie, {})).status, 404);
    assert.equal(sessions, 0);
    for (let i = 1; i <= 2; i++) {
      const response = await api(f.env, '/api/billing/portal', f.user.cookie, {
        customer_id: 'cus_other',
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await response.json(), {
        url: `https://billing.stripe.com/p/session/test_${i}`,
      });
    }
  } finally {
    f.restore();
  }
});
