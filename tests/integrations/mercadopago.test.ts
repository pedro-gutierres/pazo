import assert from 'node:assert/strict';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  expireOnlinePayments,
  requestMercadoPagoLink,
  SIMULATED_PAYMENT_URL,
  simulatedOnlinePayment,
} from '../../src/app/online-payments';
import {
  createMercadoPagoLink,
  findIntegrationConnection,
  hmacSha256Hex,
  type IntegrationRuntime,
  MP_SIGNATURE_MAX_AGE_MS,
  parseMercadoPagoNotice,
  verifyMercadoPagoSignature,
} from '../../src/integrations';
import { encryptSecret } from '../../src/integrations/integration-crypto';
import { handleMercadoPagoWebhook } from '../../src/routes/integrations-webhook-routes';
import type { Env } from '../../src/shared/types';
import { MockD1Database } from '../helpers/d1-mock';
import {
  type ExpectedCall,
  fakeIntegrationFetch,
  integrationFixture,
} from '../helpers/integration-fetch';

const SELLER = '3916312280';
const NOTICE_KEY = ['chave', 'dos', 'avisos', 'de', 'teste'].join('-');
const SELLER_ACCESS = ['acesso', 'falso', 'do', 'vendedor'].join('-');
const MP = 'https://api.mercadopago.com';

type Row = Record<string, unknown>;

async function setup(t: TestContext) {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite
    .prepare(`INSERT INTO tenants(id,name,preset_id) VALUES('t1','Pizzaria','orders_menu')`)
    .run();
  const env = {
    DB: db as unknown as D1Database,
    TOKEN_ENCRYPTION_KEY: 'chave-de-teste-com-32-caracteres!!',
    MP_CLIENT_ID: 'app',
    MP_CLIENT_SECRET: 'app-de-teste',
    MP_WEBHOOK_SECRET: NOTICE_KEY,
    APP_BASE_DOMAIN: 'pazo.test',
  } as unknown as Env;
  const now = Date.now();
  db.sqlite
    .prepare(
      `INSERT INTO integration_connections(tenant_id,provider,external_account_id,display_label,status,
        access_token_enc,refresh_token_enc,token_expires_at,created_at,updated_at)
       VALUES('t1','mercadopago',?,'loja','connected',?,?,?,?,?)`,
    )
    .run(
      SELLER,
      await encryptSecret(SELLER_ACCESS, env),
      await encryptSecret('renovacao-falsa', env),
      now + 6 * 3600_000,
      now,
      now,
    );
  let count = 0;
  const addOrder = (totalCents: number) => {
    count++;
    const id = `order-${count}`;
    db.sqlite
      .prepare(
        `INSERT INTO orders(id,tenant_id,order_number,status,total_cents,subtotal_cents,payment_method)
         VALUES(?,'t1',?,'awaiting_payment',?,?,'link')`,
      )
      .run(id, count, totalCents, totalCents);
    return id;
  };
  const connection = (await findIntegrationConnection(env.DB, 't1', 'mercadopago', null))!;
  const runtime = (calls: ExpectedCall[], clock = now) => {
    const fake = fakeIntegrationFetch(calls);
    const value: IntegrationRuntime = {
      db: env.DB,
      env,
      fetch: fake.fetch,
      now: () => clock,
      sleep: async () => {},
    };
    return { runtime: value, fake };
  };
  const row = (sql: string, ...args: string[]) => db.sqlite.prepare(sql).get(...args) as Row;
  return { db, env, now, addOrder, connection, runtime, row };
}

type Ctx = Awaited<ReturnType<typeof setup>>;

const preferenceCall: ExpectedCall = {
  method: 'POST',
  url: `${MP}/checkout/preferences`,
  respond: integrationFixture('mercadopago', 'preference'),
};

function orderRequest(orderId: string, amountCents: number) {
  return {
    subjectType: 'order' as const,
    subjectId: orderId,
    subjectName: `Pedido #${orderId.slice(-1)}`,
    amountCents,
    contactId: null,
    conversationId: null,
  };
}

/** Pedido esperando pagamento com o link já criado; devolve o id da cobrança. */
async function orderWithLink(ctx: Ctx, amountCents = 4590) {
  const orderId = ctx.addOrder(amountCents);
  const { runtime } = ctx.runtime([preferenceCall]);
  await requestMercadoPagoLink(
    runtime,
    ctx.env,
    ctx.connection,
    orderRequest(orderId, amountCents),
  );
  const chargeId = String(ctx.row('SELECT id FROM charges WHERE subject_id=?', orderId).id);
  return { orderId, chargeId };
}

async function signedNotice(paymentId: string, options: { key?: string; ts?: number } = {}) {
  const ts = String(Math.floor((options.ts ?? Date.now()) / 1000));
  const requestId = `req-${paymentId}`;
  const v1 = await hmacSha256Hex(
    options.key ?? NOTICE_KEY,
    `id:${paymentId};request-id:${requestId};ts:${ts};`,
  );
  return new Request(
    `https://pazo.test/integrations/mercadopago/webhook?source_news=webhooks&data.id=${paymentId}&type=payment`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-signature': `ts=${ts},v1=${v1}`,
        'x-request-id': requestId,
      },
      body: JSON.stringify({
        id: 9_000_000 + Number(paymentId.slice(-3)),
        type: 'payment',
        action: 'payment.updated',
        user_id: Number(SELLER),
        data: { id: paymentId },
      }),
    },
  );
}

