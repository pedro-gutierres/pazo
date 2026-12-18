import { AppError } from '../shared/errors';
import type { Env, Tenant } from '../shared/types';
import type {
  AcceptOfferInput,
  BillingCycle,
  BillingPreview,
  BillingSummary,
  CheckoutInput,
  PlanOffer,
} from './billing-contract';
import { acceptMigration, migrationSummary, previewMigration } from './offer-migrations';
import { changeRenewal, openChange, undoChange } from './plan-changes';
import { markPlanChangeUndoRequested } from './plan-changes-repo';
import {
  activeOffer,
  effectivePlan,
  getOffer,
  isPaidPlan,
  offerPriceId,
  PLANS,
  planUsage,
  publishedOffers,
} from './plans';
import {
  downgradeTenantToFreePlan,
  getBillingTenantById,
  hasOpenBillingReview,
} from './plans-repo';
import {
  StripeApiError,
  stripeCheckoutAvailable,
  stripeEnvironment,
  withBillingLock,
} from './stripe-client';
import {
  confirmPaymentMethod,
  removePaymentMethod,
  setMainPaymentMethod,
  startPaymentMethodSetup,
} from './stripe-payments';
import { confirmCheckout, previewCheckout, startCheckout } from './stripe-sessions';

export { stripeCheckoutAvailable };

export async function billingEnabled(env: Env, plans?: Record<string, PlanOffer>) {
  if (!stripeCheckoutAvailable(env)) return false;
  const paid = Object.values(plans || (await publishedOffers(env.DB))).filter(
    (offer) => offer.plan_id !== 'free',
  );
  const prices = await Promise.all(
    paid.flatMap((offer) =>
      (['monthly', 'yearly'] as const).map((cycle) => offerPriceId(env, offer, cycle)),
    ),
  );
  return paid.length > 0 && prices.every(Boolean);
}

function canSelectFree(tenant: Tenant) {
  const hasPaidPeriod = Date.parse(tenant.subscription_ends_at || '') > Date.now();
  return !hasPaidPeriod && (!tenant.stripe_subscription_id || tenant.billing_status === 'canceled');
}

export async function getBillingSummary(
  env: Env,
  tenant: Tenant,
  userId?: number,
): Promise<BillingSummary> {
  const change = await openChange(env, tenant.id, userId);
  const pending =
    change?.plan_tier === 'free' && Date.parse(change.effective_at) <= Date.now() ? null : change;
  const offer = pending?.offer_id ? await getOffer(env.DB, pending.offer_id) : null;
  const plans = await publishedOffers(env.DB);
  const current = activeOffer(tenant);
  const usage = await planUsage(env, tenant, userId);
  const [migration, review] = await Promise.all([
    migrationSummary(env, tenant.id),
    hasOpenBillingReview(env.DB, tenant.id),
  ]);
  const cancelingChange = Boolean(
    tenant.renewal_canceled_at && pending && isPaidPlan(pending.plan_tier),
  );
  const available = stripeCheckoutAvailable(env);
  return {
    enabled: await billingEnabled(env, plans),
    can_open_portal: available && Boolean(tenant.stripe_customer_id),
    can_manage_payment_method: available && Boolean(tenant.stripe_customer_id),
    environment: stripeEnvironment(env),
    plans,
    plan: effectivePlan(tenant),
    current_offer: current,
    status: tenant.billing_status ?? null,
    usage,
    billing_cycle: (tenant.billing_cycle as BillingCycle | null | undefined) ?? null,
    migration,
    review: Boolean(review),
    next_charge_at: tenant.billing_next_at ?? tenant.subscription_ends_at ?? null,
    can_select_free: canSelectFree(tenant),
    selected: Boolean(tenant.plan_tier || tenant.commercial_status === 'free'),
    ends_at: tenant.subscription_ends_at ?? null,
    auto_renew: Boolean(
      tenant.stripe_subscription_id &&
        ['active', 'past_due'].includes(tenant.billing_status || '') &&
        !tenant.renewal_canceled_at &&
        (tenant.auto_renew || pending?.status === 'applied'),
    ),
    renewal_canceled: Boolean(tenant.renewal_canceled_at || tenant.billing_status === 'canceled'),
    canceling_change: cancelingChange,
    has_subscription: Boolean(tenant.stripe_subscription_id),
    pending: pending
      ? {
          plan: offer?.plan_id || pending.plan_tier,
          name: offer?.name || PLANS[pending.plan_tier].name,
          cycle: pending.billing_cycle,
          effective_at: pending.effective_at,
          status: pending.undo_requested ? 'undoing' : pending.status,
          amount: pending.expected_amount ?? null,
        }
      : null,
  };
}

