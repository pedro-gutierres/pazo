import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCommercialAccess } from '../../src/app/workspace/workspace-readiness';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import {
  PLANS,
  effectivePlan,
  reservePlanUsage,
  finishPlanUsage,
  usageMonth,
  usageWindow,
  planUsage,
} from '../../src/billing/plans';
import { account, api, operate, ready, setup } from '../helpers/account-fixtures';
import {
  billingIntent,
  completedPayment,
  configureBilling,
  mockStripeProof,
  signedEvent,
} from '../helpers/stripe-fixtures';
import { inbound, mockNetwork } from '../helpers/reply-fixtures';

test('Free funciona sem Stripe e exige preparação antes do atendimento real', async () => {
  const { db, env } = setup();
  const user = await account(env);
  assert.equal((await api(env, '/api/billing/free', user.cookie, {})).status, 200);
  let tenant = (await getTenantById(env.DB, user.id))!;
  assert.equal(tenant.plan_tier, 'free');
  assert.equal((await loadCommercialAccess(env.DB, tenant, 'whatsapp')).can_operate, false);
  await ready(db, user.id, false);
  assert.equal((await operate(env, user.cookie)).status, 200);
  tenant = (await getTenantById(env.DB, user.id))!;
  assert.equal((await loadCommercialAccess(env.DB, tenant, 'whatsapp')).can_operate, true);
  assert.equal(
    ((await api(env, '/api/billing', user.cookie).then((r) => r.json())) as any).auto_renew,
    false,
  );
});

test('Cotas Free são atômicas, isoladas, idempotentes e devolvidas somente uma vez', async () => {
  const { db, env } = setup();
  const user = await account(env),
    other = await account(env);
  await ready(db, user.id);
  const tenant = (await getTenantById(env.DB, user.id))!;
  assert.equal(await reservePlanUsage(env, tenant, 'responses', 'first-49', 49), 'reserved');
  await finishPlanUsage(env, tenant.id, 'responses', 'first-49');
  assert.equal(await reservePlanUsage(env, tenant, 'responses', 'first-49', 49), 'replay');
  const parallel = await Promise.all(
    ['last-a', 'last-b'].map((id) => reservePlanUsage(env, tenant, 'responses', id)),
  );
  assert.equal(parallel.filter((value) => value === 'reserved').length, 1);
  assert.equal(parallel.filter((value) => value === 'limit').length, 1);
  const winner = parallel[0] === 'reserved' ? 'last-a' : 'last-b';
  await finishPlanUsage(env, tenant.id, 'responses', winner, true);
  await finishPlanUsage(env, tenant.id, 'responses', winner, true);
  assert.equal(await reservePlanUsage(env, tenant, 'responses', 'recovered'), 'reserved');
  assert.equal(
    await reservePlanUsage(env, (await getTenantById(env.DB, other.id))!, 'responses', 'recovered'),
    'reserved',
  );
  assert.equal(await reservePlanUsage(env, tenant, 'voice', 'forbidden'), 'limit');
  assert.equal((await planUsage(env, tenant)).used.responses, 50);
  await db
    .prepare(
      "INSERT INTO plan_usage(tenant_id,month,metric,request_id,amount,limit_value,status) VALUES (?1,'2020-01','images','old',15,15,'completed')",
    )
    .bind(tenant.id)
    .run();
  assert.equal(await reservePlanUsage(env, tenant, 'images', 'new-month', 15), 'reserved');
  assert.equal(await reservePlanUsage(env, tenant, 'images', 'one-too-many'), 'limit');
  assert.equal(usageMonth(Date.parse('2026-12-01T02:59:59Z')), '2026-11');
  assert.equal(usageMonth(Date.parse('2026-12-01T03:00:00Z')), '2026-12');
});

