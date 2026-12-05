import type { Env, Tenant } from '../shared/types';
import { jsonResponse } from '../shared/http';
import {
  type StripeWebhookEvent,
  invoiceSubscriptionId,
  stripeId,
  type StripeSubscription,
  stripeRequest,
  subscriptionItem,
  subscriptionPeriod,
  unixToIso,
} from './stripe-client';
import { riskEvents, processRiskEvent, review } from './stripe-risk';
import { eventMetadata } from './stripe-event-contract';
import { getTenantById } from '../account';
import { offerForPrice, storedTier } from './plans';
import { verifyPaidInvoice } from './stripe-invoice';
import { notifySubscriptionConfirmation } from './subscription-notifications';
import { logError } from '../shared/log';
import {
  applyStripeSubscriptionEventBatch,
  findCheckoutIntentById,
  findCheckoutIntentByTransactionId,
  findLatestCheckoutIntentForTenant,
  findTenantIdBySubscriptionAndCustomer,
  hasProcessedBillingEvent,
} from './stripe-events-repo';

function mapStripeSubscriptionStatus(
  status: unknown,
): 'active' | 'past_due' | 'paused' | 'canceled' | 'incomplete' | null {
  switch (status) {
    case 'active':
    case 'trialing':
      return 'active';
    case 'past_due':
      return 'past_due';
    case 'paused':
      return 'paused';
    case 'canceled':
    case 'unpaid':
    case 'incomplete_expired':
      return 'canceled';
    case 'incomplete':
      return 'incomplete';
    default:
      return null;
  }
}

