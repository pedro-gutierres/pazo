import {
  type PlanTier,
  type BillingCycle,
  isPaidPlan,
  priceIdFor,
  getOffer,
  effectivePlan,
} from './plans';
import type { Env, Tenant } from '../shared/types';
import {
  type StripeSubscription,
  stripeId,
  stripeRequest,
  type StripeSubscriptionSchedule,
  ownedSubscription,
  subscriptionPeriod,
  subscriptionItem,
} from './stripe-client';
import { preview } from './plan-preview';
import { AppError } from '../shared/errors';
import { findTenantOwnerUserId } from './plans-repo';
import {
  cancelOpenMigrationsForSubscription,
  findOpenPlanChange,
  insertPreparedPlanChange,
  markPlanChangeApplied,
  markRenewalCanceledOnAccount,
  reactivateRenewalOnAccount,
  supersedeAppliedChangeAndReopenMigration,
  supersedeOpenChangesForSubscription,
} from './plan-changes-repo';

export type PlanChange = {
  id: string;
  tenant_id: string;
  user_id?: number | null;
  subscription_id: string;
  stripe_schedule_id?: string | null;
  plan_tier: PlanTier;
  billing_cycle: BillingCycle;
  price_id: string | null;
  auto_renew: number;
  effective_at: string;
  status: string;
  offer_id?: string | null;
  expected_amount?: number | null;
  undo_requested?: number;
};

export async function openChange(env: Env, tenantId: string, userId?: number | null) {
  return findOpenPlanChange(env.DB, tenantId, userId);
}

async function releaseScheduleIfPresent(
  env: Env,
  sub: Pick<StripeSubscription, 'schedule'> | null | undefined,
  fallbackScheduleId?: string | null,
) {
  const scheduleId = stripeId(sub?.schedule) || fallbackScheduleId || null;
  if (!scheduleId) return null;
  const currentSchedule =
    typeof sub?.schedule === 'object' && sub.schedule?.status
      ? sub.schedule
      : await stripeRequest<StripeSubscriptionSchedule>(
          env,
          `/subscription_schedules/${encodeURIComponent(scheduleId)}`,
          undefined,
          'GET',
        );
  if (['active', 'not_started'].includes(currentSchedule?.status || '')) {
    await stripeRequest(
      env,
      `/subscription_schedules/${encodeURIComponent(scheduleId)}/release`,
      undefined,
      'POST',
    );
  }
  return scheduleId;
}

export async function undoChange(env: Env, tenant: Tenant, change: PlanChange) {
  const sub = await ownedSubscription(env, tenant);
  if (sub.cancel_at_period_end) return finishRenewalCancellation(env, tenant, sub);
  const period = subscriptionPeriod(sub);
  const periodEndMs = period.end ? period.end * 1000 : 0;
  if (
    !tenant.plan_price_id ||
    sub.status !== 'active' ||
    Math.abs(periodEndMs - Date.parse(change.effective_at)) > 60000 ||
    Date.parse(change.effective_at) <= Date.now() + 1800000
  ) {
    throw new Error('RENEWAL_LOCKED');
  }
  await releaseScheduleIfPresent(env, sub, change.stripe_schedule_id);
  await supersedeAppliedChangeAndReopenMigration(
    env.DB,
    change.id,
    tenant.id,
    change.offer_id ?? null,
  );
}

export async function finishRenewalCancellation(
  env: Env,
  tenant: Tenant,
  sub: Awaited<ReturnType<typeof ownedSubscription>>,
) {
  const end = Date.parse(tenant.subscription_ends_at || '');
  const period = subscriptionPeriod(sub);
  const subEndMs = period.end ? period.end * 1000 : end;
  if (!sub.cancel_at_period_end || !Number.isFinite(end) || Math.abs(subEndMs - end) > 120000) {
    throw new Error('RENEWAL_LOCKED');
  }
  const effectiveIso = tenant.subscription_ends_at || new Date(subEndMs).toISOString();
  const targetUserId = tenant.owner_user_id || (await findTenantOwnerUserId(env.DB, tenant.id));
  await markRenewalCanceledOnAccount(env.DB, tenant.id, targetUserId ?? null, effectiveIso);

  const paidPrice =
    tenant.plan_price_id ||
    (isPaidPlan(tenant.plan_tier) && ['monthly', 'yearly'].includes(tenant.billing_cycle || '')
      ? priceIdFor(env, tenant.plan_tier, tenant.billing_cycle === 'yearly' ? 'yearly' : 'monthly')
      : null);
  const item = subscriptionItem(sub);
  if (!paidPrice || !item || (item.quantity ?? 1) !== 1) throw new Error('RENEWAL_LOCKED');
  try {
    await releaseScheduleIfPresent(env, sub);
    if (stripeId(item.price) !== paidPrice) {
      const updated = await stripeRequest<StripeSubscription>(
        env,
        `/subscriptions/${encodeURIComponent(sub.id)}`,
        {
          items: [{ id: item.id, price: paidPrice, quantity: 1 }],
          proration_behavior: 'none',
          cancel_at_period_end: true,
        },
        'POST',
      );
      const updatedItem = subscriptionItem(updated);
      if (
        !updatedItem ||
        stripeId(updatedItem.price) !== paidPrice ||
        !updated.cancel_at_period_end
      ) {
        throw new Error('UNSAFE_CANCELLATION');
      }
    }
  } catch (error) {
    throw new Error('UNSAFE_CANCELLATION', { cause: error });
  }
  await supersedeOpenChangesForSubscription(env.DB, tenant.id, sub.id);
  await cancelOpenMigrationsForSubscription(env.DB, tenant.id, sub.id);
}