test('Pro e Ultra aplicam as respectivas cotas de respostas, mídia e voz', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await db
    .prepare(
      "UPDATE users SET plan_tier='pro',commercial_status='active',subscription_ends_at=?2 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id, new Date(Date.now() + 86400000).toISOString())
    .run();
  let tenant = (await getTenantById(env.DB, user.id))!;
  for (const metric of ['responses', 'transcription', 'images', 'voice'] as const) {
    assert.equal(
      await reservePlanUsage(env, tenant, metric, 'pro-cap', PLANS.pro[metric]),
      'reserved',
    );
    assert.equal(await reservePlanUsage(env, tenant, metric, 'pro-excess'), 'limit');
  }
  await db
    .prepare(
      "UPDATE users SET plan_tier='ultra' WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id)
    .run();
  tenant = (await getTenantById(env.DB, user.id))!;
  for (const metric of ['responses', 'transcription', 'images'] as const) {
    assert.equal(
      await reservePlanUsage(env, tenant, metric, 'ultra', PLANS.ultra[metric] - PLANS.pro[metric]),
      'reserved',
    );
    assert.equal(await reservePlanUsage(env, tenant, metric, 'ultra-excess'), 'limit');
  }
  assert.equal(await reservePlanUsage(env, tenant, 'voice', 'ultra-remaining', 2700), 'reserved');
  assert.equal(await reservePlanUsage(env, tenant, 'voice', 'ultra-excess'), 'limit');
  assert.equal(effectivePlan(tenant, Date.parse(tenant.subscription_ends_at!) + 1), 'free');
});

test('Primeira compra carrega o Free e repõe a cota no aniversário mensal, inclusive após voltar ao Free', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const proof = mockStripeProof(user.id, intent);
  const originalNow = Date.now;
  const start = '2026-12-01T01:15:00.000Z',
    end = '2026-12-31T01:15:00.000Z';
  const startSec = Math.floor(Date.parse(start) / 1000),
    endSec = Math.floor(Date.parse(end) / 1000);
  try {
    Date.now = () => Date.parse(start);
    let tenant = (await getTenantById(db as any, user.id))!;
    assert.equal(
      await reservePlanUsage(env, tenant, 'responses', 'free-before-buy', 50),
      'reserved',
    );
    proof.state.subscription.current_period_start = startSec;
    proof.state.subscription.current_period_end = endSec;
    proof.state.subscription.items = {
      data: [
        {
          id: 'si_test',
          price: { id: 'price_pro_monthly' },
          quantity: 1,
          current_period_start: startSec,
          current_period_end: endSec,
        },
      ],
    };
    proof.state.invoices[0].period_start = startSec;
    proof.state.invoices[0].period_end = endSec;
    proof.state.invoices[0].lines = {
      data: [
        {
          price: { id: 'price_pro_monthly' },
          quantity: 1,
          period: { start: startSec, end: endSec },
        },
      ],
    };
    await signedEvent(env, { ...completedPayment(user.id, intent), created: startSec });
    tenant = (await getTenantById(env.DB, user.id))!;
    assert.equal(tenant.quota_anchor_at, start);
    Date.now = () => Date.parse('2026-12-01T03:00:00Z');
    const usage = await planUsage(env, tenant);
    assert.equal(usage.available.responses, 2950);
    assert.equal(usage.reset_at, end);
    assert.equal(
      await reservePlanUsage(env, tenant, 'responses', 'paid-replies', 2950),
      'reserved',
    );
    assert.equal(await reservePlanUsage(env, tenant, 'responses', 'too-many'), 'limit');
    await db
      .prepare(
        'UPDATE users SET renewal_canceled_at=?2,subscription_ends_at=?2 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)',
      )
      .bind(user.id, '2026-12-20T00:00:00Z')
      .run();
    Date.now = () => Date.parse('2026-12-21T00:00:00Z');
    tenant = (await getTenantById(env.DB, user.id))!;
    assert.equal(effectivePlan(tenant), 'free');
    assert.equal((await planUsage(env, tenant)).available.responses, 0);
    Date.now = () => Date.parse(end);
    assert.equal((await planUsage(env, tenant)).available.responses, 50);
    assert.equal(
      usageWindow({ quota_anchor_at: '2027-02-01T01:15:00Z' }, Date.parse('2027-02-28T01:15:00Z'))
        .resetAt,
      '2027-03-01T01:15:00.000Z',
    );
    assert.equal(
      usageWindow({ quota_anchor_at: '2027-02-01T01:15:00Z' }, Date.parse('2027-03-01T01:15:00Z'))
        .resetAt,
      '2027-04-01T01:15:00.000Z',
    );
  } finally {
    Date.now = originalNow;
    proof.restore();
  }
});

