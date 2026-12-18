import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { BillingPayments, BillingSummary } from '../../src/billing/billing-contract';
import { account, api } from '../helpers/account-fixtures';
import { paidBillingFixture } from '../helpers/stripe-fixtures';

const card = (id: string, last4: string) => ({
  id,
  type: 'card',
  card: { brand: 'visa', last4, exp_month: 8, exp_year: 2030 },
});

const invoice = (id: string, status: string, total: number, url: string | null = null) => ({
  id,
  status,
  total,
  created: 1_797_000_000,
  hosted_invoice_url: url,
});

/** Conta paga com dois cartões: o `pm_main` paga a assinatura e o `pm_extra` só está salvo. */
async function savedCards(t: TestContext) {
  const f = await paidBillingFixture();
  f.state.subscription.default_payment_method = 'pm_main';
  const base = globalThis.fetch;
  const stripe = {
    methods: [card('pm_extra', '1111'), card('pm_main', '4242')],
    invoices: [] as unknown[],
    down: false,
    changes: [] as string[],
  };
  globalThis.fetch = async (input, init) => {
    const { pathname, searchParams } = new URL(String(input));
    if (stripe.down) return Response.json({ error: {} }, { status: 500 });
    if (init?.method === 'POST')
      stripe.changes.push(`${pathname}?${decodeURIComponent(String(init.body ?? ''))}`);
    if (pathname.endsWith('/detach')) return Response.json({});
    if (pathname === '/v1/customers/cus_test')
      return Response.json({ id: 'cus_test', invoice_settings: { default_payment_method: null } });
    if (pathname === '/v1/customers/cus_test/payment_methods')
      return Response.json({ data: stripe.methods });
    const one = /^\/v1\/customers\/cus_test\/payment_methods\/(.+)$/.exec(pathname);
    if (one) {
      const found = stripe.methods.find((method) => method.id === one[1]);
      return found
        ? Response.json(found)
        : Response.json({ error: { code: 'resource_missing' } }, { status: 404 });
    }
    if (pathname === '/v1/invoices') {
      assert.equal(searchParams.get('customer'), 'cus_test');
      return Response.json({ data: stripe.invoices });
    }
    return base(input, init);
  };
  t.after(f.restore);
  const payments = async () => {
    const response = await api(f.env, '/api/billing/payments', f.user.cookie);
    assert.equal(response.status, 200);
    return (await response.json()) as BillingPayments;
  };
  const change = (action: 'default' | 'remove', id: string) =>
    api(f.env, `/api/billing/payment-method/${action}`, f.user.cookie, { id });
  return { ...f, stripe, payments, change };
}

test('Cartões salvos vêm com o principal primeiro, e só o que não paga a renovação pode sair', async (t) => {
  const { payments } = await savedCards(t);
  const { methods } = await payments();
  assert.deepEqual(
    methods.map(({ last4, main, removable }) => ({ last4, main, removable })),
    [
      { last4: '4242', main: true, removable: false },
      { last4: '1111', main: false, removable: true },
    ],
  );
});

test('Faturas mostram só o que interessa e só levam a páginas da Stripe', async (t) => {
  const { stripe, payments } = await savedCards(t);
  stripe.invoices = [
    invoice('in_open', 'open', 19700, 'https://invoice.stripe.com/i/abc'),
    invoice('in_draft', 'draft', 19700),
    invoice('in_zero', 'paid', 0),
    invoice('in_void', 'void', 19700),
    invoice('in_paid', 'paid', 19700, 'https://stripe.com.exemplo.test/i/abc'),
  ];
  const { invoices } = await payments();
  assert.deepEqual(
    invoices.map(({ id, status, amount, url }) => ({ id, status, amount, url })),
    [
      { id: 'in_open', status: 'open', amount: 19700, url: 'https://invoice.stripe.com/i/abc' },
      { id: 'in_paid', status: 'paid', amount: 19700, url: null },
    ],
  );
});

