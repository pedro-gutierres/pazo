import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../src/index';
import { loadCommercialAccess } from '../../src/app/workspace/workspace-readiness';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import {
  verifyStripeSignature,
  inspectStripeSignature,
  processStripeInbox,
} from '../../src/billing';
import { effectivePlan } from '../../src/billing/plans';
import { account, api, setup } from '../helpers/account-fixtures';
import {
  billingIntent,
  completedPayment,
  configureBilling,
  mockStripeProof,
  paidBillingFixture,
  signedEvent,
  subscriptionEvent,
} from '../helpers/stripe-fixtures';

test('Webhook rejeita assinatura falsa, alteração do corpo e timestamp antigo', async () => {
  const { env } = setup();
  configureBilling(env);
  assert.equal(
    await verifyStripeSignature('{}', 't=1,v1=' + 'a'.repeat(64), env.STRIPE_WEBHOOK_SECRET!),
    false,
  );
  assert.equal(
    (
      await signedEvent(
        env,
        { type: 'customer.subscription.updated' },
        { 'Stripe-Signature': 't=1,v1=' + 'a'.repeat(64) },
      )
    ).status,
    401,
  );
  assert.equal(
    (await api(env, '/api/webhooks/stripe', '', { type: 'customer.subscription.updated' })).status,
    401,
  );
});

test('Webhook reconhecido ativa vigência sem ligar atendimento despreparado; duplicados e eventos antigos são ignorados', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id),
    event = subscriptionEvent(user.id, intent);
  const proof = mockStripeProof(user.id, intent);
  try {
    assert.equal((await signedEvent(env, event)).status, 200);
    assert.equal((await signedEvent(env, event)).status, 200);
    let tenant = (await getTenantById(env.DB, user.id))!;
    assert.equal(tenant.commercial_status, 'active');
    assert.equal(tenant.whatsapp?.ai_enabled ?? 0, 0);
    assert.equal((await loadCommercialAccess(env.DB, tenant, 'whatsapp')).can_operate, false);
    const stale = {
      ...subscriptionEvent(user.id, intent, { status: 'canceled' }),
      created: Math.floor((Date.now() - 3600000) / 1000),
    };
    assert.equal((await signedEvent(env, stale)).status, 200);
    tenant = (await getTenantById(env.DB, user.id))!;
    assert.equal(tenant.commercial_status, 'active');
    assert.equal((await db.prepare('SELECT count(*) AS n FROM billing_events').first<any>()).n, 2);
  } finally {
    proof.restore();
  }
});

test('Cancelamento mantém acesso ao período capturado até sua validade', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const event = subscriptionEvent(user.id, intent, { cancel_at_period_end: true });
  const proof = mockStripeProof(user.id, intent);
  try {
    await signedEvent(env, event);
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'active');
    assert.ok((await getTenantById(env.DB, user.id))!.renewal_canceled_at);
    const canceled = {
      ...subscriptionEvent(user.id, intent, {
        status: 'canceled',
        current_period_end: null,
        items: { data: [{ id: 'si_test', price: { id: 'price_pro_monthly' }, quantity: 1 }] },
      }),
      created: Math.floor(Date.now() / 1000) + 1,
    };
    await signedEvent(env, canceled);
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'active');
  } finally {
    proof.restore();
  }
});

test('Assinatura ainda pendente de fatura paga não libera período; invoice.paid confirma pela API', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const proof = mockStripeProof(user.id, intent);
  const receipt = proof.state.invoices[0];
  proof.state.invoices = [];
  try {
    const initial = subscriptionEvent(user.id, intent);
    assert.equal((await signedEvent(env, initial)).status, 200);
    let tenant = (await getTenantById(env.DB, user.id))!;
    assert.equal(tenant.commercial_status, 'free');
    assert.equal(tenant.subscription_ends_at, null);
    assert.equal(tenant.stripe_subscription_id, 'sub_test');
    const completed = { ...completedPayment(user.id, intent), created: initial.created };
    assert.equal(
      (await signedEvent(env, completed)).status,
      200,
      'Receipt is durable even while the invoice API is not ready',
    );
    assert.equal(
      (
        await db
          .prepare('SELECT status FROM stripe_webhook_inbox WHERE event_id=?1')
          .bind(completed.id)
          .first<any>()
      ).status,
      'pending',
    );
    proof.state.invoices = [receipt];
    await processStripeInbox(env, Date.now() + 61000);
    assert.equal((await signedEvent(env, completed)).status, 200);
    assert.equal((await signedEvent(env, completed)).status, 200);
    tenant = (await getTenantById(env.DB, user.id))!;
    assert.equal(tenant.commercial_status, 'active');
    assert.equal(tenant.subscription_ends_at, new Date(receipt.period_end * 1000).toISOString());
    assert.equal(tenant.whatsapp?.ai_enabled ?? 0, 0);
    assert.equal((await db.prepare('SELECT count(*) AS n FROM billing_events').first<any>()).n, 2);
  } finally {
    proof.restore();
  }
});