/** Quem está mudando a cobrança: o titular e o negócio que serve de endereço da assinatura. */
export interface BillingOwner {
  env: Env;
  tenant: Tenant;
  userId: number;
}

export async function selectFreePlan({
  env,
  tenant,
  userId,
}: BillingOwner): Promise<{ success: true }> {
  const unavailable = () =>
    new AppError(409, 'FREE_UNAVAILABLE', 'O Free fica disponível após o fim do plano pago.');
  if (!canSelectFree(tenant)) throw unavailable();
  try {
    return await withBillingLock(env, tenant.id, async () => {
      if (!(await downgradeTenantToFreePlan(env.DB, tenant.id, userId))) throw unavailable();
      return { success: true };
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(409, undefined, 'Há uma alteração em processamento. Aguarde.');
  }
}

/** Explica ao dono por que a Stripe ou o estado do plano impediu a alteração. */
function billingFailure(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const code = String(error);
  if (code.includes('RENEWAL_DISABLED')) {
    return new AppError(
      409,
      'RENEWAL_DISABLED',
      'Seu plano termina ao fim do período pago. Reative a renovação automática na página Plano antes de agendar uma troca.',
    );
  }
  if (code.includes('UNSAFE_PREVIEW')) {
    return new AppError(
      409,
      'PLAN_CHANGE_UNAVAILABLE',
      'Não foi possível confirmar essa frequência para a data atual de renovação. Tente outra frequência.',
    );
  }
  if (code.includes('CHECKOUT_PROCESSING')) {
    return new AppError(
      409,
      'PAYMENT_PENDING',
      'Estamos conferindo o pagamento já iniciado. O plano será atualizado após a confirmação.',
    );
  }
  if (code.includes('UNSAFE_CANCELLATION')) {
    return new AppError(
      409,
      undefined,
      'A renovação foi desativada. Ainda estamos conferindo a remoção da troca de plano na Stripe.',
    );
  }
  const message = code.includes('PRICE_MISMATCH')
    ? 'O preço configurado na Stripe não corresponde ao plano. Pagamento indisponível.'
    : code.includes('RENEWAL_LOCKED')
      ? 'A renovação está em processamento ou o plano precisa ser regularizado. Tente novamente após a atualização do período.'
      : code.includes('BILLING_BUSY')
        ? 'Há uma alteração em processamento. Aguarde a confirmação do plano.'
        : 'Não foi possível confirmar a alteração do plano. Confira o status antes de tentar novamente.';
  const status = code.includes('PRICE_MISMATCH')
    ? 503
    : error instanceof StripeApiError && error.status >= 500
      ? 502
      : 409;
  return new AppError(status, undefined, message);
}

/** Uma alteração por vez em cada negócio, com o plano relido depois de ganhar a vez. */
async function changeBilling<T>(
  { env, tenant }: BillingOwner,
  available: boolean,
  change: (current: Tenant) => Promise<T>,
): Promise<T> {
  if (!available) {
    throw new AppError(503, undefined, 'O pagamento está temporariamente indisponível.');
  }
  try {
    return await withBillingLock(env, tenant.id, async () =>
      change((await getBillingTenantById(env.DB, tenant.id))!),
    );
  } catch (error) {
    throw billingFailure(error);
  }
}

async function requireNoReview(env: Env, tenantId: string) {
  if (await hasOpenBillingReview(env.DB, tenantId)) {
    throw new AppError(
      409,
      undefined,
      'Há uma alteração de cobrança em análise. Confira os detalhes na Stripe ou fale com o suporte.',
    );
  }
}

export async function previewPlan(
  owner: BillingOwner,
  body: CheckoutInput,
): Promise<BillingPreview> {
  const { env } = owner;
  return changeBilling(owner, await billingEnabled(env), async (tenant) => {
    await requireNoReview(env, tenant.id);
    return (await previewCheckout(env, tenant, body)).summary;
  });
}

export async function checkoutPlan(owner: BillingOwner, body: CheckoutInput, url: URL) {
  const { env, userId } = owner;
  return changeBilling(owner, await billingEnabled(env), async (tenant) => {
    await requireNoReview(env, tenant.id);
    return startCheckout(env, tenant, body, url, userId);
  });
}

export function confirmPlanCheckout(owner: BillingOwner, sessionId: string) {
  const { env } = owner;
  return changeBilling(owner, stripeCheckoutAvailable(env), (tenant) =>
    confirmCheckout(env, tenant, sessionId),
  );
}

export function startPaymentMethodChange(owner: BillingOwner) {
  const { env, userId } = owner;
  return changeBilling(owner, stripeCheckoutAvailable(env), (tenant) =>
    startPaymentMethodSetup(env, tenant, userId),
  );
}

export function confirmPaymentMethodChange(owner: BillingOwner, setupIntentId: string) {
  const { env } = owner;
  return changeBilling(owner, stripeCheckoutAvailable(env), (tenant) =>
    confirmPaymentMethod(env, tenant, setupIntentId),
  );
}

export function changeMainPaymentMethod(owner: BillingOwner, id: string) {
  const { env } = owner;
  return changeBilling(owner, stripeCheckoutAvailable(env), (tenant) =>
    setMainPaymentMethod(env, tenant, id),
  );
}

export function deletePaymentMethod(owner: BillingOwner, id: string) {
  const { env } = owner;
  return changeBilling(owner, stripeCheckoutAvailable(env), (tenant) =>
    removePaymentMethod(env, tenant, id),
  );
}

export function undoScheduledChange(owner: BillingOwner): Promise<{ success: true }> {
  const { env, userId } = owner;
  return changeBilling(owner, stripeCheckoutAvailable(env), async (tenant) => {
    const change = await openChange(env, tenant.id, userId);
    if (change?.status !== 'applied' || change.plan_tier === 'free')
      throw new Error('RENEWAL_LOCKED');
    await markPlanChangeUndoRequested(env.DB, change.id);
    await undoChange(env, tenant, change);
    return { success: true };
  });
}

export function setPlanRenewal(owner: BillingOwner, enabled: boolean) {
  const { env, userId } = owner;
  return changeBilling(owner, stripeCheckoutAvailable(env), (tenant) =>
    changeRenewal(env, tenant, enabled, userId),
  );
}

export function previewNewOffer(owner: BillingOwner, migrationId: string): Promise<BillingPreview> {
  const { env } = owner;
  return changeBilling(owner, stripeCheckoutAvailable(env), async (tenant) => {
    await requireNoReview(env, tenant.id);
    return previewMigration(env, tenant, migrationId);
  });
}

export function acceptNewOffer(owner: BillingOwner, input: AcceptOfferInput) {
  const { env, userId } = owner;
  return changeBilling(owner, stripeCheckoutAvailable(env), async (tenant) => {
    await requireNoReview(env, tenant.id);
    return acceptMigration(env, tenant, input, userId);
  });
}

export { checkedPrice, preview } from './plan-preview';
export { applyPlanChange, saveChange } from './plan-changes';
export { reconcilePlanChanges } from './plan-reconciliation';