test('Escolher outro principal vale para o cliente e para a assinatura', async (t) => {
  const { stripe, change } = await savedCards(t);
  assert.equal((await change('default', 'pm_extra')).status, 200);
  assert.deepEqual(stripe.changes, [
    '/v1/customers/cus_test?invoice_settings[default_payment_method]=pm_extra',
    '/v1/subscriptions/sub_test?default_payment_method=pm_extra',
  ]);
});

test('O cartão que paga a renovação não sai; sem renovação, sai', async (t) => {
  const { db, stripe, change } = await savedCards(t);
  const refused = await change('remove', 'pm_main');
  assert.equal(refused.status, 409);
  assert.match(((await refused.json()) as { error: string }).error, /paga a sua renovação/);
  assert.deepEqual(stripe.changes, []);

  assert.equal((await change('remove', 'pm_extra')).status, 200);
  assert.deepEqual(stripe.changes, ['/v1/payment_methods/pm_extra/detach?']);

  db.sqlite.exec('UPDATE users SET renewal_canceled_at=CURRENT_TIMESTAMP');
  assert.equal((await change('remove', 'pm_main')).status, 200);
});

test('Cartão de outra conta não pode ser usado nem removido', async (t) => {
  const { env, stripe, change } = await savedCards(t);
  for (const action of ['default', 'remove'] as const) {
    assert.equal((await change(action, 'pm_de_outra_conta')).status, 404);
    assert.equal((await change(action, '../cus_outro')).status, 404);
  }
  const other = await account(env);
  const response = await api(env, '/api/billing/payment-method/remove', other.cookie, {
    id: 'pm_extra',
  });
  assert.equal(response.status, 404);
  assert.deepEqual(stripe.changes, []);
  assert.deepEqual(await (await api(env, '/api/billing/payments', other.cookie)).json(), {
    methods: [],
    invoices: [],
  });
  assert.equal((await api(env, '/api/billing/payments', '')).status, 401);
});

test('Stripe fora do ar não derruba o plano nem o uso', async (t) => {
  const { env, user, stripe, change } = await savedCards(t);
  stripe.down = true;
  const payments = await api(env, '/api/billing/payments', user.cookie);
  assert.equal(payments.status, 502);
  assert.match(((await payments.json()) as { error: string }).error, /cartões e faturas/);
  const removal = await change('remove', 'pm_extra');
  assert.equal(removal.status, 502);
  assert.match(((await removal.json()) as { error: string }).error, /remover o cartão/);
  assert.equal((await api(env, '/api/billing', user.cookie)).status, 200);
});

test('O uso do plano mostra quanto cada negócio gastou, e a soma bate com o total', async (t) => {
  const { db, env, user } = await savedCards(t);
  db.sqlite.exec(`
    INSERT INTO tenants(id,slug,name,owner_user_id) SELECT 'ws-dois','ws_dois','Ateliê Sol',owner_user_id FROM tenants WHERE id='${user.id}';
    INSERT INTO plan_usage(tenant_id,month,metric,request_id,amount,limit_value,status,reserved_at,user_id)
      SELECT t.id,strftime('%Y-%m','now'),'responses','uso-'||t.id,CASE t.id WHEN 'ws-dois' THEN 30 ELSE 12 END,3000,'completed',strftime('%Y-%m-%dT%H:%M:%fZ','now'),t.owner_user_id FROM tenants t;
  `);
  const { usage } = (await (await api(env, '/api/billing', user.cookie)).json()) as BillingSummary;
  assert.equal(usage.used.responses, 42);
  assert.deepEqual(
    Object.fromEntries(usage.businesses.map((business) => [business.id, business.used.responses])),
    { [user.id]: 12, 'ws-dois': 30 },
  );
  assert.equal(usage.businesses.find((business) => business.id === 'ws-dois')?.name, 'Ateliê Sol');
});
