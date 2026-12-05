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
import {
  riskEvents,
  processRiskEvent,
  review,
  refreshRevocation,
  refreshUserRevocation,
} from './stripe-risk';
import { eventMetadata, type CheckoutIntentRow } from './stripe-event-contract';
import { getTenantById } from '../account';
import { offerForPrice, storedTier } from './plans';
import { verifyPaidInvoice } from './stripe-invoice';
import { notifySubscriptionConfirmation } from './subscription-notifications';
import { logError } from '../shared/log';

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
  let intent = intentId
    ? await env.DB.prepare('SELECT * FROM checkout_intents WHERE id=?1')
        .bind(intentId)
        .first<CheckoutIntentRow>()
    : null;
  if (!intent && isCheckout && typeof obj.id === 'string') {
    intent = await env.DB.prepare('SELECT * FROM checkout_intents WHERE transaction_id=?1')
      .bind(obj.id)
      .first<CheckoutIntentRow>();
  }

  let tenant: Tenant | null = null;
  if (intent) {
    if (objMeta.tenant_id && intent.tenant_id !== objMeta.tenant_id) {
      return jsonResponse({ error: 'Contratação não reconhecida.' }, 409);
    }
    tenant = await getTenantById(env.DB, intent.tenant_id);
  } else {
    const custId = stripeId(obj.customer);
    const tenantRow = await env.DB.prepare(
      'SELECT id FROM tenants WHERE stripe_subscription_id=?1 AND stripe_customer_id=?2 LIMIT 1',
    )
      .bind(rawSubId, custId ?? '')
      .first<{ id: string }>();
    if (tenantRow) {
      if (objMeta.tenant_id && tenantRow.id !== objMeta.tenant_id) {
        return jsonResponse({ error: 'Contratação não reconhecida.' }, 409);
      }
      tenant = await getTenantById(env.DB, tenantRow.id);
      if (tenant) {
        intent = await env.DB.prepare(
          'SELECT * FROM checkout_intents WHERE tenant_id=?1 ORDER BY created_at DESC LIMIT 1',
        )
          .bind(tenant.id)
          .first<CheckoutIntentRow>();
      }
    }
  }
  if (!tenant) return jsonResponse({ error: 'Vínculo de assinatura inválido.' }, 409);

  const duplicate = await env.DB.prepare('SELECT event_id FROM billing_events WHERE event_id=?1')
    .bind(event.id)
    .first();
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
    intent = await env.DB.prepare('SELECT * FROM checkout_intents WHERE id=?1')
      .bind(sub.metadata.checkout_intent)
      .first<CheckoutIntentRow>();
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
    await env.DB.batch([
      ...(transactionId && paidPlan
        ? [
            env.DB.prepare(`INSERT OR IGNORE INTO billing_payments(transaction_id,tenant_id,subscription_id,offer_id,price_id,starts_at,ends_at,amount,user_id,payment_intent_id)
          VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)`).bind(
              transactionId,
              tenant.id,
              sub.id,
              paidPlan.id,
              paidPriceId,
              paidStart,
              paidEnd,
              paidAmount,
              targetUserId ?? null,
              stripeId(invoice?.payment_intent),
            ),
          ]
        : []),
      ...(transactionId
        ? [
            env.DB.prepare(`UPDATE tenants SET paid_transaction_id=?2
          WHERE id=?1 AND stripe_subscription_id=?3 AND paid_transaction_id IS NULL
            AND julianday(subscription_ends_at)=julianday(?4) AND plan_price_id=?5`).bind(
              tenant.id,
              transactionId,
              sub.id,
              paidEnd,
              paidPriceId,
            ),
          ]
        : []),
      ...(transactionId && targetUserId
        ? [
            env.DB.prepare(`UPDATE users SET paid_transaction_id=?2
          WHERE id=?1 AND stripe_subscription_id=?3 AND paid_transaction_id IS NULL
            AND julianday(subscription_ends_at)=julianday(?4) AND plan_price_id=?5`).bind(
              targetUserId,
              transactionId,
              sub.id,
              paidEnd,
              paidPriceId,
            ),
          ]
        : []),
      env.DB.prepare(`UPDATE tenants SET stripe_customer_id=?4,stripe_subscription_id=?5,
        subscription_ends_at=?6,billing_cycle=?7,billing_status=?8,billing_event_at=?9,renewal_canceled_at=?10,
        plan_tier=COALESCE(?12,plan_tier),subscription_starts_at=COALESCE(?13,subscription_starts_at),plan_price_id=COALESCE(?15,plan_price_id),
        plan_offer_id=COALESCE(?16,plan_offer_id),paid_transaction_id=COALESCE(?17,paid_transaction_id),
        quota_anchor_at=COALESCE(quota_anchor_at,CASE WHEN ?17 IS NOT NULL THEN ?13 END),
        quota_bridge_at=COALESCE(quota_bridge_at,CASE WHEN ?17 IS NOT NULL AND quota_anchor_at IS NULL THEN ?13 END),
        billing_next_at=CASE WHEN billing_event_at IS NULL OR billing_event_at<=?9 THEN ?18 ELSE billing_next_at END,
        auto_renew=CASE WHEN ?10 IS NOT NULL OR ?8='canceled' THEN 0
          WHEN stripe_subscription_id IS NULL OR stripe_subscription_id!=?5 THEN ?14
          WHEN renewal_canceled_at IS NOT NULL AND ?8='active' AND ?10 IS NULL THEN 1 ELSE auto_renew END
        WHERE id=?1 AND (billing_event_at IS NULL OR billing_event_at<?9
          OR (billing_event_at=?9 AND stripe_subscription_id=?5 AND ?17 IS NOT NULL
            AND (subscription_ends_at IS NULL OR julianday(subscription_ends_at)<julianday(?6))))`).bind(
        tenant.id,
        null,
        null,
        subCustomerId,
        sub.id,
        paidEnd,
        cycle,
        storedBillingStatus,
        occurred,
        renewalCanceledAt,
        isCheckout || type === 'invoice.paid' ? 1 : 0,
        paidPlan ? storedTier(paidPlan.plan_id) : null,
        paidStart,
        intent?.auto_renew ?? 1,
        paidPriceId,
        paidPlan?.id ?? null,
        transactionId,
        nextBilledAt,
      ),
      ...(targetUserId
        ? [
            env.DB.prepare(`UPDATE users SET commercial_status=?2,plan_status=?3,stripe_customer_id=?4,stripe_subscription_id=?5,
          subscription_ends_at=?6,billing_cycle=?7,billing_status=?8,billing_event_at=?9,renewal_canceled_at=?10,
          plan_tier=COALESCE(?12,plan_tier),subscription_starts_at=COALESCE(?13,subscription_starts_at),plan_price_id=COALESCE(?15,plan_price_id),
          plan_offer_id=COALESCE(?16,plan_offer_id),paid_transaction_id=COALESCE(?17,paid_transaction_id),
          quota_anchor_at=COALESCE(quota_anchor_at,CASE WHEN ?17 IS NOT NULL THEN ?13 END),
          quota_bridge_at=COALESCE(quota_bridge_at,CASE WHEN ?17 IS NOT NULL AND quota_anchor_at IS NULL THEN ?13 END),
          billing_next_at=CASE WHEN billing_event_at IS NULL OR billing_event_at<=?9 THEN ?18 ELSE billing_next_at END,
          auto_renew=CASE WHEN ?10 IS NOT NULL OR ?8='canceled' THEN 0
            WHEN stripe_subscription_id IS NULL OR stripe_subscription_id!=?5 THEN ?14
            WHEN renewal_canceled_at IS NOT NULL AND ?8='active' AND ?10 IS NULL THEN 1 ELSE auto_renew END
          WHERE id=?1 AND (billing_event_at IS NULL OR billing_event_at<?9
            OR (billing_event_at=?9 AND stripe_subscription_id=?5 AND ?17 IS NOT NULL
              AND (subscription_ends_at IS NULL OR julianday(subscription_ends_at)<julianday(?6))))`).bind(
              targetUserId,
              commercialStatus,
              planStatusValue,
              subCustomerId,
              sub.id,
              paidEnd,
              cycle,
              storedBillingStatus,
              occurred,
              renewalCanceledAt,
              isCheckout || type === 'invoice.paid' ? 1 : 0,
              paidPlan ? storedTier(paidPlan.plan_id) : null,
              paidStart,
              intent?.auto_renew ?? 1,
              paidPriceId,
              paidPlan?.id ?? null,
              transactionId,
              nextBilledAt,
            ),
          ]
        : []),
      ...(transactionId
        ? [refreshRevocation(env, transactionId), refreshUserRevocation(env, transactionId)]
        : []),
      env.DB.prepare(
        'INSERT INTO billing_events(event_id,tenant_id,occurred_at,event_type) VALUES (?1,?2,?3,?4)',
      ).bind(event.id, tenant.id, occurred, type),
      ...(intent
        ? [
            env.DB.prepare(
              "UPDATE checkout_intents SET status='completed' WHERE id=?1 AND ?2 IS NOT NULL",
            ).bind(intent.id, transactionId),
          ]
        : []),
      env.DB.prepare(`UPDATE plan_changes SET status='completed' WHERE tenant_id=?1 AND status IN ('prepared','applied')
        AND plan_tier=?2 AND billing_cycle=?5 AND price_id=?6 AND subscription_id=?7 AND julianday(effective_at)<=julianday(?3)
        AND EXISTS(SELECT 1 FROM tenants WHERE id=?1 AND billing_event_at=?4 AND plan_tier=?2 AND subscription_starts_at=?3)`).bind(
        tenant.id,
        paidPlan ? storedTier(paidPlan.plan_id) : '',
        paidStart,
        occurred,
        paidPlan?.cycle || '',
        paidPriceId,
        sub.id,
      ),
      ...(targetUserId
        ? [
            env.DB.prepare(`UPDATE plan_changes SET status='completed' WHERE user_id=?1 AND status IN ('prepared','applied')
          AND plan_tier=?2 AND billing_cycle=?5 AND price_id=?6 AND subscription_id=?7 AND julianday(effective_at)<=julianday(?3)`).bind(
              targetUserId,
              paidPlan ? storedTier(paidPlan.plan_id) : '',
              paidStart,
              occurred,
              paidPlan?.cycle || '',
              paidPriceId,
              sub.id,
            ),
          ]
        : []),
      ...(paidPlan
        ? [
            env.DB.prepare(`UPDATE plan_offer_migrations SET status='completed'
          WHERE tenant_id=?1 AND subscription_id=?2 AND target_offer_id=?3 AND status='accepted'
            AND julianday(effective_at)<=julianday(?4) AND EXISTS(SELECT 1 FROM tenants WHERE id=?1 AND paid_transaction_id=?5)`).bind(
              tenant.id,
              sub.id,
              paidPlan.id,
              paidStart,
              transactionId,
            ),
          ]
        : []),
      env.DB.prepare(`UPDATE plan_changes SET status='completed' WHERE tenant_id=?1 AND plan_tier='free' AND status='applied'
        AND julianday(effective_at)<=julianday('now')`).bind(tenant.id),
      ...(targetUserId
        ? [
            env.DB.prepare(`UPDATE plan_changes SET status='completed' WHERE user_id=?1 AND plan_tier='free' AND status='applied'
          AND julianday(effective_at)<=julianday('now')`).bind(targetUserId),
          ]
        : []),
    ]);

    if (transactionId && paidPlan) {
      notifySubscriptionConfirmation(env, tenant.id, paidPlan.name, paidPlan.cycle, paidEnd).catch(
        (error) => {
          logError('SUBSCRIPTION_EMAIL_FAILED', { tenant_id: tenant.id, error });
        },
      );
    }
    return jsonResponse({ received: true });
  } catch (error) {
    if (
      String(error).includes('UNIQUE') &&
      (await env.DB.prepare('SELECT event_id FROM billing_events WHERE event_id=?1')
        .bind(event.id)
        .first())
    ) {
      return jsonResponse({ received: true });
    }
    logError('STRIPE_WEBHOOK', { error, details: { event_id: event.id } });
    return jsonResponse({ error: 'Falha ao registrar evento.' }, 500);
  }
}
