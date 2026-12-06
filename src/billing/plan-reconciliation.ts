import type { Env } from '../shared/types';
import {
  stripeCheckoutAvailable,
  withBillingLock,
  stripeRequest,
  type StripeCheckoutSession,
  ownedSubscription,
} from './stripe-client';
import { reconcileOfferMigrations } from './offer-migrations';
import { applyPlanChange, openChange, finishRenewalCancellation, undoChange } from './plan-changes';
import { getBillingTenantById } from './plans-repo';
import { isPaidPlan } from './plans';
import { logWarn } from '../shared/log';
import {
  completeDueFreePlanChanges,
  failPreparedPlanChangeWithReview,
  listCanceledRenewalPaidChanges,
  listPreparedPlanChanges,
  listRequestedPlanChangeUndos,
  listStalePendingCheckoutIntents,
  listTenantsPendingRenewalCancellation,
  markTenantRenewalCanceledAt,
  recordPlanChangeUndoReview,
  resolvePendingCheckoutIntent,
} from './plan-changes-repo';

export async function reconcilePlanChanges(env: Env) {
  if (!stripeCheckoutAvailable(env)) return;
  await reconcileOfferMigrations(env);
  await completeDueFreePlanChanges(env.DB);

  const unresolved = await listStalePendingCheckoutIntents(env.DB);

  for (const intent of unresolved) {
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
        await resolvePendingCheckoutIntent(
          env.DB,
          intent.id,
          match?.id ?? null,
          match && match.status !== 'expired' ? 'pending' : 'failed',
        );
      });
    } catch (error) {
      logWarn('CHECKOUT_INTENT_PENDING', {
        tenant_id: intent.tenant_id,
        error,
        details: { intent_id: intent.id },
      });
    }
  }

  const results = await listPreparedPlanChanges(env.DB);
  for (const change of results) {
    try {
      await withBillingLock(env, change.tenant_id, async () => {
        const tenant = await getBillingTenantById(env.DB, change.tenant_id);
        if (tenant) await applyPlanChange(env, change, tenant);
      });
    } catch {
      if (Date.parse(change.effective_at) <= Date.now()) {
        await failPreparedPlanChangeWithReview(
          env.DB,
          change.id,
          change.tenant_id,
          change.offer_id ?? null,
        );
      } else {
        logWarn('PLAN_CHANGE_PENDING', {
          tenant_id: change.tenant_id,
          details: { change_id: change.id },
        });
      }
    }
  }

  const canceledChanges = await listCanceledRenewalPaidChanges(env.DB);
  for (const { id } of canceledChanges) {
    try {
      await withBillingLock(env, id, async () => {
        const tenant = await getBillingTenantById(env.DB, id);
        const change = tenant && (await openChange(env, id));
        if (!tenant?.renewal_canceled_at || !change || !isPaidPlan(change.plan_tier)) return;
        await finishRenewalCancellation(env, tenant, await ownedSubscription(env, tenant));
      });
    } catch (error) {
      logWarn('PLAN_CANCELLATION_PENDING', { tenant_id: id, error });
    }
  }

  const undos = await listRequestedPlanChangeUndos(env.DB);
  for (const change of undos) {
    try {
      await withBillingLock(env, change.tenant_id, async () => {
        const tenant = await getBillingTenantById(env.DB, change.tenant_id);
        if (tenant && (await openChange(env, tenant.id))?.id === change.id)
          await undoChange(env, tenant, change);
      });
    } catch {
      if (Date.parse(change.effective_at) <= Date.now() + 1800000) {
        await recordPlanChangeUndoReview(env.DB, change.id, change.tenant_id);
      }
    }
  }

  const tenants = await listTenantsPendingRenewalCancellation(env.DB);
  for (const tenant of tenants) {
    try {
      await withBillingLock(env, tenant.id, async () => {
        const current = await getBillingTenantById(env.DB, tenant.id);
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
        await markTenantRenewalCanceledAt(env.DB, tenant.id, current.subscription_ends_at ?? null);
      });
    } catch (error) {
      logWarn('PLAN_RENEWAL_PENDING', { tenant_id: tenant.id, error });
    }
  }
}
