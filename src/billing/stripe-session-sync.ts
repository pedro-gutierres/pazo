import type { Env, Tenant } from '../shared/types';
import {
  stripeRequest,
  type StripeCheckoutSession,
  stripeId,
  stripeEntitlementsEnabled,
  withBillingLock,
  type StripeSubscription,
} from './stripe-client';
import { processStripeEvent } from './stripe-subscription-events';
import { logWarn } from '../shared/log';

export async function syncCheckoutSession(env: Env, tenant: Tenant, sessionId: string) {
  if (!sessionId.startsWith('cs_')) throw new Error('INVALID_SESSION');
  const session = await stripeRequest<StripeCheckoutSession>(
    env,
    `/checkout/sessions/${encodeURIComponent(sessionId)}`,
    { expand: ['subscription', 'invoice'] },
    'GET',
  );
  if (session.metadata?.tenant_id !== tenant.id) throw new Error('SESSION_NOT_OWNED');
  const invoiceId = stripeId(session.invoice);
  const subId = stripeId(session.subscription);
  if (session.payment_status === 'paid' && stripeEntitlementsEnabled(env) && subId) {
    const eventId = `confirm:${session.id}:${invoiceId || subId}`;
    const result = await processStripeEvent(
      {
        id: eventId,
        type: 'checkout.session.completed',
        created:
          typeof session.created === 'number' ? session.created : Math.floor(Date.now() / 1000),
        data: { object: { ...session, subscription: subId, invoice: invoiceId } },
      },
      env,
    );
    if (!result.ok) throw new Error('CONFIRMATION_PENDING');
  }
  return {
    confirmed: session.payment_status === 'paid',
    status: String(session.status || ''),
    payment_status: String(session.payment_status || ''),
  };
}

export async function reconcileRenewals(env: Env, now: number) {
  if (!env.STRIPE_SECRET_KEY) return;
  const { results } = await env.DB.prepare(`SELECT id,stripe_subscription_id FROM tenants
    WHERE stripe_subscription_id IS NOT NULL AND subscription_ends_at IS NOT NULL
      AND billing_recheck_at<=?1 AND billing_status IN ('active','past_due')
      AND (paid_transaction_id IS NULL OR julianday(subscription_ends_at)<=julianday(?2))
    ORDER BY billing_recheck_at LIMIT 5`)
    .bind(now, new Date(now).toISOString())
    .all<{ id: string; stripe_subscription_id: string }>();

  for (const row of results) {
    const claimed = await env.DB.prepare(
      'UPDATE tenants SET billing_recheck_at=?2 WHERE id=?1 AND billing_recheck_at<=?3',
    )
      .bind(row.id, now + 15 * 60000, now)
      .run();
    if (!claimed.meta.changes) continue;
    try {
      await withBillingLock(env, row.id, async () => {
        const sub = await stripeRequest<StripeSubscription>(
          env,
          `/subscriptions/${encodeURIComponent(row.stripe_subscription_id)}`,
          undefined,
          'GET',
          { timeoutMs: 1500 },
        );
        if (sub.id !== row.stripe_subscription_id || sub.metadata?.tenant_id !== row.id) return;
        const bucket = Math.floor(now / (15 * 60000));
        await processStripeEvent(
          {
            id: `reconcile:${sub.id}:${bucket}`,
            type: 'customer.subscription.updated',
            created: Math.floor(now / 1000),
            data: { object: sub },
          },
          env,
        );
      });
    } catch (error) {
      logWarn('STRIPE_RECONCILIATION', {
        tenant_id: row.id,
        error,
        details: { subscription_id: row.stripe_subscription_id },
      });
    }
  }
}