test('Confirmação de pagamento pode chegar antes da assinatura sem depender da ordem dos webhooks', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const proof = mockStripeProof(user.id, intent);
  try {
    const completed = completedPayment(user.id, intent);
    assert.equal((await signedEvent(env, completed)).status, 200);
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'active');
    const stale = {
      ...subscriptionEvent(user.id, intent, { status: 'paused' }),
      created: Math.floor((Date.now() - 60000) / 1000),
    };
    assert.equal((await signedEvent(env, stale)).status, 200);
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'active');
  } finally {
    proof.restore();
  }
});

test('Renovação pendente não estende a vigência sem captura, e falha da API mantém o evento para reenvio', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const proof = mockStripeProof(user.id, intent);
  try {
    const expiredSec = Math.floor((Date.now() - 1000) / 1000);
    proof.state.invoices[0].period_start = expiredSec - 30 * 86400;
    proof.state.invoices[0].period_end = expiredSec;
    proof.state.invoices[0].lines.data[0].period = {
      start: expiredSec - 30 * 86400,
      end: expiredSec,
    };
    assert.equal((await signedEvent(env, subscriptionEvent(user.id, intent))).status, 200);
    const tenant = (await getTenantById(env.DB, user.id))!;
    assert.notEqual(tenant.commercial_status, 'active');
    assert.equal(tenant.subscription_ends_at, new Date(expiredSec * 1000).toISOString());
    assert.equal((await loadCommercialAccess(env.DB, tenant, 'whatsapp')).can_operate, false);
    const count = (await db.prepare('SELECT count(*) AS n FROM billing_events').first<any>()).n;
    proof.state.fail = true;
    assert.equal((await signedEvent(env, subscriptionEvent(user.id, intent))).status, 200);
    assert.equal(
      (await db.prepare('SELECT count(*) AS n FROM billing_events').first<any>()).n,
      count,
    );
  } finally {
    proof.restore();
  }
});

test('Confirmação atrasada não reativa uma assinatura que já foi cancelada', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const proof = mockStripeProof(user.id, intent);
  try {
    const canceled = {
      ...subscriptionEvent(user.id, intent, {
        status: 'canceled',
        current_period_end: null,
        items: { data: [{ id: 'si_test', price: { id: 'price_pro_monthly' }, quantity: 1 }] },
      }),
      created: Math.floor(Date.now() / 1000) + 1,
    };
    assert.equal((await signedEvent(env, canceled)).status, 200);
    assert.equal((await signedEvent(env, completedPayment(user.id, intent))).status, 200);
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'ended');
  } finally {
    proof.restore();
  }
});

test('Comprovante de outro cliente, contratação, preço ou quantidade não concede acesso pago', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const proof = mockStripeProof(user.id, intent);
  const receipt = proof.state.invoices[0];
  try {
    for (const patch of [
      { customer: 'cus_other' },
      { subscription: 'sub_other' },
      { currency: 'usd' },
      {
        lines: {
          data: [
            { price: { id: 'price_other' }, quantity: 1, period: receipt.lines.data[0].period },
          ],
        },
      },
      {
        lines: {
          data: [
            {
              price: { id: 'price_pro_monthly' },
              quantity: 2,
              period: receipt.lines.data[0].period,
            },
          ],
        },
      },
    ]) {
      proof.state.invoices = [{ ...receipt, ...patch }];
      assert.equal((await signedEvent(env, subscriptionEvent(user.id, intent))).status, 200);
      const tenant = (await getTenantById(env.DB, user.id))!;
      assert.equal(tenant.commercial_status, 'free');
      assert.equal(tenant.subscription_ends_at, null);
    }
  } finally {
    proof.restore();
  }
});

test('Webhook não aceita trocar negócio nem preço pelo metadata', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const a = await account(env),
    b = await account(env);
  const intent = await billingIntent(db, a.id);
  assert.equal((await signedEvent(env, subscriptionEvent(b.id, intent))).status, 409);
  assert.equal(
    (
      await signedEvent(
        env,
        subscriptionEvent(a.id, intent, {
          items: { data: [{ id: 'si_test', price: { id: 'price_other' }, quantity: 1 }] },
        }),
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await db
        .prepare("SELECT count(*) AS n FROM stripe_webhook_inbox WHERE status='rejected'")
        .first<any>()
    ).n,
    1,
  );
  assert.equal((await getTenantById(env.DB, a.id))!.commercial_status, 'free');
  assert.equal((await getTenantById(env.DB, b.id))!.commercial_status, 'free');
});

