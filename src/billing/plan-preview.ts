import type { BillingCycle, BillingPreview, PlanOffer } from './billing-contract';
import { offerPriceId } from './plans';
import type { Env, Tenant } from '../shared/types';
import {
  stripeRequest,
  type StripePrice,
  ownedSubscription,
  subscriptionPeriod,
} from './stripe-client';

export type Selection = { offer: PlanOffer; cycle: BillingCycle };

export async function checkedPrice(env: Env, choice: Selection, priceId?: string) {
  const id = priceId || (await offerPriceId(env, choice.offer, choice.cycle));
  if (!id) throw new Error('PRICE_MISMATCH');
  const price = await stripeRequest<StripePrice>(
    env,
    `/prices/${encodeURIComponent(id)}`,
    undefined,
    'GET',
  );
  if (
    price.id !== id ||
    price.active !== true ||
    String(price.currency || '').toLowerCase() !== 'brl' ||
    Number(price.unit_amount) !== choice.offer[choice.cycle] ||
    price.recurring?.interval !== (choice.cycle === 'monthly' ? 'month' : 'year') ||
    (price.recurring?.interval_count ?? 1) !== 1 ||
    price.recurring?.trial_period_days ||
    price.billing_scheme === 'tiered'
  ) {
    throw new Error('PRICE_MISMATCH');
  }
  return id;
}

export async function preview(
  env: Env,
  tenant: Tenant,
  choice: Selection,
): Promise<BillingPreview & { priceId: string }> {
  const priceId = await checkedPrice(env, choice);
  const hasExisting = Boolean(
    tenant.stripe_subscription_id &&
      (tenant.billing_status !== 'canceled' ||
        Date.parse(tenant.subscription_ends_at || '') > Date.now()),
  );
  let effectiveAt: string | null = null;
  let nextAmount: number | null = null;
  if (hasExisting) {
    const sub = await ownedSubscription(env, tenant);
    effectiveAt = tenant.subscription_ends_at || null;
    if (sub.status === 'active' && !effectiveAt) throw new Error('CHECKOUT_PROCESSING');
    if (sub.cancel_at_period_end) throw new Error('RENEWAL_DISABLED');
    const period = subscriptionPeriod(sub);
    const subEndMs = period.end ? period.end * 1000 : 0;
    if (
      sub.status !== 'active' ||
      !effectiveAt ||
      Date.parse(effectiveAt) <= Date.now() + 1800000 ||
      Math.abs(subEndMs - Date.parse(effectiveAt)) > 120000
    ) {
      throw new Error('RENEWAL_LOCKED');
    }
    nextAmount = choice.offer[choice.cycle];
    if (!Number.isSafeInteger(nextAmount) || nextAmount <= 0) throw new Error('UNSAFE_PREVIEW');
  }
  const summary = {
    plan: choice.offer.plan_id,
    offer_id: choice.offer.id,
    cycle: choice.cycle,
    autoRenew: true,
    priceId,
    amount: choice.offer[choice.cycle],
    next_amount: nextAmount,
    currency: 'BRL',
    scheduled: hasExisting,
    effective_at: effectiveAt,
  };
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(
      JSON.stringify({
        ...summary,
        tenant: tenant.id,
        subscription: tenant.stripe_subscription_id,
      }),
    ),
  );
  return {
    ...summary,
    fingerprint: Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join(
      '',
    ),
  };
}
