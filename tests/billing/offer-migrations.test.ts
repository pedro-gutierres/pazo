import test from 'node:test';
import assert from 'node:assert/strict';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { planUsage } from '../../src/billing/plans';
import { reconcileOfferMigrations } from '../../src/billing/offer-migrations';
import { handleAdminBillingRoutes as billingAdmin } from '../../src/routes/admin-billing-routes';
import { paidBillingFixture } from '../helpers/stripe-fixtures';
import { api } from '../helpers/account-fixtures';

test('Nova oferta aceita exige aviso entregue e usa a versão confirmada no agendamento', async () => {
  const f = await paidBillingFixture();
  const originalFetch = fetch;
  try {
    const userId = (
      await f.db
        .prepare('SELECT owner_user_id AS id FROM tenants WHERE id=?1')
        .bind(f.user.id)
        .first<any>()
    ).id;
    await f.db
      .prepare(
        "INSERT INTO plan_offers VALUES ('pro-v2','pro',2,'Pro',800,3600,200,2,900,19700,197000,0,3)",
      )
      .run();
    await f.db
      .prepare(
        "INSERT INTO plan_offer_prices VALUES ('sandbox','price_pro_next','pro-v2','monthly')",
      )
      .run();
    const acceptBy = new Date(Date.parse(f.end) - 86400000).toISOString();
    await f.db
      .prepare(`INSERT INTO plan_offer_migrations(id,tenant_id,subscription_id,source_offer_id,target_offer_id,cycle,effective_at,accept_by,email_to,status)
      VALUES ('m-test',?1,'sub_test','pro-v1','pro-v2','monthly',?2,?3,'billing@example.test','offered')`)
      .bind(f.user.id, f.end, acceptBy)
      .run();
    const accept = { id: 'm-test', offer_id: 'pro-v2', fingerprint: 'invalid' };
    assert.equal(
      (await api(f.env, '/api/billing/accept-offer', f.user.cookie, accept)).status,
      409,
    );
    await f.db
      .prepare(
        "UPDATE plan_offer_migrations SET notice_delivered_at='2026-01-01T00:00:00Z' WHERE id='m-test'",
      )
      .run();
    assert.equal(
      (
        await api(f.env, '/api/billing/accept-offer', f.user.cookie, {
          ...accept,
          offer_id: 'pro-v1',
        })
      ).status,
      409,
    );
    const quote = (await api(f.env, '/api/billing/preview-offer', f.user.cookie, {
      id: 'm-test',
    }).then((r) => r.json())) as any;
    assert.equal(
      (
        await api(f.env, '/api/billing/accept-offer', f.user.cookie, {
          ...accept,
          fingerprint: quote.fingerprint,
        })
      ).status,
      200,
    );
    assert.equal(f.state.schedule.phases[1].items[0].price, 'price_pro_next');
    const migration = await f.db
      .prepare("SELECT status,accepted_by FROM plan_offer_migrations WHERE id='m-test'")
      .first<any>();
    assert.equal(migration.status, 'accepted');
    assert.equal(migration.accepted_by, userId);
    assert.equal(
      (await planUsage(f.env, (await getTenantById(f.env.DB, f.user.id))!)).limits.responses,
      3000,
    );
  } finally {
    globalThis.fetch = originalFetch;
    f.restore();
  }
});

