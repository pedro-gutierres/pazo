import type { Env, Tenant } from '../shared/types';
import {
  stripeCheckoutAvailable,
  withBillingLock,
  stripeRequest,
  type StripeCheckoutSession,
  ownedSubscription,
} from './stripe-client';
import { reconcileOfferMigrations } from './offer-migrations';
import {
  type PlanChange,
  applyPlanChange,
  openChange,
  finishRenewalCancellation,
  undoChange,
} from './plan-changes';
import { getTenantById } from '../account';
import { isPaidPlan } from './plans';
import { logWarn } from '../shared/log';

export async function reconcilePlanChanges(env: Env) {
  if (!stripeCheckoutAvailable(env)) return;
  await reconcileOfferMigrations(env);
  await env.DB.prepare(
    "UPDATE plan_changes SET status='completed' WHERE plan_tier='free' AND status='applied' AND julianday(effective_at)<=julianday('now')",
  ).run();

  const unresolved = await env.DB.prepare(`SELECT id,tenant_id,created_at FROM checkout_intents
    WHERE status='pending' AND transaction_id IS NULL AND julianday(created_at)<=julianday('now','-2 minutes') ORDER BY created_at LIMIT 5`).all<{
    id: string;
    tenant_id: string;
    created_at: string;
  }>();

  for (const intent of unresolved.results) {
    try {
      await withBillingLock(env, intent.tenant_id, async () => {
        const list = await stripeRequest<{ data?: StripeCheckoutSession[] }>(
          env,
          '/checkout/sessions',
          { limit: 100 },
          'GET',
        );
        const match = list.data?.find(
          (item) =>
            item.metadata?.checkout_intent === intent.id &&
            item.metadata?.tenant_id === intent.tenant_id,
        );
        await env.DB.prepare(
          "UPDATE checkout_intents SET transaction_id=?2,status=?3 WHERE id=?1 AND status='pending' AND transaction_id IS NULL",
        )
          .bind(
            intent.id,
            match?.id ?? null,
            match && match.status !== 'expired' ? 'pending' : 'failed',
          )
          .run();
      });
    } catch (error) {
      logWarn('CHECKOUT_INTENT_PENDING', {
        tenant_id: intent.tenant_id,
        error,
        details: { intent_id: intent.id },
      });
    }
  }

  const { results } = await env.DB.prepare(
    "SELECT * FROM plan_changes WHERE status='prepared' ORDER BY created_at LIMIT 5",
  ).all<PlanChange>();
  for (const change of results) {
    try {
      await withBillingLock(env, change.tenant_id, async () => {
        const tenant = await getTenantById(env.DB, change.tenant_id);
        if (tenant) await applyPlanChange(env, change, tenant);
      });
    } catch {
      if (Date.parse(change.effective_at) <= Date.now()) {
        await env.DB.batch([
          env.DB.prepare(
            "UPDATE plan_changes SET status='failed' WHERE id=?1 AND status='prepared'",
          ).bind(change.id),
          env.DB.prepare(
            "UPDATE plan_offer_migrations SET status='review' WHERE tenant_id=?1 AND status='accepted' AND target_offer_id=?2",
          ).bind(change.tenant_id, change.offer_id ?? null),
          env.DB.prepare(
            "INSERT OR IGNORE INTO billing_reviews(id,tenant_id,reason) VALUES (?1,?2,'plan_change_unconfirmed')",
          ).bind(change.id, change.tenant_id),
        ]);
      } else {
        logWarn('PLAN_CHANGE_PENDING', {
          tenant_id: change.tenant_id,
          details: { change_id: change.id },
        });
      }
    }
  }

  const canceledChanges = await env.DB.prepare(`SELECT t.id FROM tenants t JOIN plan_changes c
    ON c.tenant_id=t.id AND c.subscription_id=t.stripe_subscription_id
    WHERE t.billing_status='active' AND t.renewal_canceled_at IS NOT NULL AND julianday(t.subscription_ends_at)>julianday('now')
      AND c.status IN ('prepared','applied') AND c.plan_tier IN ('pro','ultra') LIMIT 5`).all<{
    id: string;
  }>();
  for (const { id } of canceledChanges.results) {
    try {
      await withBillingLock(env, id, async () => {
        const tenant = await getTenantById(env.DB, id);
        const change = tenant && (await openChange(env, id));
        if (!tenant?.renewal_canceled_at || !change || !isPaidPlan(change.plan_tier)) return;
        await finishRenewalCancellation(env, tenant, await ownedSubscription(env, tenant));
      });
    } catch (error) {
      logWarn('PLAN_CANCELLATION_PENDING', { tenant_id: id, error });
    }
  }

  const undos = await env.DB.prepare(
    "SELECT * FROM plan_changes WHERE status='applied' AND undo_requested=1 LIMIT 5",
  ).all<PlanChange>();
  for (const change of undos.results) {
    try {
      await withBillingLock(env, change.tenant_id, async () => {
        const tenant = await getTenantById(env.DB, change.tenant_id);
        if (tenant && (await openChange(env, tenant.id))?.id === change.id)
          await undoChange(env, tenant, change);
      });
    } catch {
      if (Date.parse(change.effective_at) <= Date.now() + 1800000) {
        await env.DB.prepare(
          "INSERT OR IGNORE INTO billing_reviews(id,tenant_id,reason) VALUES (?1,?2,'plan_change_undo')",
        )
          .bind(change.id, change.tenant_id)
          .run();
      }
    }
  }

  const tenants =
    await env.DB.prepare(`SELECT * FROM tenants WHERE auto_renew=0 AND billing_status='active' AND renewal_canceled_at IS NULL
    AND stripe_subscription_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM plan_changes c WHERE c.tenant_id=tenants.id AND c.status IN ('prepared','applied')) LIMIT 5`).all<Tenant>();
  for (const tenant of tenants.results) {
    try {
      await withBillingLock(env, tenant.id, async () => {
        const current = await getTenantById(env.DB, tenant.id);
        if (
          current?.auto_renew !== 0 ||
          current.renewal_canceled_at ||
          (await openChange(env, tenant.id))
        )
          return;
        const sub = await ownedSubscription(env, current);
        if (sub.status !== 'active') return;
        if (!sub.cancel_at_period_end) {
          await stripeRequest(
            env,
            `/subscriptions/${encodeURIComponent(sub.id)}`,
            { cancel_at_period_end: true },
            'POST',
          );
        }
        await env.DB.prepare(
          'UPDATE tenants SET renewal_canceled_at=?2 WHERE id=?1 AND auto_renew=0',
        )
          .bind(tenant.id, current.subscription_ends_at)
          .run();
      });
    } catch (error) {
      logWarn('PLAN_RENEWAL_PENDING', { tenant_id: tenant.id, error });
    }
  }
}