async function deliver(ctx: Ctx, request: Request) {
  return handleMercadoPagoWebhook(request, ctx.env, new URL(request.url));
}

/** O Worker relê o pagamento com o `fetch` global; troca só durante o teste. */
function stubGlobalFetch(t: TestContext, calls: ExpectedCall[]) {
  const fake = fakeIntegrationFetch(calls);
  const original = globalThis.fetch;
  globalThis.fetch = fake.fetch as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  return fake;
}

function paymentCall(paymentId: string, chargeId: string, amount = 45.9): ExpectedCall {
  const body = integrationFixture('mercadopago', 'payment-approved').body as Row;
  return {
    method: 'GET',
    url: `${MP}/v1/payments/${paymentId}`,
    respond: {
      body: {
        ...body,
        id: Number(paymentId),
        external_reference: chargeId,
        transaction_amount: amount,
      },
    },
  };
}

test('Mercado Pago: assinatura do aviso confere manifesto, chave e idade', async () => {
  const now = Date.now();
  const ts = String(Math.floor(now / 1000));
  const v1 = await hmacSha256Hex(NOTICE_KEY, `id:abc123;request-id:r-1;ts:${ts};`);
  const signature = `ts=${ts},v1=${v1}`;
  const base = { secret: NOTICE_KEY, requestId: 'r-1', dataId: 'ABC123', now, signature };
  assert.equal(await verifyMercadoPagoSignature(base), true);
  assert.equal(await verifyMercadoPagoSignature({ ...base, secret: 'outra' }), false);
  assert.equal(await verifyMercadoPagoSignature({ ...base, dataId: 'xyz' }), false);
  assert.equal(
    await verifyMercadoPagoSignature({ ...base, now: now + MP_SIGNATURE_MAX_AGE_MS + 60_000 }),
    false,
  );
  assert.equal(await verifyMercadoPagoSignature({ ...base, signature: null }), false);
  assert.equal(await verifyMercadoPagoSignature({ ...base, secret: undefined }), false);
});

test('Mercado Pago: só avisos de pagamento com conta e id numéricos interessam', () => {
  const query = new URLSearchParams();
  assert.deepEqual(
    parseMercadoPagoNotice(
      { id: 7, type: 'payment', action: 'payment.created', user_id: 12, data: { id: '99' } },
      query,
    ),
    { eventId: 'notice:7', kind: 'payment', resourceId: '99', sellerId: '12' },
  );
  for (const body of [
    { type: 'merchant_order', user_id: 12, data: { id: '99' } },
    { type: 'payment', user_id: 'x', data: { id: '99' } },
    { type: 'payment', user_id: 12, data: { id: '../1' } },
  ])
    assert.equal(parseMercadoPagoNotice(body, query), null);
});