test('Signature diagnostics preserve the exact tolerance window without exposing secrets', async () => {
  const raw = '{"id":"evt_test"}',
    secret = 'whsec_fixture',
    now = 1700000000000;
  const sign = async (timestamp: number) => {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const bytes = await crypto.subtle.sign(
      'HMAC',
      key,
      new TextEncoder().encode(`${timestamp}.${raw}`),
    );
    return (
      't=' +
      timestamp +
      ',v1=' +
      Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
    );
  };
  assert.deepEqual(await inspectStripeSignature(raw, null, secret, now), {
    valid: false,
    reason: 'missing_header',
  });
  assert.equal(
    ((await inspectStripeSignature(raw, 't=invalid,v1=bad', secret, now)) as any).reason,
    'malformed_header',
  );
  for (const seconds of [-300, 0, 300])
    assert.equal(
      await verifyStripeSignature(raw, await sign(now / 1000 + seconds), secret, now),
      true,
    );
  for (const seconds of [-301, 301])
    assert.equal(
      ((await inspectStripeSignature(raw, await sign(now / 1000 + seconds), secret, now)) as any)
        .reason,
      'timestamp_outside_tolerance',
    );
  assert.equal(
    await verifyStripeSignature(raw, await sign(now / 1000 - 300), secret, now + 1000),
    false,
  );
  assert.equal(
    ((await inspectStripeSignature(raw + ' ', await sign(now / 1000), secret, now)) as any).reason,
    'hmac_mismatch',
  );
});

test('Webhook acknowledges durable receipt without calling Stripe and duplicate deliveries are idempotent', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const event = subscriptionEvent(user.id, intent);
  (event.data.object as any).customer_email = 'private@example.test';
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw new Error('Must not call Stripe at receipt time');
  };
  try {
    for (let n = 0; n < 2; n++)
      assert.equal((await signedEvent(env, event, {}, false)).status, 200);
    assert.equal(calls, 0);
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'free');
    assert.equal(
      (await db.prepare('SELECT count(*) AS n FROM stripe_webhook_inbox').first<any>()).n,
      1,
    );
    const queued = await db.prepare('SELECT status FROM stripe_webhook_inbox').first<any>();
    assert.equal(queued.status, 'pending');
    await processStripeInbox(env);
    assert.ok(calls > 0);
    assert.equal(
      (await db.prepare('SELECT status FROM stripe_webhook_inbox').first<any>()).status,
      'pending',
    );
  } finally {
    globalThis.fetch = original;
  }
  const proof = mockStripeProof(user.id, intent);
  try {
    await processStripeInbox({ ...env }, Date.now() + 61000);
    assert.equal(
      (await db.prepare('SELECT status FROM stripe_webhook_inbox').first<any>()).status,
      'completed',
    );
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'active');
    await processStripeInbox(env, Date.now() + 7200000);
    assert.equal((await db.prepare('SELECT count(*) AS n FROM billing_events').first<any>()).n, 1);
  } finally {
    proof.restore();
  }
});

test('Failed durable write is not acknowledged; Stripe can retry delivery', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const broken = {
    ...env,
    DB: {
      prepare(sql: string) {
        if (sql.includes('INSERT INTO stripe_webhook_inbox')) throw new Error('fixture outage');
        return db.prepare(sql);
      },
    },
  } as any;
  assert.equal(
    (await signedEvent(broken, subscriptionEvent(user.id, intent), {}, false)).status,
    503,
  );
  assert.equal(
    (await db.prepare('SELECT count(*) AS n FROM stripe_webhook_inbox').first<any>()).n,
    0,
  );
});

test('Concurrent consumers and expired leases do not apply a notification twice', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id),
    event = subscriptionEvent(user.id, intent);
  await signedEvent(env, event, {}, false);
  await db
    .prepare(
      "UPDATE stripe_webhook_inbox SET status='processing',lease_token='terminated-worker',lease_until=?1",
    )
    .bind(Date.now() + 120000)
    .run();
  assert.equal((await processStripeInbox(env)).processed, 0);
  const proof = mockStripeProof(user.id, intent);
  try {
    const now = Date.now() + 121000;
    await Promise.all([processStripeInbox(env, now), processStripeInbox(env, now)]);
    const job = await db.prepare('SELECT status,attempts FROM stripe_webhook_inbox').first<any>();
    assert.equal(job.status, 'completed');
    assert.equal(job.attempts, 1);
    assert.equal((await db.prepare('SELECT count(*) AS n FROM billing_events').first<any>()).n, 1);
    const before = (await getTenantById(env.DB, user.id))!.commercial_status;
    const next = subscriptionEvent(user.id, intent, { status: 'paused' });
    await signedEvent(env, next, {}, false);
    await worker.scheduled({ cron: '* * * * *', scheduledTime: Date.now() } as any, {
      ...env,
      STRIPE_ENVIRONMENT: 'sandbox',
      STRIPE_TEST_ENTITLEMENTS: 'false',
    });
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, before);
    await worker.scheduled({ cron: '* * * * *', scheduledTime: Date.now() } as any, env);
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'active');
  } finally {
    proof.restore();
  }
});

