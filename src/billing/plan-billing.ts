import { AppError } from '../shared/errors';
import type { Env, Tenant } from '../shared/types';
import type { BillingActionInput } from './billing-contract';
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
  type PlanOffer,
} from './plans';
import {
  downgradeTenantToFreePlan,
  findTenantOwnerUserId,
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
  confirmCheckout,
  confirmPaymentMethod,
  openStripePortal,
  previewOrStartCheckout,
  startPaymentMethodSetup,
} from './stripe-sessions';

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

export async function getBillingSummary(env: Env, tenant: Tenant, userId?: number) {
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
    publishable_key: available ? env.STRIPE_PUBLISHABLE_KEY : null,
    environment: stripeEnvironment(env),
    plans,
    plan: effectivePlan(tenant),
    current_offer: current,
    paid_plan: tenant.plan_tier,
    status: tenant.billing_status ?? null,
    usage,
    billing_cycle: tenant.billing_cycle ?? null,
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

export async function runBillingAction(
  env: Env,
  tenant: Tenant,
  path: string,
  body: BillingActionInput,
  url: URL,
  userId?: number,
): Promise<{ data: unknown; noStore?: boolean }> {
  if (path === '/api/billing/portal') {
    return { data: await openStripePortal(env, tenant, url), noStore: true };
  }

  if (path === '/api/billing/free') {
    const unavailable = () =>
      new AppError(409, 'FREE_UNAVAILABLE', 'O Free fica disponível após o fim do plano pago.');
    if (!canSelectFree(tenant)) throw unavailable();
    try {
      return await withBillingLock(env, tenant.id, async () => {
        const targetUserId =
          userId || tenant.owner_user_id || (await findTenantOwnerUserId(env.DB, tenant.id));
        const downgraded = await downgradeTenantToFreePlan(env.DB, tenant.id, targetUserId ?? null);
        if (!downgraded) throw unavailable();
        return { data: { success: true } };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(409, undefined, 'Há uma alteração em processamento. Aguarde.');
    }
  }

  const requiresCatalog = path === '/api/billing/checkout' || path === '/api/billing/preview';
  if (!(requiresCatalog ? await billingEnabled(env) : stripeCheckoutAvailable(env))) {
    throw new AppError(503, undefined, 'O pagamento está temporariamente indisponível.');
  }

  try {
    return await withBillingLock(env, tenant.id, async () => {
      tenant = (await getBillingTenantById(env.DB, tenant.id))!;

      if (path === '/api/billing/confirm') {
        return { data: await confirmCheckout(env, tenant, body), noStore: true };
      }

      if (path === '/api/billing/payment-method') {
        return { data: await startPaymentMethodSetup(env, tenant, userId), noStore: true };
      }

      if (path === '/api/billing/payment-method/confirm') {
        return { data: await confirmPaymentMethod(env, tenant, body), noStore: true };
      }

      if (
        [
          '/api/billing/accept-offer',
          '/api/billing/preview-offer',
          '/api/billing/checkout',
          '/api/billing/preview',
        ].includes(path) &&
        (await hasOpenBillingReview(env.DB, tenant.id))
      ) {
        throw new AppError(
          409,
          undefined,
          'Há uma alteração de cobrança em análise. Confira os detalhes na Stripe ou fale com o suporte.',
        );
      }

      if (path === '/api/billing/accept-offer') {
        if (
          !userId ||
          body.id === undefined ||
          body.offer_id === undefined ||
          body.fingerprint === undefined
        ) {
          throw new AppError(400, undefined, 'Oferta inválida.');
        }
        return {
          data: await acceptMigration(
            env,
            tenant,
            body.id,
            userId,
            body.offer_id,
            body.fingerprint,
          ),
          noStore: true,
        };
      }
      if (path === '/api/billing/preview-offer') {
        if (body.id === undefined) throw new AppError(400, undefined, 'Oferta inválida.');
        return { data: await previewMigration(env, tenant, body.id), noStore: true };
      }
      if (path === '/api/billing/undo-change') {
        const change = await openChange(env, tenant.id, userId);
        if (change?.status !== 'applied' || change.plan_tier === 'free')
          throw new Error('RENEWAL_LOCKED');
        await markPlanChangeUndoRequested(env.DB, change.id);
        await undoChange(env, tenant, change);
        return { data: { success: true } };
      }
      if (path === '/api/billing/renewal') {
        return { data: await changeRenewal(env, tenant, body, userId) };
      }

      if (!['/api/billing/checkout', '/api/billing/preview'].includes(path)) {
        throw new AppError(404, undefined, 'Rota não encontrada.');
      }
      return await previewOrStartCheckout(env, tenant, body, url, userId);
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    const code = String(error);
    if (code.includes('RENEWAL_DISABLED')) {
      throw new AppError(
        409,
        'RENEWAL_DISABLED',
        'Seu plano termina ao fim do período pago. Reative a renovação automática na página Plano antes de agendar uma troca.',
      );
    }
    if (code.includes('UNSAFE_PREVIEW')) {
      throw new AppError(
        409,
        'PLAN_CHANGE_UNAVAILABLE',
        'Não foi possível confirmar essa frequência para a data atual de renovação. Tente outra frequência.',
      );
    }
    if (code.includes('CHECKOUT_PROCESSING')) {
      throw new AppError(
        409,
        'PAYMENT_PENDING',
        'Estamos conferindo o pagamento já iniciado. O plano será atualizado após a confirmação.',
      );
    }
    if (code.includes('UNSAFE_CANCELLATION')) {
      throw new AppError(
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
    throw new AppError(status, undefined, message);
  }
}

export { checkedPrice, preview } from './plan-preview';
export { applyPlanChange, saveChange } from './plan-changes';
export { reconcilePlanChanges } from './plan-reconciliation';