test('Tolerância conserva saldo, limita Ultra e desconta consumo após a virada da nova cota', async () => {
  const { db, env } = setup();
  const user = await account(env);
  const start = '2026-11-15T12:00:00.000Z',
    end = '2026-12-15T12:00:00.000Z';
  const originalNow = Date.now;
  try {
    await db
      .prepare(`UPDATE users SET plan_tier='ultra',plan_offer_id='ultra-v1',commercial_status='active',
      stripe_subscription_id='sub_grace',billing_status='active',quota_anchor_at=?2,subscription_ends_at=?3 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)`)
      .bind(user.id, start, end)
      .run();
    let tenant = (await getTenantById(env.DB, user.id))!;
    Date.now = () => Date.parse(end) - 1000;
    assert.equal(await reservePlanUsage(env, tenant, 'voice', 'used-voice', 3500), 'reserved');
    Date.now = () => Date.parse(end) + 1000;
    assert.equal((await planUsage(env, tenant)).available.voice, 100);
    assert.equal(await reservePlanUsage(env, tenant, 'voice', 'over-remaining', 101), 'limit');
    assert.equal(await reservePlanUsage(env, tenant, 'voice', 'last-voice', 100), 'reserved');
    assert.equal(await reservePlanUsage(env, tenant, 'responses', 'grace-50', 50), 'reserved');
    assert.equal((await planUsage(env, tenant)).available.responses, 9950);
    Date.now = () => Date.parse(end) + 7 * 86400000;
    assert.equal(effectivePlan(tenant), 'free');
    assert.equal((await planUsage(env, tenant)).available.responses, 0);
    await db
      .prepare(
        "UPDATE users SET subscription_ends_at='2027-01-15T12:00:00Z' WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
      )
      .bind(user.id)
      .run();
    tenant = (await getTenantById(env.DB, user.id))!;
    assert.equal((await planUsage(env, tenant)).available.voice, 3500);
  } finally {
    Date.now = originalNow;
  }
});

test('Fila real respeita a quinquagésima resposta e mantém o atendimento humano disponível', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  await db
    .prepare(
      "UPDATE users SET plan_tier='free' WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id)
    .run();
  const tenant = (await getTenantById(env.DB, user.id))!;
  await reservePlanUsage(env, tenant, 'responses', 'existing', 49);
  await finishPlanUsage(env, user.id, 'responses', 'existing');
  const network = mockNetwork();
  try {
    await inbound(env, user.id, '50');
    await inbound(env, user.id, '51');
    await inbound(env, user.id, '50');
    assert.equal(network.calls.filter((c) => c.url.includes('anthropic')).length, 1);
    assert.equal(
      network.calls.filter((c) => c.url.endsWith('/messages') && c.body?.type === 'text').length,
      1,
    );
    const conversationId = (
      await db
        .prepare(
          "SELECT id FROM conversations WHERE tenant_id=?1 AND external_contact_id='5511999999999'",
        )
        .bind(user.id)
        .first<any>()
    ).id;
    assert.equal(
      (
        await api(
          env,
          '/api/channels/whatsapp/conversations/' + conversationId + '/send',
          user.cookie,
          { text: 'Recepção humana' },
        )
      ).status,
      200,
    );
  } finally {
    network.restore();
  }
});
