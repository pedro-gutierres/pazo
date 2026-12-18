import type { Env, Tenant, TenantRow } from '../shared/types';
import type {
  BillingCycle,
  BillingUsage,
  PlanMetric,
  PlanOffer,
  PlanTier,
} from './billing-contract';
import { stripeEnvironment } from './stripe-client';
import {
  deleteReleasedPlanUsage,
  effectiveAccountOfferId,
  findAccountOffer,
  findOfferByEnvironmentPrice,
  findOfferById,
  findOfferPriceId,
  findPlanUsageStatus,
  findTenantOwnerUserId,
  findTenantWithOffer,
  listPlanUsageTotals,
  listPublishedOffers,
  offerColumns,
  reservePlanUsageRow,
  tenantOfferFrom,
  tenantOfferSelect,
  updatePlanUsageStatus,
} from './plans-repo';

export { effectiveAccountOfferId, offerColumns, tenantOfferFrom, tenantOfferSelect };

// Monetary values are cents. null means unlimited; audio is measured in seconds.
export const PLANS = {
  free: {
    name: 'Free',
    workspaces: 1,
    responses: 50,
    transcription: 300,
    images: 15,
    professionals: null,
    voice: 0,
    monthly: 0,
    yearly: 0,
  },
  pro: {
    name: 'Pro',
    workspaces: 3,
    responses: 3000,
    transcription: 3600,
    images: 300,
    professionals: null,
    voice: 900,
    monthly: 19700,
    yearly: 197000,
  },
  ultra: {
    name: 'Ultra',
    workspaces: 10,
    responses: 10000,
    transcription: 14400,
    images: 1000,
    professionals: null,
    voice: 3600,
    monthly: 49700,
    yearly: 497000,
  },
} as const;
export async function accountOffer(db: D1Database, userId: number) {
  return findAccountOffer(db, userId);
}

