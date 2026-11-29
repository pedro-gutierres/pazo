import type { Env } from '../shared/types';
import {
  type StripeWebhookObject,
  stripeId,
  stripeRequest,
  type StripeCharge,
  type StripeWebhookEvent,
} from './stripe-client';
import { jsonResponse } from '../shared/http';

export const riskEvents = new Set([
  'charge.refunded',
  'charge.dispute.created',
  'charge.dispute.updated',
  'charge.dispute.closed',
  'radar.early_fraud_warning.created',
]);

export async function review(env: Env, tenantId: string, id: string, reason: string) {
  await env.DB.prepare(
    'INSERT OR IGNORE INTO billing_reviews(id,tenant_id,reason) VALUES (?1,?2,?3)',
  )
    .bind(id, tenantId, reason)
    .run();
}

export function refreshRevocation(env: Env, transactionId: string) {
  return env.DB.prepare(`UPDATE tenants SET paid_access_revoked=EXISTS(
    SELECT 1 FROM billing_adjustments a WHERE a.transaction_id=?1 AND a.status='approved'
    AND ((a.action='refund' AND a.kind='full') OR (a.action='chargeback' AND NOT EXISTS(
      SELECT 1 FROM billing_adjustments r WHERE r.transaction_id=a.transaction_id AND r.action='chargeback_reverse'
        AND r.status='approved' AND r.occurred_at>=a.occurred_at)))
  ) WHERE paid_transaction_id=?1`).bind(transactionId);
}

export function refreshUserRevocation(env: Env, transactionId: string) {
  return env.DB.prepare(`UPDATE users SET paid_access_revoked=EXISTS(
    SELECT 1 FROM billing_adjustments a WHERE a.transaction_id=?1 AND a.status='approved'
    AND ((a.action='refund' AND a.kind='full') OR (a.action='chargeback' AND NOT EXISTS(
      SELECT 1 FROM billing_adjustments r WHERE r.transaction_id=a.transaction_id AND r.action='chargeback_reverse'
        AND r.status='approved' AND r.occurred_at>=a.occurred_at)))
  ) WHERE paid_transaction_id=?1`).bind(transactionId);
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
  const byKnown = await env.DB.prepare(
    'SELECT transaction_id FROM billing_payments WHERE transaction_id IN (?1,?2,?3) OR (payment_intent_id IS NOT NULL AND payment_intent_id=?2) LIMIT 1',
  )
    .bind(invoiceId ?? '', paymentIntentId ?? '', chargeId ?? '')
    .first<string>('transaction_id');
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
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO billing_adjustments(id,transaction_id,action,kind,status,occurred_at)
        VALUES (?1,?2,'refund',?3,'approved',?4) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,status=excluded.status,occurred_at=excluded.occurred_at
        WHERE billing_adjustments.occurred_at<=excluded.occurred_at`).bind(
        adjustmentId,
        transactionId,
        full ? 'full' : 'partial',
        occurredIso,
      ),
      refreshRevocation(env, transactionId),
      refreshUserRevocation(env, transactionId),
    ]);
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

  await env.DB.batch([
    env.DB.prepare(`INSERT INTO billing_adjustments(id,transaction_id,action,kind,status,occurred_at)
      VALUES (?1,?2,?3,'full','approved',?4) ON CONFLICT(id) DO UPDATE SET action=excluded.action,status=excluded.status,occurred_at=excluded.occurred_at
      WHERE billing_adjustments.occurred_at<excluded.occurred_at`).bind(
      obj.id,
      transactionId,
      action,
      occurredIso,
    ),
    refreshRevocation(env, transactionId),
    refreshUserRevocation(env, transactionId),
  ]);
  return jsonResponse({ received: true });
}