test('Campanha sem aceite agenda cancelamento confirmado, e aviso fora do prazo é adiado', async () => {
  const f = await paidBillingFixture();
  try {
    const deadline = new Date(Date.now() - 60000).toISOString();
    await f.db
      .prepare(`INSERT INTO plan_offer_migrations(id,tenant_id,subscription_id,source_offer_id,target_offer_id,cycle,effective_at,accept_by,email_to,status)
      VALUES ('m-test',?1,'sub_test','pro-v1','ultra-v1','monthly',?2,?3,'billing@example.test','notice_pending')`)
      .bind(f.user.id, f.end, deadline)
      .run();
    await reconcileOfferMigrations(f.env);
    assert.equal(
      (
        await f.db
          .prepare("SELECT status FROM plan_offer_migrations WHERE id='m-test'")
          .first<any>()
      ).status,
      'deferred',
    );
    assert.equal(f.state.subscription.cancel_at_period_end, false);
    await f.db
      .prepare(
        "UPDATE plan_offer_migrations SET status='offered',notice_delivered_at='2026-01-01T00:00:00Z' WHERE id='m-test'",
      )
      .run();
    await reconcileOfferMigrations(f.env);
    assert.equal(f.state.subscription.cancel_at_period_end, true);
    assert.equal(
      (
        await f.db
          .prepare("SELECT status FROM plan_offer_migrations WHERE id='m-test'")
          .first<any>()
      ).status,
      'canceled',
    );
    assert.equal((await getTenantById(f.env.DB, f.user.id))!.renewal_canceled_at, f.end);
  } finally {
    f.restore();
  }
});

test('Catálogo valida os preços de uma nova versão antes de publicar', async () => {
  const f = await paidBillingFixture();
  try {
    const offer = {
      plan_id: 'pro',
      version: 2,
      name: 'Pro',
      monthly: 19700,
      yearly: 197000,
      workspaces: 3,
      responses: 850,
      transcription: 3600,
      images: 200,
      professionals: 2,
      voice: 900,
      prices: { monthly: 'price_pro_next', yearly: 'price_pro_next_yearly' },
    };
    const publish = (body: unknown) => {
      const request = new Request('https://pazo.test/api/admin/billing/offers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return billingAdmin(request, f.env, new URL(request.url));
    };
    await assert.rejects(publish({ ...offer, monthly: 1 }), { status: 409 });
    assert.equal((await publish(offer)).status, 201);
    assert.equal(
      (
        await f.db
          .prepare("SELECT id FROM plan_offers WHERE plan_id='pro' AND published=1")
          .first<any>()
      ).id,
      'pro-v2',
    );
    assert.equal(
      (await f.db.prepare("SELECT professionals FROM plan_offers WHERE id='pro-v2'").first<any>())
        .professionals,
      null,
    );
    const tenant = (await getTenantById(f.env.DB, f.user.id))!;
    assert.equal((await planUsage(f.env, tenant)).limits.responses, 3000);
  } finally {
    f.restore();
  }
});

test('O aviso só libera aceite depois de confirmar a entrega por e-mail', async () => {
  const f = await paidBillingFixture();
  const stripeFetch = fetch;
  try {
    Object.assign(f.env, {
      BILLING_EMAIL_API_KEY: 'test-email-key',
      BILLING_EMAIL_FROM: 'pazo@example.test',
    });
    const effective = new Date(Date.now() + 32 * 86400000).toISOString();
    const deadline = new Date(Date.parse(effective) - 7200000).toISOString();
    await f.db
      .prepare(`INSERT INTO plan_offer_migrations(id,tenant_id,subscription_id,source_offer_id,target_offer_id,cycle,effective_at,accept_by,email_to)
      VALUES ('m-delivery',?1,'sub_test','pro-v1','ultra-v1','monthly',?2,?3,'billing@example.test')`)
      .bind(f.user.id, effective, deadline)
      .run();
    globalThis.fetch = async (input, init) => {
      if (String(input) === 'https://api.resend.com/emails') {
        assert.match(JSON.parse(String(init?.body)).text, /Sem aceite/);
        return Response.json({ id: 'email-delivery' });
      }
      if (String(input) === 'https://api.resend.com/emails/email-delivery')
        return Response.json({ last_event: 'delivered' });
      return stripeFetch(input, init);
    };
    await reconcileOfferMigrations(f.env);
    assert.equal(
      (
        await f.db
          .prepare("SELECT status FROM plan_offer_migrations WHERE id='m-delivery'")
          .first<any>()
      ).status,
      'notice_pending',
    );
    await reconcileOfferMigrations(f.env);
    assert.equal(
      (
        await f.db
          .prepare("SELECT status FROM plan_offer_migrations WHERE id='m-delivery'")
          .first<any>()
      ).status,
      'offered',
    );
  } finally {
    f.restore();
  }
});
