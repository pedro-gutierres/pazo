import test from 'node:test';
import assert from 'node:assert/strict';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { createAppointment } from '../../src/agenda';
import { processStripeInbox } from '../../src/billing';
import { PLANS } from '../../src/billing/plans';
import { account, api, ready, setup } from '../helpers/account-fixtures';
import { paidBillingFixture, signedEvent, subscriptionEvent } from '../helpers/stripe-fixtures';

test('Trocar de plano mantém todos os profissionais e permite novas consultas', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  await db
    .prepare(
      "UPDATE users SET plan_tier='ultra',subscription_ends_at=?2 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id, new Date(Date.now() + 86400000).toISOString())
    .run();
  for (const name of ['Segundo', 'Terceiro'])
    assert.equal(
      (
        await api(env, '/api/professionals', user.cookie, {
          name,
          workingDays: [0, 1, 2, 3, 4, 5, 6],
        })
      ).status,
      200,
    );
  const all = await db
    .prepare('SELECT * FROM business_people WHERE tenant_id=?1 ORDER BY id')
    .bind(user.id)
    .all<any>();
  const third = all.results[2];
  assert.equal(
    (
      await createAppointment(
        env.DB,
        user.id,
        '5511',
        'Paciente',
        'Avaliação',
        '2030-01-01 10:00',
        'scheduled',
        null,
        '30 min',
        third.id,
        third.name,
      )
    ).success,
    true,
  );
  await db
    .prepare(
      "UPDATE users SET plan_tier='pro' WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id)
    .run();
  assert.equal(
    ((await api(env, '/api/professionals?active_only=1', user.cookie).then((r) => r.json())) as any)
      .professionals.length,
    3,
  );
  assert.equal(
    ((await api(env, '/api/professionals', user.cookie).then((r) => r.json())) as any).professionals
      .length,
    3,
  );
  assert.equal(
    (
      await createAppointment(
        env.DB,
        user.id,
        '5522',
        'Outra pessoa',
        'Avaliação',
        '2030-01-01 11:00',
        'scheduled',
        null,
        '30 min',
        third.id,
        third.name,
      )
    ).success,
    true,
  );
  assert.equal(
    (
      await db
        .prepare('SELECT COUNT(*) AS n FROM appointments WHERE tenant_id=?1')
        .bind(user.id)
        .first<any>()
    ).n,
    2,
  );
  await db
    .prepare(
      "UPDATE users SET plan_tier='free' WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id)
    .run();
  assert.equal((await api(env, '/api/professionals', user.cookie, { name: 'Quarto' })).status, 200);
  assert.equal(
    ((await api(env, '/api/professionals?active_only=1', user.cookie).then((r) => r.json())) as any)
      .professionals.length,
    4,
  );
  assert.equal(
    (
      await db
        .prepare('SELECT COUNT(*) AS n FROM plan_offers WHERE professionals IS NOT NULL')
        .first<any>()
    ).n,
    0,
  );
});

test('Upgrade, downgrade e mensal/anual começam no próximo período via Subscription Schedules, sem cobrança imediata', async () => {
  for (const [from, to, cycle] of [
    ['pro', 'ultra', 'monthly'],
    ['ultra', 'pro', 'monthly'],
    ['pro', 'ultra', 'yearly'],
  ] as const) {
    const f = await paidBillingFixture(from);
    try {
      const choice = { plan: to, cycle };
      const summary = (await api(f.env, '/api/billing/preview', f.user.cookie, choice).then((r) =>
        r.json(),
      )) as any;
      assert.equal(summary.scheduled, true);
      assert.equal(summary.effective_at, f.end);
      assert.equal(summary.amount, PLANS[to][cycle]);
      assert.equal(
        (
          await api(f.env, '/api/billing/checkout', f.user.cookie, {
            ...choice,
            fingerprint: 'altered',
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await api(f.env, '/api/billing/checkout', f.user.cookie, {
            ...choice,
            fingerprint: summary.fingerprint,
          })
        ).status,
        200,
      );
      const schedCall = f.state.calls.find(
        (c) => c.method === 'POST' && c.url.endsWith('/v1/subscription_schedules/sub_sched_test'),
      )!;
      assert.equal(schedCall.body!.get('phases[0][proration_behavior]'), 'none');
      assert.equal(schedCall.body!.get('phases[1][proration_behavior]'), 'none');
      assert.equal(schedCall.body!.get('phases[1][items][0][price]'), `price_${to}_${cycle}`);
      let tenant = (await getTenantById(f.env.DB, f.user.id))!;
      assert.equal(tenant.plan_tier, from);
      assert.equal(tenant.subscription_ends_at, f.end);
      await signedEvent(
        f.env,
        subscriptionEvent(f.user.id, f.intent, {
          current_period_start: f.startSec,
          current_period_end: f.endSec,
          items: f.state.subscription.items,
        }),
      );
      tenant = (await getTenantById(f.env.DB, f.user.id))!;
      assert.equal(tenant.plan_tier, from);
      const pending = await f.db
        .prepare("SELECT * FROM plan_changes WHERE tenant_id=?1 AND status='applied'")
        .bind(f.user.id)
        .first<any>();
      assert.equal(pending.plan_tier, to);
      assert.equal(pending.stripe_schedule_id, 'sub_sched_test');
      const before = Date.now;
      Date.now = () => Date.parse(f.end) + 1000;
      try {
        const nextEndSec = f.endSec + 30 * 86400;
        f.state.subscription.current_period_start = f.endSec;
        f.state.subscription.current_period_end = nextEndSec;
        f.state.subscription.items = {
          data: [
            {
              id: 'si_test',
              price: { id: `price_${to}_${cycle}` },
              quantity: 1,
              current_period_start: f.endSec,
              current_period_end: nextEndSec,
            },
          ],
        };
        f.state.invoice = {
          id: 'in_renewal',
          object: 'invoice',
          status: 'paid',
          customer: 'cus_test',
          subscription: 'sub_test',
          currency: 'brl',
          amount_paid: PLANS[to][cycle],
          period_start: f.endSec,
          period_end: nextEndSec,
          lines: {
            data: [
              {
                price: { id: `price_${to}_${cycle}` },
                quantity: 1,
                period: { start: f.endSec, end: nextEndSec },
              },
            ],
          },
        };
        await signedEvent(f.env, {
          id: 'evt_' + crypto.randomUUID(),
          type: 'invoice.paid',
          created: Math.floor(Date.now() / 1000),
          data: {
            object: {
              id: 'in_renewal',
              object: 'invoice',
              status: 'paid',
              customer: 'cus_test',
              subscription: 'sub_test',
              metadata: { tenant_id: f.user.id, checkout_intent: f.intent },
            },
          },
        });
        tenant = (await getTenantById(f.env.DB, f.user.id))!;
        assert.equal(tenant.plan_tier, to);
        assert.equal(tenant.billing_cycle, cycle);
        assert.equal(
          (
            await f.db
              .prepare('SELECT status FROM plan_changes WHERE id=?1')
              .bind(pending.id)
              .first<any>()
          ).status,
          'completed',
        );
      } finally {
        Date.now = before;
      }
    } finally {
      f.restore();
    }
  }
});

test('Desfazer troca libera o Subscription Schedule e preserva o preço atual', async () => {
  const f = await paidBillingFixture();
  try {
    const choice = { plan: 'ultra', cycle: 'monthly' };
    const summary = (await api(f.env, '/api/billing/preview', f.user.cookie, choice).then((r) =>
      r.json(),
    )) as any;
    assert.equal(
      (
        await api(f.env, '/api/billing/checkout', f.user.cookie, {
          ...choice,
          fingerprint: summary.fingerprint,
        })
      ).status,
      200,
    );
    assert.ok(f.state.schedule);
    assert.equal((await api(f.env, '/api/billing/undo-change', f.user.cookie, {})).status, 200);
    assert.equal(f.state.schedule, null);
    assert.equal(f.state.subscription.items.data[0].price.id, 'price_pro_monthly');
    assert.equal(
      (await f.db.prepare('SELECT status FROM plan_changes').first<any>()).status,
      'superseded',
    );
  } finally {
    f.restore();
  }
});

test('Atualização de cartão in-app usa SetupIntent e vincula método padrão ao Customer e à assinatura', async () => {
  const f = await paidBillingFixture();
  const other = await account(f.env);
  const mockFetch = globalThis.fetch;
  let customerUpdated = '',
    subUpdated = '';
  globalThis.fetch = async (input, init) => {
    const url = String(input),
      method = init?.method || 'GET';
    if (url.endsWith('/v1/setup_intents') && method === 'POST') {
      const form = new URLSearchParams(String(init?.body || ''));
      assert.equal(form.get('customer'), 'cus_test');
      assert.equal(form.get('usage'), 'off_session');
      return Response.json({ id: 'seti_test_1', client_secret: 'seti_secret_1' });
    }
    if (url.endsWith('/v1/setup_intents/seti_test_1') && method === 'GET') {
      return Response.json({
        id: 'seti_test_1',
        status: 'succeeded',
        customer: 'cus_test',
        payment_method: 'pm_new_123',
      });
    }
    if (url.endsWith('/v1/customers/cus_test') && method === 'POST') {
      customerUpdated =
        new URLSearchParams(String(init?.body || '')).get(
          'invoice_settings[default_payment_method]',
        ) || '';
      return Response.json({ id: 'cus_test' });
    }
    if (url.endsWith('/v1/subscriptions/sub_test') && method === 'POST') {
      subUpdated =
        new URLSearchParams(String(init?.body || '')).get('default_payment_method') || '';
      return Response.json(f.state.subscription);
    }
    return mockFetch(input, init);
  };
  try {
    assert.equal((await api(f.env, '/api/billing/payment-method', other.cookie, {})).status, 404);
    const created = await api(f.env, '/api/billing/payment-method', f.user.cookie, {});
    assert.equal(created.status, 200);
    assert.equal(((await created.json()) as any).clientSecret, 'seti_secret_1');
    const confirmed = await api(f.env, '/api/billing/payment-method/confirm', f.user.cookie, {
      setup_intent_id: 'seti_test_1',
    });
    assert.equal(confirmed.status, 200);
    assert.equal(customerUpdated, 'pm_new_123');
    assert.equal(subUpdated, 'pm_new_123');
  } finally {
    f.restore();
  }
});

test('A scheduled cancellation explains the prerequisite without restoring renewal during preview', async () => {
  const f = await paidBillingFixture();
  try {
    f.state.subscription.cancel_at_period_end = true;
    const response = await api(f.env, '/api/billing/preview', f.user.cookie, {
      plan: 'ultra',
      cycle: 'monthly',
    });
    assert.equal(response.status, 409);
    assert.equal(((await response.json()) as any).code, 'RENEWAL_DISABLED');
    assert.ok(f.state.calls.every((call) => call.method === 'GET'));
  } finally {
    f.restore();
  }
});

test('Timeout ao criar schedule deixa troca preparada e é recuperado pelo cron', async () => {
  const f = await paidBillingFixture();
  try {
    const choice = { plan: 'ultra', cycle: 'monthly' };
    const summary = (await api(f.env, '/api/billing/preview', f.user.cookie, choice).then((r) =>
      r.json(),
    )) as any;
    f.state.failSchedule = true;
    assert.equal(
      (
        await api(f.env, '/api/billing/checkout', f.user.cookie, {
          ...choice,
          fingerprint: summary.fingerprint,
        })
      ).status,
      409,
    );
    assert.equal(
      (await f.db.prepare('SELECT status FROM plan_changes').first<any>()).status,
      'prepared',
    );
    f.state.failSchedule = false;
    await processStripeInbox(f.env);
    assert.equal(
      (await f.db.prepare('SELECT status FROM plan_changes').first<any>()).status,
      'applied',
    );
    assert.equal((await getTenantById(f.env.DB, f.user.id))!.plan_tier, 'pro');
  } finally {
    f.restore();
  }
});

test('Renovação pode ser cancelada e reativada sem remover validade ou disparar cobrança', async () => {
  const f = await paidBillingFixture();
  try {
    assert.equal(
      (await api(f.env, '/api/billing/renewal', f.user.cookie, { enabled: false })).status,
      200,
    );
    let tenant = (await getTenantById(f.env.DB, f.user.id))!;
    assert.equal(tenant.auto_renew, 0);
    assert.equal(tenant.subscription_ends_at, f.end);
    assert.equal(tenant.plan_tier, 'pro');
    assert.equal(
      (await api(f.env, '/api/billing/renewal', f.user.cookie, { enabled: true })).status,
      200,
    );
    tenant = (await getTenantById(f.env.DB, f.user.id))!;
    assert.equal(tenant.auto_renew, 1);
    assert.equal(tenant.renewal_canceled_at, null);
    assert.equal(tenant.subscription_ends_at, f.end);
    assert.equal(
      f.state.calls.filter((c) => c.url.endsWith('/v1/checkout/sessions') && c.method === 'POST')
        .length,
      0,
    );
  } finally {
    f.restore();
  }
});

test('Cancelar a renovação libera a troca agendada na Stripe e reativar renova somente o plano pago', async () => {
  const f = await paidBillingFixture();
  try {
    const choice = { plan: 'ultra', cycle: 'monthly' };
    const summary = (await api(f.env, '/api/billing/preview', f.user.cookie, choice).then((r) =>
      r.json(),
    )) as any;
    assert.equal(
      (
        await api(f.env, '/api/billing/checkout', f.user.cookie, {
          ...choice,
          fingerprint: summary.fingerprint,
        })
      ).status,
      200,
    );
    f.state.failCancel = true;
    assert.equal(
      (await api(f.env, '/api/billing/renewal', f.user.cookie, { enabled: false })).status,
      409,
    );
    let state = (await api(f.env, '/api/billing', f.user.cookie).then((r) => r.json())) as any;
    assert.equal(state.auto_renew, false);
    assert.equal(state.canceling_change, true);
    assert.equal(f.state.subscription.cancel_at_period_end, true);
    f.state.failCancel = false;
    await processStripeInbox(f.env);
    state = (await api(f.env, '/api/billing', f.user.cookie).then((r) => r.json())) as any;
    assert.equal(state.pending, null);
    assert.equal(state.ends_at, f.end);
    assert.equal(state.auto_renew, false);
    assert.equal(f.state.schedule, null);
    assert.equal(f.state.subscription.items.data[0].price.id, 'price_pro_monthly');
    assert.equal(f.state.subscription.cancel_at_period_end, true);
    assert.equal(
      (await api(f.env, '/api/billing/renewal', f.user.cookie, { enabled: true })).status,
      200,
    );
    assert.equal(f.state.subscription.items.data[0].price.id, 'price_pro_monthly');
    assert.equal(f.state.subscription.cancel_at_period_end, false);
    assert.equal(
      f.state.calls.filter((c) => c.url.endsWith('/v1/checkout/sessions') && c.method === 'POST')
        .length,
      0,
    );
  } finally {
    f.restore();
  }
});