export async function publishedOffers(db: D1Database) {
  const results = await listPublishedOffers(db);
  return Object.fromEntries(results.map((offer) => [offer.plan_id, offer])) as Record<
    string,
    PlanOffer
  >;
}
export async function getOffer(db: D1Database, id: string) {
  return findOfferById(db, id);
}
export function graceUntil(tenant: TenantRow, now = Date.now()) {
  const end = Date.parse(tenant.subscription_ends_at || '');
  const until = end + 7 * 86400000;
  return tenant.stripe_subscription_id &&
    tenant.auto_renew === 1 &&
    !tenant.paid_access_revoked &&
    !tenant.renewal_canceled_at &&
    ['active', 'past_due'].includes(tenant.billing_status || '') &&
    now >= end &&
    now < until
    ? until
    : null;
}
export function activeOffer(tenant: TenantRow, now = Date.now()): PlanOffer | null {
  const plan = effectivePlan(tenant, now);
  const offer = plan === 'free' ? tenant.free_offer : tenant.active_offer;
  return offer ? (JSON.parse(offer) as PlanOffer) : null;
}
export function isPaidPlan(value: unknown): value is 'pro' | 'ultra' {
  return value === 'pro' || value === 'ultra';
}
export function effectivePlan(tenant: TenantRow, now = Date.now()): string {
  if (
    !tenant.paid_access_revoked &&
    (Date.parse(tenant.subscription_ends_at || '') > now || graceUntil(tenant, now))
  ) {
    if (tenant.active_offer) return (JSON.parse(tenant.active_offer) as PlanOffer).plan_id;
    if (isPaidPlan(tenant.plan_tier)) return tenant.plan_tier;
  }
  return 'free';
}
export function priceIdFor(env: Env, tier: 'pro' | 'ultra', cycle: BillingCycle) {
  return tier === 'pro'
    ? cycle === 'monthly'
      ? env.STRIPE_PRO_MONTHLY_PRICE_ID
      : env.STRIPE_PRO_YEARLY_PRICE_ID
    : cycle === 'monthly'
      ? env.STRIPE_ULTRA_MONTHLY_PRICE_ID
      : env.STRIPE_ULTRA_YEARLY_PRICE_ID;
}
export function identifyPrice(
  env: Env,
  id: string,
): { tier: 'pro' | 'ultra'; cycle: BillingCycle } | null {
  for (const tier of ['pro', 'ultra'] as const)
    for (const cycle of ['monthly', 'yearly'] as const)
      if (id && id === priceIdFor(env, tier, cycle)) return { tier, cycle };
  return null;
}
export async function offerForPrice(
  env: Env,
  id: string,
): Promise<(PlanOffer & { cycle: BillingCycle }) | null> {
  if (!id) return null;
  const configured = await findOfferByEnvironmentPrice(env.DB, stripeEnvironment(env), id);
  if (configured) return configured;
  const old = identifyPrice(env, id);
  if (!old) return null;
  const offer = await getOffer(env.DB, old.tier + '-v1');
  return offer && { ...offer, cycle: old.cycle };
}
export async function offerPriceId(env: Env, offer: PlanOffer, cycle: BillingCycle) {
  const mapped = await findOfferPriceId(env.DB, offer.id, stripeEnvironment(env), cycle);
  return (
    mapped ||
    (offer.version === 1 && isPaidPlan(offer.plan_id)
      ? priceIdFor(env, offer.plan_id, cycle)
      : null)
  );
}
export function storedTier(planId: string): PlanTier {
  return planId === 'free' || planId === 'ultra' ? planId : 'pro';
}
export function usageMonth(now = Date.now()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
  }).format(now);
}
const civilTime = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
  hourCycle: 'h23',
});
function civilDate(instant: number) {
  const parts = Object.fromEntries(
    civilTime.formatToParts(instant).map(({ type, value }) => [type, Number(value)]),
  );
  return new Date(
    Date.UTC(
      parts.year ?? 0,
      (parts.month ?? 1) - 1,
      parts.day ?? 1,
      parts.hour ?? 0,
      parts.minute ?? 0,
      parts.second ?? 0,
      parts.fractionalSecond ?? 0,
    ),
  );
}
export function usageWindow(
  tenant: Pick<Tenant, 'quota_anchor_at' | 'quota_bridge_at'>,
  now = Date.now(),
) {
  const local = civilDate(now);
  const anchor = Date.parse(tenant.quota_anchor_at || '');
  const bridge = Date.parse(tenant.quota_bridge_at || '');
  if (!Number.isFinite(anchor) || now < anchor) {
    const next = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1);
    return {
      key: usageMonth(now),
      carry: null,
      resetAt: new Date(next + 3 * 3600000).toISOString(),
    };
  }
  const base = civilDate(anchor);
  const boundary = (shift: number) => {
    const month = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + shift, 1));
    const lastDay = new Date(
      Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0),
    ).getUTCDate();
    const wall = Date.UTC(
      month.getUTCFullYear(),
      month.getUTCMonth(),
      Math.min(base.getUTCDate(), lastDay),
      base.getUTCHours(),
      base.getUTCMinutes(),
      base.getUTCSeconds(),
      base.getUTCMilliseconds(),
    );
    const guess = wall + 3 * 3600000;
    return guess + wall - civilDate(guess).getTime();
  };
  const shift = now < boundary(0) ? -1 : 0;
  const start = Math.max(anchor, boundary(shift)),
    end = boundary(shift + 1);
  return {
    key: new Date(start).toISOString(),
    carry: bridge >= start && bridge < end ? usageMonth(bridge) : null,
    resetAt: new Date(end).toISOString(),
  };
}