export async function applyPlanChange(env: Env, change: PlanChange, tenant: Tenant) {
  const sub = await ownedSubscription(env, tenant);
  if (sub.id !== change.subscription_id || sub.status !== 'active')
    throw new Error('RENEWAL_LOCKED');
  let scheduleId: string | null = change.stripe_schedule_id ?? null;

  if (change.plan_tier === 'free') {
    if (!sub.cancel_at_period_end) {
      await stripeRequest(
        env,
        `/subscriptions/${encodeURIComponent(sub.id)}`,
        { cancel_at_period_end: true },
        'POST',
      );
    }
  } else {
    const period = subscriptionPeriod(sub);
    const subEndMs = period.end ? period.end * 1000 : 0;
    const item = subscriptionItem(sub);
    const currentPriceId = stripeId(item?.price);
    if (
      !period.start ||
      !period.end ||
      !currentPriceId ||
      Date.parse(change.effective_at) <= Date.now() + 1800000 ||
      sub.cancel_at_period_end ||
      Math.abs(subEndMs - Date.parse(change.effective_at)) > 120000
    ) {
      throw new Error('RENEWAL_LOCKED');
    }
    if (change.offer_id) {
      const offer = await getOffer(env.DB, change.offer_id);
      if (!offer) throw new Error('PRICE_MISMATCH');
      const quote = await preview(env, tenant, { offer, cycle: change.billing_cycle });
      if (quote.priceId !== change.price_id || quote.next_amount !== change.expected_amount)
        throw new Error('UNSAFE_PREVIEW');
    }

    scheduleId = stripeId(sub.schedule) || scheduleId;
    if (!scheduleId) {
      const created = await stripeRequest<StripeSubscriptionSchedule>(
        env,
        '/subscription_schedules',
        { from_subscription: sub.id },
        'POST',
      );
      scheduleId = created.id ?? null;
    }
    if (!scheduleId) throw new Error('UNEXPECTED_PLAN_CHANGE');

    const updated = await stripeRequest<StripeSubscriptionSchedule>(
      env,
      `/subscription_schedules/${encodeURIComponent(scheduleId)}`,
      {
        end_behavior: 'release',
        phases: [
          {
            items: [{ price: currentPriceId, quantity: 1 }],
            start_date: period.start,
            end_date: period.end,
            proration_behavior: 'none',
          },
          {
            items: [{ price: change.price_id, quantity: 1 }],
            iterations: 1,
            proration_behavior: 'none',
          },
        ],
      },
      'POST',
    );
    const nextPhasePrice = stripeId(updated?.phases?.[1]?.items?.[0]?.price);
    if (nextPhasePrice !== change.price_id) throw new Error('UNEXPECTED_PLAN_CHANGE');
  }

  const targetUserId =
    change.user_id || tenant.owner_user_id || (await findTenantOwnerUserId(env.DB, tenant.id));
  await markPlanChangeApplied(env.DB, {
    changeId: change.id,
    scheduleId,
    tenantId: tenant.id,
    targetUserId: targetUserId ?? null,
    autoRenew: change.auto_renew,
    renewalCanceledAt: change.plan_tier === 'free' ? change.effective_at : null,
  });
}

export async function saveChange(env: Env, change: PlanChange, acceptance?: D1PreparedStatement) {
  if (await openChange(env, change.tenant_id, change.user_id ?? undefined))
    throw new Error('BILLING_BUSY');
  await insertPreparedPlanChange(env.DB, change, acceptance);
}

export async function changeRenewal(
  env: Env,
  tenant: Tenant,
  body: Record<string, unknown>,
  userId?: number,
): Promise<{ success: true }> {
  if (typeof body.enabled !== 'boolean') {
    throw new AppError(400, undefined, 'Informe o estado da renovação.');
  }
  if (!isPaidPlan(effectivePlan(tenant))) throw new Error('RENEWAL_LOCKED');
  const pending = await openChange(env, tenant.id, userId);
  if (pending?.status === 'prepared') throw new Error('BILLING_BUSY');
  const sub = await ownedSubscription(env, tenant);
  if (sub.status !== 'active' || Date.parse(tenant.subscription_ends_at || '') <= Date.now())
    throw new Error('RENEWAL_LOCKED');
  const canceled = Boolean(sub.cancel_at_period_end);
  if (!body.enabled) {
    const scheduled = canceled
      ? sub
      : await stripeRequest<StripeSubscription>(
          env,
          `/subscriptions/${encodeURIComponent(sub.id)}`,
          {
            cancel_at_period_end: true,
          },
          'POST',
        );
    await finishRenewalCancellation(env, tenant, scheduled);
    return { success: true };
  }
  const keepChange = Boolean(!canceled && pending && pending.plan_tier !== 'free');
  if (canceled) {
    await finishRenewalCancellation(env, tenant, sub);
    const updated = await stripeRequest<StripeSubscription>(
      env,
      `/subscriptions/${encodeURIComponent(sub.id)}`,
      {
        cancel_at_period_end: false,
      },
      'POST',
    );
    const updatedPeriod = subscriptionPeriod(updated);
    if (
      updated.cancel_at_period_end ||
      Math.abs(
        (updatedPeriod.end ? updatedPeriod.end * 1000 : 0) -
          Date.parse(tenant.subscription_ends_at || ''),
      ) > 120000
    ) {
      throw new Error('RENEWAL_LOCKED');
    }
  }
  const targetUserId =
    userId || tenant.owner_user_id || (await findTenantOwnerUserId(env.DB, tenant.id));
  await reactivateRenewalOnAccount(env.DB, tenant.id, targetUserId ?? null, keepChange);
  return { success: true };
}