export async function processStripeEvent(rawEvent: unknown, env: Env) {
  if (!rawEvent || typeof rawEvent !== 'object') {
    return jsonResponse({ error: 'Evento inválido.' }, 400);
  }
  const event = rawEvent as Partial<StripeWebhookEvent>;
  if (typeof event.type === 'string' && riskEvents.has(event.type)) {
    return processRiskEvent(env, event as StripeWebhookEvent);
  }

  const type = String(event.type || '');
  const isCheckout =
    type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded';
  const isInvoice = type === 'invoice.paid' || type === 'invoice.payment_failed';
  const isSubscription =
    type === 'customer.subscription.created' ||
    type === 'customer.subscription.updated' ||
    type === 'customer.subscription.deleted';
  if (!isCheckout && !isInvoice && !isSubscription) return jsonResponse({ received: true });

  const obj = event.data?.object;
  if (
    typeof event.id !== 'string' ||
    typeof event.created !== 'number' ||
    !Number.isFinite(event.created) ||
    !obj
  ) {
    return jsonResponse({ error: 'Evento inválido.' }, 400);
  }

  const objMeta = eventMetadata(obj);
  const rawSubId = isSubscription
    ? obj.id
    : isInvoice
      ? invoiceSubscriptionId(obj)
      : stripeId(obj.subscription);
  if (isCheckout && obj.payment_status === 'unpaid') {
    // Async payment methods (e.g. boleto) arrive completed before async_payment_succeeded.
    return jsonResponse({ received: true });
  }
  if (!rawSubId || !String(rawSubId).startsWith('sub_')) {
    return jsonResponse({ error: 'Pagamento sem assinatura reconhecida.' }, 409);
  }

  // Load or resolve checkout intent / tenant.
  const intentId = typeof objMeta.checkout_intent === 'string' ? objMeta.checkout_intent : null;
  let intent = intentId ? await findCheckoutIntentById(env.DB, intentId) : null;
  if (!intent && isCheckout && typeof obj.id === 'string') {
    intent = await findCheckoutIntentByTransactionId(env.DB, obj.id);
  }

  let tenant: Tenant | null = null;
  if (intent) {
    if (objMeta.tenant_id && intent.tenant_id !== objMeta.tenant_id) {
      return jsonResponse({ error: 'Contratação não reconhecida.' }, 409);
    }
    tenant = await getTenantById(env.DB, intent.tenant_id);
  } else {
    const custId = stripeId(obj.customer);
    const tenantRow = await findTenantIdBySubscriptionAndCustomer(env.DB, rawSubId, custId ?? '');
    if (tenantRow) {
      if (objMeta.tenant_id && tenantRow.id !== objMeta.tenant_id) {
        return jsonResponse({ error: 'Contratação não reconhecida.' }, 409);
      }
      tenant = await getTenantById(env.DB, tenantRow.id);
      if (tenant) {
        intent = await findLatestCheckoutIntentForTenant(env.DB, tenant.id);
      }
    }
  }
  if (!tenant) return jsonResponse({ error: 'Vínculo de assinatura inválido.' }, 409);

  const duplicate = await hasProcessedBillingEvent(env.DB, event.id);
  if (duplicate) return jsonResponse({ received: true });

  // Always verify Subscription against Stripe API for checkout/invoice events.
  let sub: StripeSubscription = obj as StripeSubscription;
  if (!isSubscription) {
    if (!env.STRIPE_SECRET_KEY)
      return jsonResponse({ error: 'Conferência de pagamento indisponível.' }, 503);
    try {
      sub = await stripeRequest<StripeSubscription>(
        env,
        `/subscriptions/${encodeURIComponent(rawSubId)}`,
        undefined,
        'GET',
        { timeoutMs: 1500 },
      );
    } catch {
      return jsonResponse(
        { error: 'Não foi possível conferir a assinatura. A notificação deve ser reenviada.' },
        502,
      );
    }
  }

  const subCustomerId = stripeId(sub.customer);
  if (!sub?.id?.startsWith('sub_') || !subCustomerId?.startsWith('cus_')) {
    return jsonResponse({ error: 'Vínculo de assinatura inválido.' }, 409);
  }
  if (sub.metadata?.tenant_id && sub.metadata.tenant_id !== tenant.id) {
    return jsonResponse({ error: 'Vínculo de assinatura inválido.' }, 409);
  }
  if (intent && sub.metadata?.checkout_intent && sub.metadata.checkout_intent !== intent.id) {
    return jsonResponse({ error: 'Vínculo de assinatura inválido.' }, 409);
  }
  if (!intent && sub.metadata?.checkout_intent) {
    intent = await findCheckoutIntentById(env.DB, sub.metadata.checkout_intent);
    if (!intent || intent.tenant_id !== tenant.id)
      return jsonResponse({ error: 'Contratação não reconhecida.' }, 409);
  }

  if (
    tenant.stripe_subscription_id &&
    tenant.stripe_subscription_id !== sub.id &&
    tenant.billing_status !== 'canceled'
  ) {
    if (isCheckout || type === 'invoice.paid')
      await review(env, tenant.id, obj.id || sub.id, 'duplicate_subscription');
    return jsonResponse({ error: 'Vínculo de assinatura inválido.' }, 409);
  }

  const subItem = subscriptionItem(sub);
  const knownPriceId = stripeId(subItem?.price);
  const selectedPrice =
    subItem && (subItem.quantity ?? 1) === 1 && knownPriceId
      ? await offerForPrice(env, knownPriceId)
      : null;
  if (!selectedPrice) {
    if (isCheckout || type === 'invoice.paid')
      await review(env, tenant.id, obj.id || sub.id, 'unknown_price');
    return jsonResponse({ error: 'Preço não reconhecido.' }, 409);
  }

  if (
    tenant.stripe_subscription_id !== sub.id &&
    intent?.plan_tier &&
    ((intent.offer_id
      ? selectedPrice.id !== intent.offer_id
      : storedTier(selectedPrice.plan_id) !== intent.plan_tier) ||
      selectedPrice.cycle !== intent.billing_cycle)
  ) {
    return jsonResponse({ error: 'Preço divergente do checkout.' }, 409);
  }

  const mappedStatus = mapStripeSubscriptionStatus(sub.status);
  if (!mappedStatus) return jsonResponse({ error: 'Condição de assinatura não reconhecida.' }, 400);

  const requiresPayment = type === 'invoice.paid' || isCheckout;
  const receipt = await verifyPaidInvoice({
    env,
    tenant,
    sub,
    subCustomerId,
    intent,
    knownPriceId,
    targetInvoiceId: isInvoice ? obj.id : isCheckout ? stripeId(obj.invoice) : null,
    requiresPayment,
    sessionMatchesIntent:
      !isCheckout || !intent?.transaction_id || obj.id === intent.transaction_id,
    shouldVerifyPaidInvoice: mappedStatus === 'active' || requiresPayment,
  });
  if (receipt instanceof Response) return receipt;
  const { paidAmount, invoice } = receipt;
  let { paidEnd, paidStart, paidPlan, paidPriceId, transactionId } = receipt;

  // Never erase a previously paid period when a renewal fails or cancels.
  if (
    tenant.stripe_subscription_id === sub.id &&
    tenant.subscription_ends_at &&
    (!paidEnd || Date.parse(tenant.subscription_ends_at) > Date.parse(paidEnd))
  ) {
    paidEnd = tenant.subscription_ends_at;
    paidStart = tenant.subscription_starts_at || null;
    paidPriceId = tenant.plan_price_id || null;
    paidPlan = null;
    transactionId = null;
  }

  const active = paidEnd !== null && Date.parse(paidEnd) > Date.now();
  const pending = mappedStatus === 'active' && !active;
  const commercialStatus = active
    ? 'active'
    : pending && tenant.commercial_status !== 'active'
      ? tenant.commercial_status || 'free'
      : 'ended';
  const storedBillingStatus = mappedStatus === 'incomplete' ? 'past_due' : mappedStatus;

  const period = subscriptionPeriod(sub);
  const subEndIso = unixToIso(period.end);
  const cancelAtEnd = Boolean(sub.cancel_at_period_end);
  const renewalCanceledAt = cancelAtEnd ? subEndIso || paidEnd : null;
  const nextBilledAt = !cancelAtEnd && mappedStatus === 'active' ? subEndIso || paidEnd : null;
  const occurred = new Date(event.created * 1000).toISOString();
  const targetUserId =
    intent?.user_id || Number(sub.metadata?.user_id || 0) || tenant.owner_user_id;
  const cycle =
    paidPlan?.cycle || tenant.billing_cycle || intent?.billing_cycle || selectedPrice.cycle;
  const planStatusValue = active
    ? 'active'
    : pending
      ? tenant.plan_status || 'active'
      : storedBillingStatus === 'past_due'
        ? 'past_due'
        : 'canceled';

  try {
    await applyStripeSubscriptionEventBatch(env.DB, {
      eventId: event.id,
      eventType: type,
      isPaidEvent: isCheckout || type === 'invoice.paid',
      tenantId: tenant.id,
      targetUserId,
      subscriptionId: sub.id,
      customerId: subCustomerId,
      commercialStatus,
      planStatusValue,
      storedBillingStatus,
      cycle,
      occurred,
      renewalCanceledAt,
      nextBilledAt,
      intentId: intent?.id ?? null,
      intentAutoRenew: intent?.auto_renew ?? 1,
      transactionId,
      paymentIntentId: stripeId(invoice?.payment_intent),
      paidPlanId: paidPlan?.id ?? null,
      paidPlanTier: paidPlan ? storedTier(paidPlan.plan_id) : null,
      paidPlanCycle: paidPlan?.cycle ?? null,
      paidPriceId,
      paidStart,
      paidEnd,
      paidAmount,
    });

    if (transactionId && paidPlan) {
      notifySubscriptionConfirmation(env, tenant.id, paidPlan.name, paidPlan.cycle, paidEnd).catch(
        (error) => {
          logError('SUBSCRIPTION_EMAIL_FAILED', { tenant_id: tenant.id, error });
        },
      );
    }
    return jsonResponse({ received: true });
  } catch (error) {
    if (String(error).includes('UNIQUE') && (await hasProcessedBillingEvent(env.DB, event.id))) {
      return jsonResponse({ received: true });
    }
    logError('STRIPE_WEBHOOK', { error, details: { event_id: event.id } });
    return jsonResponse({ error: 'Falha ao registrar evento.' }, 500);
  }
}