const usageMetrics = ['responses', 'transcription', 'images', 'voice'] as const;
export function quotaContext(tenant: TenantRow, now: number) {
  const plan = effectivePlan(tenant, now);
  const limits = activeOffer(tenant, now) || PLANS[plan as PlanTier] || PLANS.free;
  const graceEnd = graceUntil(tenant, now);
  const graceFrom = graceEnd ? new Date(tenant.subscription_ends_at!).toISOString() : null;
  const window = usageWindow(tenant, now);
  const paidWindow = graceEnd ? usageWindow(tenant, Date.parse(graceFrom!) - 1) : window;
  return { limits, graceEnd, graceFrom, window, paidWindow };
}
export async function reservePlanUsage(
  env: Env,
  tenant: Tenant,
  metric: PlanMetric,
  requestId: string,
  amount = 1,
) {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('INVALID_USAGE_AMOUNT');
  const previous = await findPlanUsageStatus(env.DB, tenant.id, metric, requestId);
  if (previous && previous.status !== 'released')
    return previous.status === 'completed' ? 'replay' : 'pending';
  // Resolve the tier at reservation time; a queue job may cross a renewal
  // boundary while downloading media or waiting for a provider.
  const current = await findTenantWithOffer(env.DB, tenant.id);
  if (current?.active !== 1) return 'limit';
  const now = Date.now(),
    context = quotaContext(current, now);
  const limit = context.limits[metric];
  try {
    if (previous?.status === 'released')
      await deleteReleasedPlanUsage(env.DB, tenant.id, metric, requestId);
    const result = await reservePlanUsageRow(env.DB, {
      tenantId: tenant.id,
      windowKey: context.window.key,
      metric,
      requestId,
      amount,
      limit,
      reservedAt: new Date(now).toISOString(),
      carryMonth: context.paidWindow.carry,
      graceFrom: context.graceFrom,
      graceLimit: context.graceEnd && limit === null ? PLANS.free[metric] : null,
      billingEventAt: current.billing_event_at ?? null,
      quotaAnchorAt: current.quota_anchor_at ?? null,
      paidAccessRevoked: current.paid_access_revoked ?? 0,
      renewalCanceledAt: current.renewal_canceled_at ?? null,
      autoRenew: current.auto_renew ?? 1,
      planOfferId: current.plan_offer_id ?? null,
      planTier: current.plan_tier ?? null,
      baseMonth: context.paidWindow.key,
      ownerUserId: current.owner_user_id ?? null,
    });
    if (!result.meta.changes) throw new Error('PLAN_CHANGED');
    return 'reserved';
  } catch (error) {
    if (String(error).includes('WORKSPACE_PLAN_LIMIT')) return 'workspace_limit';
    if (String(error).includes('PLAN_LIMIT')) return 'limit';
    if (String(error).includes('UNIQUE')) return 'pending';
    throw error;
  }
}
export async function finishPlanUsage(
  env: Env,
  tenantId: string,
  metric: PlanMetric,
  requestId: string,
  release = false,
) {
  await updatePlanUsageStatus(
    env.DB,
    tenantId,
    metric,
    requestId,
    release ? 'released' : 'completed',
  );
}
export async function planUsage(env: Env, tenant: Tenant, userId?: number): Promise<BillingUsage> {
  const targetUserId =
    tenant.owner_user_id || userId || (await findTenantOwnerUserId(env.DB, tenant.id));
  const { window, paidWindow, limits, graceEnd, graceFrom } = quotaContext(tenant, Date.now());
  const results = await listPlanUsageTotals(env.DB, {
    targetUserId: targetUserId ?? null,
    paidWindowKey: paidWindow.key,
    paidWindowCarry: paidWindow.carry,
    graceFrom,
    tenantId: tenant.id,
  });
  const used: BillingUsage['used'] = {};
  const businesses = new Map<string, BillingUsage['businesses'][number]>();
  for (const row of results) {
    const amount = graceEnd && limits[row.metric] === null ? row.grace_used : row.used;
    used[row.metric] = (used[row.metric] ?? 0) + amount;
    const business = businesses.get(row.tenant_id) ?? {
      id: row.tenant_id,
      name: row.name || 'Negócio excluído',
      used: {},
    };
    business.used[row.metric] = amount;
    businesses.set(row.tenant_id, business);
  }
  const available = Object.fromEntries(
    usageMetrics.map((metric) => {
      const limit = graceEnd && limits[metric] === null ? PLANS.free[metric] : limits[metric];
      return [metric, limit === null ? null : Math.max(0, limit - (used[metric] || 0))];
    }),
  ) as BillingUsage['available'];
  return {
    month: window.key,
    reset_at: graceEnd ? null : window.resetAt,
    grace_until: graceEnd ? new Date(graceEnd).toISOString() : null,
    limits,
    used,
    available,
    businesses: [...businesses.values()],
  };
}
