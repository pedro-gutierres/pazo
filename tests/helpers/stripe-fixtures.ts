import worker from '../../src/index';
import type { MockD1Database } from './d1-mock';
import type { Env } from '../../src/shared/types';
import { processStripeInbox } from '../../src/billing';
import { PLANS } from '../../src/billing/plans';
import { account, setup } from './account-fixtures';

export function catalogPrice(id: string) {
  const plan = id.includes('ultra') ? 'ultra' : 'pro',
    cycle = id.includes('yearly') ? 'yearly' : 'monthly';
  return {
    id,
    object: 'price',
    active: true,
    billing_scheme: 'per_unit',
    currency: 'brl',
    unit_amount: PLANS[plan][cycle],
    recurring: {
      interval: cycle === 'monthly' ? 'month' : 'year',
      interval_count: 1,
      trial_period_days: null,
    },
  };
}

export function configureBilling(env: Env) {
  Object.assign(env, {
    STRIPE_ENABLED: 'true',
    STRIPE_ENVIRONMENT: 'sandbox',
    STRIPE_TEST_ENTITLEMENTS: 'true',
    STRIPE_SECRET_KEY: 'sk_test_mock',
    STRIPE_WEBHOOK_SECRET: 'whsec_mock',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_mock',
    STRIPE_PRO_MONTHLY_PRICE_ID: 'price_pro_monthly',
    STRIPE_PRO_YEARLY_PRICE_ID: 'price_pro_yearly',
    STRIPE_ULTRA_MONTHLY_PRICE_ID: 'price_ultra_monthly',
    STRIPE_ULTRA_YEARLY_PRICE_ID: 'price_ultra_yearly',
  });
}

