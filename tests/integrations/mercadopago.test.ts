import assert from 'node:assert/strict';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { ensureConversation, whatsappTransport } from '../../src/channels';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { encryptTenantTokenForEnv } from '../../src/account/auth';
import {
  expiredNotice,
  expireOnlinePayments,
  mercadoPagoCategory,
  requestMercadoPagoLink,
  requestMercadoPagoPix,
  SIMULATED_PAYMENT_URL,
  SIMULATED_PIX_CODE,
  simulatedOnlinePayment,
} from '../../src/app/integrations/online-payments';
import {
  createMercadoPagoPix,
  findIntegrationConnection,
  mercadoPagoStatementDescriptor,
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
    MP_PLATFORM_ID: 'plataforma-pazo',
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

const ORDER = 'ORDTST01KS5AJ6HTK2HRQ3XJ3C2JCKP9';

const createOrderCall: ExpectedCall = {
  method: 'POST',
  url: `${MP}/v1/orders`,
  respond: integrationFixture('mercadopago', 'order-created'),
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
  const { runtime } = ctx.runtime([createOrderCall]);
  await requestMercadoPagoLink(runtime, ctx.connection, orderRequest(orderId, amountCents));
  const chargeId = String(ctx.row('SELECT id FROM charges WHERE subject_id=?', orderId).id);
  return { orderId, chargeId };
}

async function signedNotice(orderId: string, options: { key?: string; ts?: number } = {}) {
  const ts = String(Math.floor((options.ts ?? Date.now()) / 1000));
  const requestId = `req-${orderId}`;
  const v1 = await hmacSha256Hex(
    options.key ?? NOTICE_KEY,
    `id:${orderId.toLowerCase()};request-id:${requestId};ts:${ts};`,
  );
  return new Request(
    `https://pazo.test/integrations/mercadopago/webhook?data.id=${orderId}&type=order`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-signature': `ts=${ts},v1=${v1}`,
        'x-request-id': requestId,
      },
      body: JSON.stringify({
        id: `${orderId}-aviso`,
        type: 'order',
        action: 'order.processed',
        user_id: Number(SELLER),
        data: { id: orderId },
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

function orderCall(orderId: string, chargeId: string, paid = '45.90'): ExpectedCall {
  const body = integrationFixture('mercadopago', 'order-processed').body as Row;
  return {
    method: 'GET',
    url: `${MP}/v1/orders/${orderId}`,
    respond: {
      body: {
        ...body,
        id: orderId,
        external_reference: chargeId,
        total_paid_amount: paid,
      },
    },
  };
}

test('Mercado Pago: assinatura do aviso confere manifesto, chave e idade', async () => {
  const now = Date.now();
  const ts = String(Math.floor(now / 1000));
  const v1 = await hmacSha256Hex(NOTICE_KEY, `id:abc123;request-id:r-1;ts:${ts};`);
  const signature = `ts=${ts},v1=${v1}`;
  const base = {
    secret: NOTICE_KEY,
    requestId: 'r-1',
    dataId: 'ABC123',
    now,
    signature,
  };
  assert.equal(await verifyMercadoPagoSignature(base), true);
  assert.equal(await verifyMercadoPagoSignature({ ...base, secret: 'outra' }), false);
  assert.equal(await verifyMercadoPagoSignature({ ...base, dataId: 'xyz' }), false);
  assert.equal(
    await verifyMercadoPagoSignature({
      ...base,
      now: now + MP_SIGNATURE_MAX_AGE_MS + 60_000,
    }),
    false,
  );
  assert.equal(await verifyMercadoPagoSignature({ ...base, signature: null }), false);
  assert.equal(await verifyMercadoPagoSignature({ ...base, secret: undefined }), false);
});

test('Mercado Pago: só avisos de order com conta numérica e id de order interessam', () => {
  const query = new URLSearchParams();
  assert.deepEqual(
    parseMercadoPagoNotice(
      {
        id: 7,
        type: 'order',
        action: 'order.processed',
        user_id: 12,
        data: { id: ORDER },
      },
      query,
    ),
    {
      eventId: 'notice:7:order.processed',
      kind: 'order',
      resourceId: ORDER,
      sellerId: '12',
    },
  );
  for (const body of [
    { type: 'payment', user_id: 12, data: { id: '99' } },
    { type: 'order', user_id: 'x', data: { id: ORDER } },
    { type: 'order', user_id: 12, data: { id: '../ORD1' } },
  ])
    assert.equal(parseMercadoPagoNotice(body, query), null);
});

const ORDER_ITEMS = [
  { title: 'Pizza Calabresa', description: 'Borda recheada', quantity: 2, unitCents: 2000 },
  { title: 'Entrega', description: 'Pedido #1', quantity: 1, unitCents: 590 },
];

test('Mercado Pago: link do pedido cria a cobrança, vale o tempo escolhido e é reaproveitado', async (t) => {
  const ctx = await setup(t);
  const orderId = ctx.addOrder(4590);
  ctx.db.sqlite
    .prepare(
      `INSERT INTO contacts(id,tenant_id,name,created_at) VALUES('c1','t1','Ana','2026-11-01 12:00:00')`,
    )
    .run();
  const first = ctx.runtime([createOrderCall]);
  const link = await requestMercadoPagoLink(first.runtime, ctx.connection, {
    ...orderRequest(orderId, 4590),
    contactId: 'c1',
    items: ORDER_ITEMS,
  });
  first.fake.assertDone();
  assert.ok(link);
  assert.match(link.url, /^https:\/\/www\.mercadopago\.com\.br\//);
  assert.equal(link.validFor, '30 minutos');
  assert.equal(Date.parse(link.expiresAt), ctx.now + 30 * 60_000);

  const sent = JSON.parse(first.fake.calls[0]!.body!);
  const charge = ctx.row('SELECT * FROM charges WHERE subject_id=?', orderId);
  assert.equal(sent.external_reference, charge.id);
  assert.equal(sent.type, 'online');
  assert.equal(sent.processing_mode, 'manual');
  assert.equal(sent.total_amount, '45.90');
  assert.equal(sent.expiration_time, 'PT30M');
  assert.deepEqual(sent.config, {
    payment_method: { not_allowed_types: ['ticket'], max_installments: 1 },
    // Nome do negócio na fatura do cartão e volta para uma página do Pazo depois de pagar.
    statement_descriptor: 'PIZZARIA',
    online: {
      success_url: 'https://pazo.test/pagamento/concluido',
      failure_url: 'https://pazo.test/pagamento/nao-concluido',
      pending_url: 'https://pazo.test/pagamento/pendente',
      auto_return: 'approved',
    },
  });
  assert.deepEqual(sent.items, [
    {
      title: 'Pizza Calabresa',
      description: 'Borda recheada',
      category_id: 'others',
      quantity: 2,
      unit_price: '20.00',
    },
    {
      title: 'Entrega',
      description: 'Pedido #1',
      category_id: 'others',
      quantity: 1,
      unit_price: '5.90',
    },
  ]);
  assert.deepEqual(sent.additional_info, { 'payer.registration_date': '2026-11-01T12:00:00.000Z' });
  assert.equal(first.fake.calls[0]!.headers['x-platform-id'], 'plataforma-pazo');
  assert.ok(first.fake.calls[0]!.headers['x-idempotency-key']?.startsWith(`order-${charge.id}-`));
  assert.equal(charge.provider_ref, ORDER);
  assert.equal(first.fake.calls[0]!.headers.authorization?.endsWith(SELLER_ACCESS), true);
  assert.equal(charge.status, 'pending');
  assert.equal(charge.provider, 'mercadopago');
  assert.equal(charge.provider_url, link.url);
  assert.equal(JSON.stringify(charge).includes(SELLER_ACCESS), false);

  // Pedir de novo enquanto o link vale não chama o Mercado Pago.
  const again = ctx.runtime([], ctx.now + 60_000);
  const reused = await requestMercadoPagoLink(
    again.runtime,
    ctx.connection,
    orderRequest(orderId, 4590),
  );
  again.fake.assertDone();
  assert.equal(reused?.url, link.url);
  assert.equal(ctx.row('SELECT count(*) AS n FROM charges').n, 1);
});

const PIX_ORDER = 'ORDTST01KS5PIX0000000000000000001';
const createPixCall: ExpectedCall = {
  method: 'POST',
  url: `${MP}/v1/orders`,
  respond: integrationFixture('mercadopago', 'pix-created'),
};

test('Mercado Pago: Pix direto manda o e-mail, vale 30 minutos e devolve o copia e cola', async (t) => {
  const ctx = await setup(t);
  const { runtime, fake } = ctx.runtime([createPixCall]);
  const pix = await createMercadoPagoPix(runtime, SELLER_ACCESS, {
    chargeId: 'charge-pix',
    title: 'Pedido #1',
    amountCents: 4590,
    payerEmail: 'ana@gmail.com',
    payerName: ' Ana  Maria  Souza ',
    expiresAt: ctx.now + 30 * 60_000,
    details: {
      items: ORDER_ITEMS,
      categoryId: 'others',
      registeredAt: '2026-11-01T12:00:00.000Z',
      platformId: 'plataforma-pazo',
    },
  });
  fake.assertDone();
  assert.equal(pix.orderId, PIX_ORDER);
  assert.match(pix.code, /^000201.*6304B70B$/);
  const sent = JSON.parse(fake.calls[0]!.body!);
  assert.equal(sent.type, 'online');
  assert.equal(sent.processing_mode, 'automatic');
  assert.equal(sent.external_reference, 'charge-pix');
  assert.equal(sent.total_amount, '45.90');
  assert.deepEqual(sent.payer, {
    email: 'ana@gmail.com',
    first_name: 'Ana',
    last_name: 'Maria Souza',
  });
  assert.equal(sent.items.length, 2);
  assert.equal(sent.items[0].quantity, 2);
  assert.deepEqual(sent.additional_info, { 'payer.registration_date': '2026-11-01T12:00:00.000Z' });
  assert.equal(sent.config, undefined, 'Pix não tem fatura de cartão nem volta de página');
  assert.equal(fake.calls[0]!.headers['x-platform-id'], 'plataforma-pazo');
  assert.deepEqual(sent.transactions.payments, [
    {
      amount: '45.90',
      payment_method: { id: 'pix', type: 'bank_transfer' },
      expiration_time: 'PT30M',
    },
  ]);
  assert.ok(fake.calls[0]!.headers['x-idempotency-key']?.startsWith('pix-charge-pix-'));

  const broken = ctx.runtime([
    {
      method: 'POST',
      url: `${MP}/v1/orders`,
      respond: { status: 201, body: { id: PIX_ORDER } },
    },
  ]);
  await assert.rejects(
    createMercadoPagoPix(broken.runtime, SELLER_ACCESS, {
      chargeId: 'charge-pix',
      title: 'Pedido #1',
      amountCents: 4590,
      payerEmail: 'ana@gmail.com',
      expiresAt: ctx.now + 30 * 60_000,
      details: { items: [], categoryId: 'others' },
    }),
    /INVALID_RESPONSE/,
  );
});

test('Mercado Pago: Pix do pedido cria a cobrança, guarda o código e é reaproveitado', async (t) => {
  const ctx = await setup(t);
  const orderId = ctx.addOrder(4590);
  const first = ctx.runtime([createPixCall]);
  const pix = await requestMercadoPagoPix(first.runtime, ctx.connection, {
    ...orderRequest(orderId, 4590),
    payerEmail: 'ana@gmail.com',
  });
  first.fake.assertDone();
  assert.ok(pix);
  assert.match(pix.code, /^000201/);
  assert.equal(pix.validFor, '30 minutos');
  const charge = ctx.row('SELECT * FROM charges WHERE subject_id=?', orderId);
  assert.equal(charge.provider_kind, 'pix');
  assert.equal(charge.provider_code, pix.code);
  assert.equal(charge.provider_ref, PIX_ORDER);
  assert.equal(charge.provider_url, null);
  assert.equal(Date.parse(String(charge.expires_at)), ctx.now + 30 * 60_000);

  const again = ctx.runtime([], ctx.now + 60_000);
  const reused = await requestMercadoPagoPix(again.runtime, ctx.connection, {
    ...orderRequest(orderId, 4590),
    payerEmail: 'ana@gmail.com',
  });
  again.fake.assertDone();
  assert.equal(reused?.code, pix.code);
  assert.equal(ctx.row('SELECT count(*) AS n FROM charges').n, 1);
});

test('Mercado Pago: Pix vencido cancela o pedido e avisa que o Pix venceu', async (t) => {
  const ctx = await setup(t);
  const orderId = ctx.addOrder(4590);
  const { runtime } = ctx.runtime([createPixCall]);
  await requestMercadoPagoPix(runtime, ctx.connection, {
    ...orderRequest(orderId, 4590),
    payerEmail: 'ana@gmail.com',
  });
  assert.deepEqual(await expireOnlinePayments(ctx.env, ctx.now + 33 * 60_000), { expired: 1 });
  assert.equal(ctx.row('SELECT status FROM orders WHERE id=?', orderId).status, 'canceled');
  const charge = ctx.row('SELECT * FROM charges WHERE subject_id=?', orderId);
  assert.equal(
    expiredNotice({ ...charge, subject_name: 'Pedido #1' } as never),
    'O Pix venceu e o pedido #1 foi cancelado. Se ainda quiser, é só me chamar que eu monto de novo.',
  );
});

test('Mercado Pago: aviso assinado relê a order, confirma a cobrança e manda o pedido para Novos', async (t) => {
  const ctx = await setup(t);
  const { orderId, chargeId } = await orderWithLink(ctx);
  const fake = stubGlobalFetch(t, [orderCall(ORDER, chargeId)]);

  const response = await deliver(ctx, await signedNotice(ORDER));
  assert.equal(response?.status, 200);
  assert.deepEqual(await response!.json(), { ok: true, result: 'recorded' });
  fake.assertDone();

  const order = ctx.row('SELECT * FROM orders WHERE id=?', orderId);
  assert.equal(order.status, 'new');
  assert.equal(order.payment_status, 'paid');
  const charge = ctx.row('SELECT * FROM charges WHERE id=?', chargeId);
  assert.equal(charge.status, 'confirmed');
  assert.equal(charge.proof_reference, 'mp:PAY01KS5AJX5CXZ6KF1P3DEMX83VY');
  assert.equal(ctx.row('SELECT status FROM integration_events').status, 'done');

  // O mesmo aviso de novo não grava nem trata outra vez.
  const repeated = await deliver(ctx, await signedNotice(ORDER));
  assert.deepEqual(await repeated!.json(), { ok: true, result: 'duplicate' });
  assert.equal(ctx.row('SELECT count(*) AS n FROM integration_events').n, 1);
});

test('Mercado Pago: conta ligada a dois negócios confirma pela ligação que consegue ler a order', async (t) => {
  const ctx = await setup(t);
  const { orderId, chargeId } = await orderWithLink(ctx);
  // Outro negócio com a mesma conta de vendedor, ligado antes e com acesso recusado.
  ctx.db.sqlite
    .prepare(`INSERT INTO tenants(id,name,preset_id) VALUES('t0','Loja','orders_menu')`)
    .run();
  ctx.db.sqlite.prepare(`UPDATE integration_connections SET id=id+10 WHERE tenant_id='t1'`).run();
  ctx.db.sqlite
    .prepare(
      `INSERT INTO integration_connections(id,tenant_id,provider,external_account_id,display_label,status,
        access_token_enc,refresh_token_enc,token_expires_at,created_at,updated_at)
       VALUES(1,'t0','mercadopago',?,'loja','connected',?,?,?,?,?)`,
    )
    .run(
      SELLER,
      await encryptSecret('acesso-de-outra-aplicacao', ctx.env),
      await encryptSecret('renovacao-falsa', ctx.env),
      ctx.now + 6 * 3600_000,
      ctx.now,
      ctx.now,
    );
  const fake = stubGlobalFetch(t, [
    {
      method: 'GET',
      url: `${MP}/v1/orders/${ORDER}`,
      respond: { status: 401, body: {} },
    },
    orderCall(ORDER, chargeId),
  ]);

  await deliver(ctx, await signedNotice(ORDER));
  fake.assertDone();
  assert.equal(fake.calls[1]!.headers.authorization?.endsWith(SELLER_ACCESS), true);
  assert.equal(ctx.row('SELECT status FROM integration_events').status, 'done');
  assert.equal(ctx.row('SELECT status FROM charges WHERE id=?', chargeId).status, 'confirmed');
  assert.equal(
    ctx.row('SELECT payment_status FROM orders WHERE id=?', orderId).payment_status,
    'paid',
  );
});

test('Mercado Pago: valor diferente não confirma nada e assinatura errada nem grava', async (t) => {
  const ctx = await setup(t);
  const { orderId, chargeId } = await orderWithLink(ctx);
  stubGlobalFetch(t, [orderCall(ORDER, chargeId, '1.00')]);
  await deliver(ctx, await signedNotice(ORDER));
  const event = ctx.row('SELECT * FROM integration_events');
  assert.equal(event.status, 'ignored');
  assert.equal(event.last_error_code, 'AMOUNT_MISMATCH');
  assert.equal(ctx.row('SELECT status FROM charges').status, 'pending');
  assert.equal(ctx.row('SELECT status FROM orders WHERE id=?', orderId).status, 'awaiting_payment');

  const forged = await deliver(
    ctx,
    await signedNotice('ORDTST01KS5AJ6HTK2HRQ3XJ3C2JCKP3', {
      key: 'chave-errada',
    }),
  );
  assert.equal(forged?.status, 401);
  const old = await deliver(
    ctx,
    await signedNotice('ORDTST01KS5AJ6HTK2HRQ3XJ3C2JCKP4', {
      ts: Date.now() - MP_SIGNATURE_MAX_AGE_MS - 60_000,
    }),
  );
  assert.equal(old?.status, 401);
  assert.equal(ctx.row('SELECT count(*) AS n FROM integration_events').n, 1);
});

test('Mercado Pago: link vencido cancela o pedido que esperava pagamento', async (t) => {
  const ctx = await setup(t);
  const { orderId } = await orderWithLink(ctx);
  // Dentro da folga de 2 minutos ainda não vence.
  assert.deepEqual(await expireOnlinePayments(ctx.env, ctx.now + 31 * 60_000), {
    expired: 0,
  });
  assert.deepEqual(await expireOnlinePayments(ctx.env, ctx.now + 33 * 60_000), {
    expired: 1,
  });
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
  const pix = await port.requestPix({ ...orderRequest('order-x', 1000), payerEmail: 'a@b.com' });
  assert.equal(pix?.code, SIMULATED_PIX_CODE);
  assert.equal(pix?.validFor, '30 minutos');
  assert.equal(port.validityMinutes('appointment'), 24 * 60);
  assert.equal(ctx.row('SELECT count(*) AS n FROM charges').n, 0);
  // Sem o Mercado Pago ligado, nem o simulador oferece link.
  ctx.db.sqlite.prepare(`UPDATE integration_connections SET status='disconnected'`).run();
  assert.equal(await simulatedOnlinePayment(ctx.env, { id: 't1' }), undefined);
});

test('Mercado Pago: itens que não somam o valor cobrado viram um item só com o nome do assunto', async (t) => {
  const ctx = await setup(t);
  const { runtime, fake } = ctx.runtime([createPixCall]);
  await createMercadoPagoPix(runtime, SELLER_ACCESS, {
    chargeId: 'charge-sinal',
    title: 'Sinal · Pedido #1',
    amountCents: 1000,
    payerEmail: 'ana@gmail.com',
    payerName: 'Ana',
    expiresAt: ctx.now + 30 * 60_000,
    details: { items: ORDER_ITEMS, categoryId: 'services' },
  });
  const sent = JSON.parse(fake.calls[0]!.body!);
  assert.deepEqual(sent.items, [
    {
      title: 'Sinal · Pedido #1',
      description: 'Sinal · Pedido #1',
      category_id: 'services',
      quantity: 1,
      unit_price: '10.00',
    },
  ]);
  assert.deepEqual(sent.payer, { email: 'ana@gmail.com', first_name: 'Ana' });
  assert.equal(sent.additional_info, undefined);
  assert.equal(fake.calls[0]!.headers['x-platform-id'], undefined);
});

test('Mercado Pago: nome na fatura sem acento, em maiúsculas e no tamanho aceito', () => {
  assert.equal(mercadoPagoStatementDescriptor('Barbearia São João & Filhos'), 'BARBEARIA SAO');
  assert.equal(mercadoPagoStatementDescriptor('  Pizzaria  '), 'PIZZARIA');
  assert.equal(mercadoPagoStatementDescriptor('***'), null);
  assert.equal(mercadoPagoCategory('order'), 'others');
  assert.equal(mercadoPagoCategory('appointment'), 'services');
  assert.equal(mercadoPagoCategory('quote'), 'services');
});

test('Mercado Pago: aviso de desvinculação vale para a conta, sem order', () => {
  assert.deepEqual(
    parseMercadoPagoNotice(
      { type: 'mp-connect', action: 'application.deauthorized', user_id: 12 },
      new URLSearchParams(),
    ),
    {
      eventId: 'mp-connect:12:application.deauthorized',
      kind: 'deauthorized',
      resourceId: '12',
      sellerId: '12',
    },
  );
  assert.equal(
    parseMercadoPagoNotice(
      { type: 'mp-connect', action: 'application.authorized', user_id: 12 },
      new URLSearchParams(),
    ),
    null,
    'autorização já é tratada no retorno do login',
  );
});

async function signedConnectNotice(action: string) {
  const ts = String(Math.floor(Date.now() / 1000));
  const requestId = `req-connect-${action}`;
  const v1 = await hmacSha256Hex(NOTICE_KEY, `request-id:${requestId};ts:${ts};`);
  return new Request('https://pazo.test/integrations/mercadopago/webhook', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-signature': `ts=${ts},v1=${v1}`,
      'x-request-id': requestId,
    },
    body: JSON.stringify({ type: 'mp-connect', action, user_id: Number(SELLER) }),
  });
}

test('Mercado Pago: vendedor que desvincula o Pazo vê o pedido de reconectar em Conexões', async (t) => {
  const ctx = await setup(t);
  const response = await deliver(ctx, await signedConnectNotice('application.deauthorized'));
  assert.equal(response?.status, 200);
  const connection = ctx.row(
    `SELECT status, access_token_enc, last_error_code FROM integration_connections WHERE id=?`,
    String(ctx.connection.id),
  );
  assert.equal(connection.status, 'needs_reconnect');
  assert.equal(connection.access_token_enc, null);
  assert.equal(connection.last_error_code, 'MP_DEAUTHORIZED');
  assert.equal(
    ctx.row(`SELECT count(*) AS n FROM integration_events`).n,
    0,
    'nada fica na fila de avisos',
  );
});

test('T27 • falha do aviso no número de origem e repetição do pagamento não recriam a cobrança', async (t) => {
  const ctx = await setup(t);
  const { db, env } = ctx;
  connectWhatsAppFixture(db.sqlite, 't1', {
    phone: '10001',
    waba: '8000',
    token: await encryptTenantTokenForEnv('primeiro', env),
  });
  connectWhatsAppFixture(db.sqlite, 't1', {
    phone: '10002',
    waba: '8000',
    generation: 4,
    token: await encryptTenantTokenForEnv('segundo', env),
  });
  const conversation = await ensureConversation(env.DB, 't1', 'whatsapp', '10001', '5511999887766');
  db.sqlite
    .prepare(
      "UPDATE conversations SET last_inbound_at=datetime('now') WHERE tenant_id='t1' AND id=?",
    )
    .run(conversation.id);
  const orderId = ctx.addOrder(4590);
  const { runtime, fake } = ctx.runtime([createOrderCall]);
  await requestMercadoPagoLink(runtime, ctx.connection, {
    ...orderRequest(orderId, 4590),
    conversationId: conversation.id,
  });
  fake.assertDone();
  const chargeId = String(ctx.row('SELECT id FROM charges WHERE subject_id=?', orderId).id);
  const sent: string[] = [];
  t.mock.method(whatsappTransport, 'sendText', async (_env: Env, id: string, token: string) => {
    sent.push(id + '/' + token);
    throw new Error('Falha simulada');
  });
  const reads = stubGlobalFetch(t, [orderCall(ORDER, chargeId)]);
  for (const result of ['recorded', 'duplicate']) {
    const response = await deliver(ctx, await signedNotice(ORDER));
    assert.deepEqual(await response!.json(), { ok: true, result });
  }
  reads.assertDone();
  assert.deepEqual(sent, ['10001/primeiro']);
  assert.equal(ctx.row("SELECT count(*) AS n FROM charges WHERE tenant_id='t1'").n, 1);
  assert.equal(ctx.row('SELECT status FROM charges WHERE id=?', chargeId).status, 'confirmed');
  assert.equal(
    ctx.row('SELECT payment_status FROM orders WHERE id=?', orderId).payment_status,
    'paid',
  );
});
