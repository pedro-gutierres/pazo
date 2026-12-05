import type { Env } from '../shared/types';
import {
  type StripeWebhookObject,
  stripeId,
  stripeRequest,
  type StripeCharge,
  type StripeWebhookEvent,
} from './stripe-client';
import { jsonResponse } from '../shared/http';
import {
  findKnownPaymentTransactionId,
  insertBillingReview,
  prepareRefreshTenantRevocation,
  prepareRefreshUserRevocation,
  recordDisputeAdjustmentAndRefreshRevocation,
  recordRefundAdjustmentAndRefreshRevocation,
} from './stripe-events-repo';

export const riskEvents = new Set([
  'charge.refunded',
  'charge.dispute.created',
  'charge.dispute.updated',
  'charge.dispute.closed',
  'radar.early_fraud_warning.created',
]);

export async function review(env: Env, tenantId: string, id: string, reason: string) {
  await insertBillingReview(env.DB, id, tenantId, reason);
}

export function refreshRevocation(env: Env, transactionId: string) {
  return prepareRefreshTenantRevocation(env.DB, transactionId);
}

export function refreshUserRevocation(env: Env, transactionId: string) {
  return prepareRefreshUserRevocation(env.DB, transactionId);
}

async function resolveAdjustmentTransactionId(
  env: Env,
  obj: StripeWebhookObject | null | undefined,
): Promise<string | null> {
  const invoiceId = stripeId(obj?.invoice);
  if (invoiceId) return invoiceId;
  const paymentIntentId = stripeId(obj?.payment_intent);
  const chargeId =
    stripeId(obj?.charge) ||
    (typeof obj?.id === 'string' && obj.id.startsWith('ch_') ? obj.id : null);
  const byKnown = await findKnownPaymentTransactionId(env.DB, invoiceId, paymentIntentId, chargeId);
  if (byKnown) return byKnown;
  if (chargeId && env.STRIPE_SECRET_KEY) {
    try {
      const charge = await stripeRequest<StripeCharge>(
        env,
        `/charges/${encodeURIComponent(chargeId)}`,
        undefined,
        'GET',
        { timeoutMs: 1500 },
      );
      const resolvedInvoice = stripeId(charge?.invoice);
      if (resolvedInvoice) return resolvedInvoice;
    } catch {
      /* Fallback below if Stripe lookup fails. */
    }
  }
  return paymentIntentId || chargeId;
}

export async function processRiskEvent(env: Env, event: StripeWebhookEvent) {
  const obj: StripeWebhookObject = event.data?.object || {};
  const occurredIso = new Date(
    (Number(event.created) || Math.floor(Date.now() / 1000)) * 1000,
  ).toISOString();
  const tenantId = event.tenant_id as string;

  if (event.type === 'radar.early_fraud_warning.created') {
    await review(env, tenantId, obj.id || event.id, 'early_fraud_warning');
    return jsonResponse({ received: true });
  }

  const transactionId = await resolveAdjustmentTransactionId(env, obj);
  if (!transactionId) return jsonResponse({ error: 'Transação não identificada.' }, 503);

  if (event.type === 'charge.refunded') {
    const amount = Number(obj.amount ?? 0);
    const refunded = Number(obj.amount_refunded ?? 0);
    if (!Number.isFinite(refunded) || refunded <= 0) return jsonResponse({ received: true });
    const full = amount > 0 && refunded >= amount;
    const latestRefundId = obj.refunds?.data?.[0]?.id;
    const adjustmentId =
      typeof latestRefundId === 'string' && latestRefundId
        ? latestRefundId
        : `${obj.id}:refund:${refunded}`;
    await recordRefundAdjustmentAndRefreshRevocation(env.DB, {
      adjustmentId,
      transactionId,
      kind: full ? 'full' : 'partial',
      occurredIso,
    });
    if (!full) await review(env, tenantId, adjustmentId, 'partial_refund');
    return jsonResponse({ received: true });
  }

  // charge.dispute.created / updated / closed
  const status = String(obj.status || '');
  const action =
    status === 'won'
      ? 'chargeback_reverse'
      : [
            'needs_response',
            'under_review',
            'warning_needs_response',
            'warning_under_review',
            'lost',
          ].includes(status)
        ? 'chargeback'
        : null;
  if (!action || typeof obj.id !== 'string') return jsonResponse({ received: true });

  await recordDisputeAdjustmentAndRefreshRevocation(env.DB, {
    disputeId: obj.id,
    transactionId,
    action,
    occurredIso,
  });
  return jsonResponse({ received: true });
}