export async function signedEvent(
  env: Env,
  event: unknown,
  overrides: Record<string, string> = {},
  drain = true,
  ctx?: ExecutionContext,
) {
  const raw = JSON.stringify(event),
    timestamp = String(Math.floor(Date.now() / 1000));
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET!),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const bytes = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${timestamp}.${raw}`),
  );
  const signature = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join(
    '',
  );
  const response = await worker.fetch(
    new Request('https://pazo.test/api/webhooks/stripe', {
      method: 'POST',
      headers: { 'Stripe-Signature': `t=${timestamp},v1=${signature}`, ...overrides },
      body: raw,
    }),
    env,
    ctx,
  );
  if (drain && response.status === 200 && ((await response.clone().json()) as any).queued)
    await processStripeInbox(env);
  return response;
}

export async function billingIntent(db: MockD1Database, id: string) {
  const intent = crypto.randomUUID();
  await db
    .prepare(
      "INSERT INTO checkout_intents(id,tenant_id,billing_cycle,transaction_id,user_id,plan_tier,offer_id,price_id,expected_amount) SELECT ?1,id,'monthly','cs_test',owner_user_id,'pro','pro-v1','price_pro_monthly',19700 FROM tenants WHERE id=?2",
    )
    .bind(intent, id)
    .run();
  return intent;
}

export function subscriptionObject(id: string, intent: string, overrides: any = {}) {
  const start = Math.floor(Date.now() / 1000),
    end = start + 30 * 86400;
  return {
    id: 'sub_test',
    object: 'subscription',
    customer: 'cus_test',
    status: 'active',
    cancel_at_period_end: false,
    schedule: null,
    metadata: { tenant_id: id, checkout_intent: intent },
    current_period_start: start,
    current_period_end: end,
    items: {
      data: [
        {
          id: 'si_test',
          price: { id: 'price_pro_monthly' },
          quantity: 1,
          current_period_start: start,
          current_period_end: end,
        },
      ],
    },
    ...overrides,
  };
}

export function subscriptionEvent(id: string, intent: string, overrides: any = {}) {
  return {
    id: 'evt_' + crypto.randomUUID(),
    type: 'customer.subscription.updated',
    created: Math.floor(Date.now() / 1000),
    data: { object: subscriptionObject(id, intent, overrides) },
  };
}

export function mockStripeProof(id: string, intent: string) {
  const original = globalThis.fetch;
  const start = Math.floor(Date.now() / 1000),
    end = start + 30 * 86400;
  const state = {
    subscription: subscriptionObject(id, intent),
    invoices: [
      {
        id: 'in_test',
        object: 'invoice',
        status: 'paid',
        customer: 'cus_test',
        subscription: 'sub_test',
        currency: 'brl',
        amount_paid: 19700,
        period_start: start,
        period_end: end,
        lines: {
          data: [{ price: { id: 'price_pro_monthly' }, quantity: 1, period: { start, end } }],
        },
      },
    ] as any[],
    session: {
      id: 'cs_test',
      object: 'checkout.session',
      status: 'complete',
      payment_status: 'paid',
      customer: 'cus_test',
      subscription: 'sub_test',
      invoice: 'in_test',
      created: start,
      metadata: { tenant_id: id, checkout_intent: intent },
    },
    fail: false,
  };
  globalThis.fetch = async (input) => {
    if (state.fail) throw Error('Stripe unavailable');
    const url = String(input);
    if (url.includes('/v1/invoices?')) return Response.json({ data: state.invoices });
    if (url.includes('/v1/invoices/')) return Response.json(state.invoices[0]);
    if (url.includes('/v1/subscriptions/sub_test')) return Response.json(state.subscription);
    if (url.includes('/v1/checkout/sessions/cs_test')) return Response.json(state.session);
    throw Error('Unexpected Stripe request: ' + url);
  };
  return {
    state,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

export function completedPayment(id: string, intent: string) {
  return {
    id: 'evt_' + crypto.randomUUID(),
    type: 'invoice.paid',
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: 'in_test',
        object: 'invoice',
        status: 'paid',
        customer: 'cus_test',
        subscription: 'sub_test',
        metadata: { tenant_id: id, checkout_intent: intent },
      },
    },
  };
}

export async function paidBillingFixture(
  tier: 'pro' | 'ultra' = 'pro',
  cycle: 'monthly' | 'yearly' = 'monthly',
) {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const startSec = Math.floor((Date.now() - 86400000) / 1000),
    endSec = Math.floor((Date.now() + 86400000 * 15) / 1000);
  const start = new Date(startSec * 1000).toISOString(),
    end = new Date(endSec * 1000).toISOString(),
    price = `price_${tier}_${cycle}`;
  await db
    .prepare(
      "UPDATE users SET plan_tier=?2,commercial_status='active',stripe_customer_id='cus_test',stripe_subscription_id='sub_test',billing_status='active',subscription_starts_at=?3,subscription_ends_at=?4,billing_cycle=?5,plan_price_id=?6 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id, tier, start, end, cycle, price)
    .run();
  const state = {
    subscription: subscriptionObject(user.id, intent, {
      current_period_start: startSec,
      current_period_end: endSec,
      items: {
        data: [
          {
            id: 'si_test',
            price: { id: price },
            quantity: 1,
            current_period_start: startSec,
            current_period_end: endSec,
          },
        ],
      },
    }),
    schedule: null as any,
    invoice: {
      id: 'in_test',
      object: 'invoice',
      status: 'paid',
      customer: 'cus_test',
      subscription: 'sub_test',
      payment_intent: 'pi_test',
      currency: 'brl',
      amount_paid: PLANS[tier][cycle],
      period_start: startSec,
      period_end: endSec,
      lines: {
        data: [{ price: { id: price }, quantity: 1, period: { start: startSec, end: endSec } }],
      },
    },
    failSchedule: false,
    failCancel: false,
    calls: [] as {
      url: string;
      body: URLSearchParams | null;
      method: string;
    }[],
  };
  const original = fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input),
      method = init?.method || 'GET';
    const body = init?.body ? new URLSearchParams(String(init.body)) : null;
    state.calls.push({ url, body, method });
    if (url.includes('/v1/prices/')) return Response.json(catalogPrice(url.split('/').at(-1)!));
    if (url.endsWith('/v1/subscription_schedules') && method === 'POST') {
      if (state.failSchedule) throw new Error('Timeout after schedule create');
      state.schedule = {
        id: 'sub_sched_test',
        status: 'active',
        phases: [
          {
            items: [{ price: state.subscription.items.data[0].price.id, quantity: 1 }],
            start_date: startSec,
            end_date: endSec,
          },
        ],
      };
      state.subscription.schedule = state.schedule;
      return Response.json(state.schedule);
    }
    if (url.endsWith('/v1/subscription_schedules/sub_sched_test') && method === 'POST') {
      if (state.failSchedule) throw new Error('Timeout after schedule update');
      const nextPrice = body!.get('phases[1][items][0][price]')!;
      state.schedule = {
        id: 'sub_sched_test',
        status: 'active',
        phases: [
          {
            items: [{ price: body!.get('phases[0][items][0][price]')!, quantity: 1 }],
            start_date: startSec,
            end_date: endSec,
          },
          { items: [{ price: nextPrice, quantity: 1 }], iterations: 1 },
        ],
      };
      state.subscription.schedule = state.schedule;
      return Response.json(state.schedule);
    }
    if (url.endsWith('/v1/subscription_schedules/sub_sched_test/release') && method === 'POST') {
      if (state.failCancel) throw new Error('Timeout releasing schedule');
      state.schedule = null;
      state.subscription.schedule = null;
      return Response.json({ id: 'sub_sched_test', status: 'released' });
    }
    if (url.endsWith('/v1/subscription_schedules/sub_sched_test') && method === 'GET') {
      return Response.json(state.schedule || { id: 'sub_sched_test', status: 'released' });
    }
    if (url.includes('/v1/subscriptions/sub_test') && method === 'POST') {
      if (body?.get('cancel_at_period_end') === 'true')
        state.subscription.cancel_at_period_end = true;
      if (body?.get('cancel_at_period_end') === 'false')
        state.subscription.cancel_at_period_end = false;
      if (body?.get('items[0][price]'))
        state.subscription.items = {
          data: [
            {
              id: 'si_test',
              price: { id: body.get('items[0][price]')! },
              quantity: 1,
              current_period_start: startSec,
              current_period_end: endSec,
            },
          ],
        };
      if (body?.get('default_payment_method'))
        state.subscription.default_payment_method = body.get('default_payment_method');
      return Response.json(state.subscription);
    }
    if (url.includes('/v1/subscriptions/sub_test')) return Response.json(state.subscription);
    if (url.includes('/v1/charges/'))
      return Response.json({ id: 'ch_test', invoice: state.invoice.id });
    if (url.includes('/v1/invoices?')) return Response.json({ data: [state.invoice] });
    if (url.includes('/v1/invoices/' + state.invoice.id)) return Response.json(state.invoice);
    throw new Error('Unexpected test URL ' + url);
  };
  return {
    db,
    env,
    user,
    intent,
    state,
    end,
    start,
    startSec,
    endSec,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}