test('Billing cron recovers the inbox and a rejected notification can be replayed after correction', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const event = subscriptionEvent(user.id, intent, {
    status: 'paused',
    items: { data: [{ id: 'si_test', price: { id: 'price_corrected' }, quantity: 1 }] },
  });
  await signedEvent(env, event, {}, false);
  await worker.scheduled({ cron: '* * * * *', scheduledTime: Date.now() } as any, env);
  assert.equal(
    (await db.prepare('SELECT status FROM stripe_webhook_inbox').first<any>()).status,
    'rejected',
  );
  env.STRIPE_PRO_MONTHLY_PRICE_ID = 'price_corrected';
  await db
    .prepare("UPDATE checkout_intents SET price_id='price_corrected' WHERE id=?1")
    .bind(intent)
    .run();
  await signedEvent(env, event, {}, false);
  assert.equal(
    (await db.prepare('SELECT status FROM stripe_webhook_inbox').first<any>()).status,
    'pending',
  );
  await worker.scheduled({ cron: '* * * * *', scheduledTime: Date.now() } as any, env);
  assert.equal(
    (await db.prepare('SELECT status FROM stripe_webhook_inbox').first<any>()).status,
    'completed',
  );
  assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'ended');
});

test('Sandbox starts processing a captured payment when its verified webhook arrives', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const tasks: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(task: Promise<unknown>) {
      tasks.push(task);
    },
  } as ExecutionContext;
  const proof = mockStripeProof(user.id, intent);
  try {
    const event = completedPayment(user.id, intent);
    assert.equal((await signedEvent(env, event, {}, false, ctx)).status, 200);
    assert.equal(tasks.length, 1);
    await Promise.all(tasks);
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'active');
    assert.equal(
      (
        await db
          .prepare('SELECT status FROM stripe_webhook_inbox WHERE event_id=?1')
          .bind(event.id)
          .first<any>()
      ).status,
      'completed',
    );
  } finally {
    proof.restore();
  }
});

test('Chargeback, reversão e reembolso integral preservam o histórico e só afetam o período vinculado', async () => {
  const f = await paidBillingFixture();
  try {
    await signedEvent(f.env, completedPayment(f.user.id, f.intent));
    assert.equal((await getTenantById(f.env.DB, f.user.id))!.paid_transaction_id, 'in_test');
    const refundEvent = (refunded: number, delta: number) => ({
      id: 'evt_' + crypto.randomUUID(),
      type: 'charge.refunded',
      created: Math.floor((Date.now() + delta) / 1000),
      data: {
        object: {
          id: 'ch_test',
          object: 'charge',
          customer: 'cus_test',
          invoice: 'in_test',
          amount: 19700,
          amount_refunded: refunded,
          refunds: { data: [{ id: 're_' + refunded + '_' + delta }] },
        },
      },
    });
    const disputeEvent = (status: string, delta: number, disputeId = 'dp_test') => ({
      id: 'evt_' + crypto.randomUUID(),
      type: 'charge.dispute.updated',
      created: Math.floor((Date.now() + delta) / 1000),
      data: {
        object: {
          id: disputeId,
          object: 'dispute',
          charge: 'ch_test',
          payment_intent: 'pi_test',
          status,
        },
      },
    });
    await signedEvent(f.env, refundEvent(5000, 0));
    assert.equal(effectivePlan((await getTenantById(f.env.DB, f.user.id))!), 'pro');
    assert.equal(
      (await f.db.prepare('SELECT reason FROM billing_reviews').first<any>()).reason,
      'partial_refund',
    );
    await signedEvent(f.env, disputeEvent('won', 3000, 'dp_1'));
    await signedEvent(f.env, disputeEvent('needs_response', 2000, 'dp_1'));
    assert.equal(effectivePlan((await getTenantById(f.env.DB, f.user.id))!), 'pro');
    await signedEvent(f.env, disputeEvent('lost', 4000, 'dp_1'));
    assert.equal(effectivePlan((await getTenantById(f.env.DB, f.user.id))!), 'free');
    await signedEvent(f.env, disputeEvent('won', 5000, 'dp_1'));
    assert.equal(effectivePlan((await getTenantById(f.env.DB, f.user.id))!), 'pro');
    await signedEvent(f.env, refundEvent(19700, 6000));
    assert.equal(effectivePlan((await getTenantById(f.env.DB, f.user.id))!), 'free');
    assert.equal(
      (await f.db.prepare('SELECT COUNT(*) AS n FROM billing_payments').first<any>()).n,
      1,
    );
  } finally {
    f.restore();
  }
});