test('Mercado Pago: link do pedido cria a cobrança, vale o tempo escolhido e é reaproveitado', async (t) => {
  const ctx = await setup(t);
  const orderId = ctx.addOrder(4590);
  const first = ctx.runtime([preferenceCall]);
  const link = await requestMercadoPagoLink(
    first.runtime,
    ctx.env,
    ctx.connection,
    orderRequest(orderId, 4590),
  );
  first.fake.assertDone();
  assert.ok(link);
  assert.match(link.url, /^https:\/\/www\.mercadopago\.com\.br\//);
  assert.equal(link.validFor, '30 minutos');
  assert.equal(Date.parse(link.expiresAt), ctx.now + 30 * 60_000);

  const sent = JSON.parse(first.fake.calls[0]!.body!);
  const charge = ctx.row('SELECT * FROM charges WHERE subject_id=?', orderId);
  assert.equal(sent.external_reference, charge.id);
  assert.equal(sent.items[0].unit_price, 45.9);
  assert.equal(
    sent.notification_url,
    'https://pazo.test/integrations/mercadopago/webhook?source_news=webhooks',
  );
  assert.deepEqual(sent.payment_methods.excluded_payment_types, [{ id: 'ticket' }]);
  assert.equal(first.fake.calls[0]!.headers.authorization?.endsWith(SELLER_ACCESS), true);
  assert.equal(charge.status, 'pending');
  assert.equal(charge.provider, 'mercadopago');
  assert.equal(charge.provider_url, link.url);
  assert.equal(JSON.stringify(charge).includes(SELLER_ACCESS), false);

  // Pedir de novo enquanto o link vale não chama o Mercado Pago.
  const again = ctx.runtime([], ctx.now + 60_000);
  const reused = await requestMercadoPagoLink(
    again.runtime,
    ctx.env,
    ctx.connection,
    orderRequest(orderId, 4590),
  );
  again.fake.assertDone();
  assert.equal(reused?.url, link.url);
  assert.equal(ctx.row('SELECT count(*) AS n FROM charges').n, 1);
});

test('Mercado Pago: token de teste recebe o link do checkout de testes', async (t) => {
  const ctx = await setup(t);
  const input = {
    chargeId: 'cobranca-1',
    title: 'Pedido #1',
    amountCents: 4590,
    expiresAt: ctx.now + 30 * 60_000,
    maxInstallments: 1,
    notificationUrl: 'https://pazo.test/integrations/mercadopago/webhook',
  };
  const test = ctx.runtime([preferenceCall]);
  const sandbox = await createMercadoPagoLink(test.runtime, ['TEST', 'falso'].join('-'), input);
  assert.match(sandbox.url, /^https:\/\/sandbox\.mercadopago\.com\.br\//);
  const real = ctx.runtime([preferenceCall]);
  const live = await createMercadoPagoLink(real.runtime, SELLER_ACCESS, input);
  assert.match(live.url, /^https:\/\/www\.mercadopago\.com\.br\//);
});

test('Mercado Pago: aviso assinado relê o pagamento, confirma a cobrança e manda o pedido para Novos', async (t) => {
  const ctx = await setup(t);
  const { orderId, chargeId } = await orderWithLink(ctx);
  const fake = stubGlobalFetch(t, [paymentCall('1320000001', chargeId)]);

  const response = await deliver(ctx, await signedNotice('1320000001'));
  assert.equal(response?.status, 200);
  assert.deepEqual(await response!.json(), { ok: true, result: 'recorded' });
  fake.assertDone();

  const order = ctx.row('SELECT * FROM orders WHERE id=?', orderId);
  assert.equal(order.status, 'new');
  assert.equal(order.payment_status, 'paid');
  const charge = ctx.row('SELECT * FROM charges WHERE id=?', chargeId);
  assert.equal(charge.status, 'confirmed');
  assert.equal(charge.proof_reference, 'mp:1320000001');
  assert.equal(ctx.row('SELECT status FROM integration_events').status, 'done');

  // O mesmo aviso de novo não grava nem trata outra vez.
  const repeated = await deliver(ctx, await signedNotice('1320000001'));
  assert.deepEqual(await repeated!.json(), { ok: true, result: 'duplicate' });
  assert.equal(ctx.row('SELECT count(*) AS n FROM integration_events').n, 1);
});

test('Mercado Pago: valor diferente não confirma nada e assinatura errada nem grava', async (t) => {
  const ctx = await setup(t);
  const { orderId, chargeId } = await orderWithLink(ctx);
  stubGlobalFetch(t, [paymentCall('1320000002', chargeId, 1)]);
  await deliver(ctx, await signedNotice('1320000002'));
  const event = ctx.row('SELECT * FROM integration_events');
  assert.equal(event.status, 'ignored');
  assert.equal(event.last_error_code, 'AMOUNT_MISMATCH');
  assert.equal(ctx.row('SELECT status FROM charges').status, 'pending');
  assert.equal(ctx.row('SELECT status FROM orders WHERE id=?', orderId).status, 'awaiting_payment');

  const forged = await deliver(ctx, await signedNotice('1320000003', { key: 'chave-errada' }));
  assert.equal(forged?.status, 401);
  const old = await deliver(
    ctx,
    await signedNotice('1320000004', { ts: Date.now() - MP_SIGNATURE_MAX_AGE_MS - 60_000 }),
  );
  assert.equal(old?.status, 401);
  assert.equal(ctx.row('SELECT count(*) AS n FROM integration_events').n, 1);
});

test('Mercado Pago: link vencido cancela o pedido que esperava pagamento', async (t) => {
  const ctx = await setup(t);
  const { orderId } = await orderWithLink(ctx);
  // Dentro da folga de 2 minutos ainda não vence.
  assert.deepEqual(await expireOnlinePayments(ctx.env, ctx.now + 31 * 60_000), { expired: 0 });
  assert.deepEqual(await expireOnlinePayments(ctx.env, ctx.now + 33 * 60_000), { expired: 1 });
  const order = ctx.row('SELECT * FROM orders WHERE id=?', orderId);
  assert.equal(order.status, 'canceled');
  assert.equal(order.cancel_reason, 'payment_expired');
  assert.equal(ctx.row('SELECT status FROM charges').status, 'expired');
});

test('Mercado Pago: simulador recebe link de mentira e nada é gravado', async (t) => {
  const ctx = await setup(t);
  const port = await simulatedOnlinePayment(ctx.env, { id: 't1' });
  assert.ok(port);
  const link = await port.requestLink(orderRequest('order-x', 1000));
  assert.equal(link?.url, SIMULATED_PAYMENT_URL);
  assert.equal(port.validityMinutes('appointment'), 24 * 60);
  assert.equal(ctx.row('SELECT count(*) AS n FROM charges').n, 0);
  // Sem o Mercado Pago ligado, nem o simulador oferece link.
  ctx.db.sqlite.prepare(`UPDATE integration_connections SET status='disconnected'`).run();
  assert.equal(await simulatedOnlinePayment(ctx.env, { id: 't1' }), undefined);
});
