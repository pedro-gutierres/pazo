import type { CheckoutIntentRow } from './stripe-event-contract';
import type { BillingCycle, PlanTier } from './plans';

export async function insertBillingReview(
  db: D1Database,
  id: string,
  tenantId: string,
  reason: string,
) {
  await db
    .prepare('INSERT OR IGNORE INTO billing_reviews(id,tenant_id,reason) VALUES (?1,?2,?3)')
    .bind(id, tenantId, reason)
    .run();
}

export function prepareRefreshTenantRevocation(db: D1Database, transactionId: string) {
  return db
    .prepare(`UPDATE tenants SET paid_access_revoked=EXISTS(
    SELECT 1 FROM billing_adjustments a WHERE a.transaction_id=?1 AND a.status='approved'
    AND ((a.action='refund' AND a.kind='full') OR (a.action='chargeback' AND NOT EXISTS(
      SELECT 1 FROM billing_adjustments r WHERE r.transaction_id=a.transaction_id AND r.action='chargeback_reverse'
        AND r.status='approved' AND r.occurred_at>=a.occurred_at)))
  ) WHERE paid_transaction_id=?1`)
    .bind(transactionId);
}

export function prepareRefreshUserRevocation(db: D1Database, transactionId: string) {
  return db
    .prepare(`UPDATE users SET paid_access_revoked=EXISTS(
    SELECT 1 FROM billing_adjustments a WHERE a.transaction_id=?1 AND a.status='approved'
    AND ((a.action='refund' AND a.kind='full') OR (a.action='chargeback' AND NOT EXISTS(
      SELECT 1 FROM billing_adjustments r WHERE r.transaction_id=a.transaction_id AND r.action='chargeback_reverse'
        AND r.status='approved' AND r.occurred_at>=a.occurred_at)))
  ) WHERE paid_transaction_id=?1`)
    .bind(transactionId);
}

export async function findKnownPaymentTransactionId(
  db: D1Database,
  invoiceId: string | null,
  paymentIntentId: string | null,
  chargeId: string | null,
) {
  return db
    .prepare(
      'SELECT transaction_id FROM billing_payments WHERE transaction_id IN (?1,?2,?3) OR (payment_intent_id IS NOT NULL AND payment_intent_id=?2) LIMIT 1',
    )
    .bind(invoiceId ?? '', paymentIntentId ?? '', chargeId ?? '')
    .first<string>('transaction_id');
}

export async function recordRefundAdjustmentAndRefreshRevocation(
  db: D1Database,
  params: {
    adjustmentId: string;
    transactionId: string;
    kind: 'full' | 'partial';
    occurredIso: string;
  },
) {
  await db.batch([
    db
      .prepare(`INSERT INTO billing_adjustments(id,transaction_id,action,kind,status,occurred_at)
        VALUES (?1,?2,'refund',?3,'approved',?4) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,status=excluded.status,occurred_at=excluded.occurred_at
        WHERE billing_adjustments.occurred_at<=excluded.occurred_at`)
      .bind(params.adjustmentId, params.transactionId, params.kind, params.occurredIso),
    prepareRefreshTenantRevocation(db, params.transactionId),
    prepareRefreshUserRevocation(db, params.transactionId),
  ]);
}

export async function recordDisputeAdjustmentAndRefreshRevocation(
  db: D1Database,
  params: {
    disputeId: string;
    transactionId: string;
    action: 'chargeback' | 'chargeback_reverse';
    occurredIso: string;
  },
) {
  await db.batch([
    db
      .prepare(`INSERT INTO billing_adjustments(id,transaction_id,action,kind,status,occurred_at)
      VALUES (?1,?2,?3,'full','approved',?4) ON CONFLICT(id) DO UPDATE SET action=excluded.action,status=excluded.status,occurred_at=excluded.occurred_at
      WHERE billing_adjustments.occurred_at<excluded.occurred_at`)
      .bind(params.disputeId, params.transactionId, params.action, params.occurredIso),
    prepareRefreshTenantRevocation(db, params.transactionId),
    prepareRefreshUserRevocation(db, params.transactionId),
  ]);
}

export async function resolveRiskWebhookTarget(
  db: D1Database,
  invoiceId: string | null,
  paymentIntentId: string | null,
  chargeId: string | null,
  customerId: string | null,
) {
  return db
    .prepare(`SELECT tenant_id, user_id FROM billing_payments
        WHERE transaction_id IN (?1,?2,?3) OR (payment_intent_id IS NOT NULL AND payment_intent_id=?2)
        UNION SELECT id AS tenant_id, owner_user_id AS user_id FROM tenants WHERE stripe_customer_id=?4
        LIMIT 1`)
    .bind(invoiceId ?? '', paymentIntentId ?? '', chargeId ?? '', customerId ?? '')
    .first<{ tenant_id: string; user_id?: number | null }>();
}

export async function findCheckoutIntentTargetById(db: D1Database, intentId: string) {
  return db
    .prepare('SELECT tenant_id, user_id FROM checkout_intents WHERE id=?1')
    .bind(intentId)
    .first<{ tenant_id: string; user_id?: number | null }>();
}

export async function findTenantTargetBySubscriptionAndCustomer(
  db: D1Database,
  subscriptionId: string,
  customerId: string,
) {
  return db
    .prepare(
      'SELECT id AS tenant_id, owner_user_id AS user_id FROM tenants WHERE stripe_subscription_id=?1 AND stripe_customer_id=?2 LIMIT 1',
    )
    .bind(subscriptionId, customerId)
    .first<{ tenant_id: string; user_id?: number | null }>();
}

export async function findCheckoutIntentTargetByTransactionId(
  db: D1Database,
  transactionId: string,
) {
  return db
    .prepare('SELECT tenant_id, user_id FROM checkout_intents WHERE transaction_id=?1 LIMIT 1')
    .bind(transactionId)
    .first<{ tenant_id: string; user_id?: number | null }>();
}

export async function enqueueStripeInboxEvent(
  db: D1Database,
  eventId: string,
  tenantId: string,
  environment: 'live' | 'sandbox',
  payloadJson: string,
) {
  await db
    .prepare(`INSERT INTO stripe_webhook_inbox(event_id,tenant_id,environment,payload_json)
      VALUES (?1,?2,?3,?4) ON CONFLICT(event_id) DO UPDATE SET status='pending',next_attempt_at=0,last_error_code=NULL
      WHERE stripe_webhook_inbox.status='rejected'`)
    .bind(eventId, tenantId, environment, payloadJson)
    .run();
}

export async function listDueStripeInboxEventIds(
  db: D1Database,
  environment: 'live' | 'sandbox',
  now: number,
  eventId: string | null,
) {
  const { results } = await db
    .prepare(`SELECT event_id FROM stripe_webhook_inbox WHERE environment=?1 AND (?3 IS NULL OR event_id=?3) AND
    ((status='pending' AND next_attempt_at<=?2) OR (status='processing' AND lease_until<=?2))
    ORDER BY received_at,event_id LIMIT 5`)
    .bind(environment, now, eventId)
    .all<{ event_id: string }>();
  return results || [];
}

export async function claimStripeInboxEvent(
  db: D1Database,
  eventId: string,
  now: number,
  leaseUntil: number,
  leaseToken: string,
  environment: 'live' | 'sandbox',
) {
  const claimed = await db
    .prepare(`UPDATE stripe_webhook_inbox SET status='processing',attempts=attempts+1,lease_until=?3,lease_token=?4
      WHERE event_id=?1 AND environment=?5 AND ((status='pending' AND next_attempt_at<=?2) OR (status='processing' AND lease_until<=?2))`)
    .bind(eventId, now, leaseUntil, leaseToken, environment)
    .run();
  return claimed.meta.changes > 0;
}

export async function findClaimedStripeInboxJob(
  db: D1Database,
  eventId: string,
  leaseToken: string,
) {
  return db
    .prepare(
      'SELECT payload_json,attempts,tenant_id FROM stripe_webhook_inbox WHERE event_id=?1 AND lease_token=?2',
    )
    .bind(eventId, leaseToken)
    .first<{ payload_json: string; attempts: number; tenant_id: string }>();
}

export async function finishStripeInboxEvent(
  db: D1Database,
  params: {
    eventId: string;
    leaseToken: string;
    status: 'completed' | 'rejected' | 'pending';
    errorCode: string | null;
    nextAttemptAt: number;
  },
) {
  await db
    .prepare(`UPDATE stripe_webhook_inbox SET status=?3,last_error_code=?4,next_attempt_at=?5,lease_token=NULL,lease_until=0,
      completed_at=CASE WHEN ?3='completed' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE NULL END
      WHERE event_id=?1 AND lease_token=?2`)
    .bind(params.eventId, params.leaseToken, params.status, params.errorCode, params.nextAttemptAt)
    .run();
}

export async function findCheckoutIntentById(db: D1Database, intentId: string) {
  return db
    .prepare('SELECT * FROM checkout_intents WHERE id=?1')
    .bind(intentId)
    .first<CheckoutIntentRow>();
}

export async function findCheckoutIntentByTransactionId(db: D1Database, transactionId: string) {
  return db
    .prepare('SELECT * FROM checkout_intents WHERE transaction_id=?1')
    .bind(transactionId)
    .first<CheckoutIntentRow>();
}

export async function findTenantIdBySubscriptionAndCustomer(
  db: D1Database,
  subscriptionId: string,
  customerId: string,
) {
  return db
    .prepare(
      'SELECT id FROM tenants WHERE stripe_subscription_id=?1 AND stripe_customer_id=?2 LIMIT 1',
    )
    .bind(subscriptionId, customerId)
    .first<{ id: string }>();
}

export async function findLatestCheckoutIntentForTenant(db: D1Database, tenantId: string) {
  return db
    .prepare('SELECT * FROM checkout_intents WHERE tenant_id=?1 ORDER BY created_at DESC LIMIT 1')
    .bind(tenantId)
    .first<CheckoutIntentRow>();
}

export async function hasProcessedBillingEvent(db: D1Database, eventId: string) {
  return db.prepare('SELECT event_id FROM billing_events WHERE event_id=?1').bind(eventId).first();
}

export async function applyStripeSubscriptionEventBatch(
  db: D1Database,
  params: {
    eventId: string;
    eventType: string;
    isPaidEvent: boolean;
    tenantId: string;
    targetUserId: number | null | undefined;
    subscriptionId: string;
    customerId: string;
    commercialStatus: string;
    planStatusValue: string;
    storedBillingStatus: string;
    cycle: BillingCycle | string;
    occurred: string;
    renewalCanceledAt: string | null;
    nextBilledAt: string | null;
    intentId: string | null;
    intentAutoRenew: number;
    transactionId: string | null;
    paymentIntentId: string | null;
    paidPlanId: string | null;
    paidPlanTier: PlanTier | null;
    paidPlanCycle: BillingCycle | null;
    paidPriceId: string | null;
    paidStart: string | null;
    paidEnd: string | null;
    paidAmount: number | null;
  },
) {
  await db.batch([
    ...(params.transactionId && params.paidPlanId
      ? [
          db
            .prepare(`INSERT OR IGNORE INTO billing_payments(transaction_id,tenant_id,subscription_id,offer_id,price_id,starts_at,ends_at,amount,user_id,payment_intent_id)
          VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)`)
            .bind(
              params.transactionId,
              params.tenantId,
              params.subscriptionId,
              params.paidPlanId,
              params.paidPriceId,
              params.paidStart,
              params.paidEnd,
              params.paidAmount,
              params.targetUserId ?? null,
              params.paymentIntentId,
            ),
        ]
      : []),
    ...(params.transactionId
      ? [
          db
            .prepare(`UPDATE tenants SET paid_transaction_id=?2
          WHERE id=?1 AND stripe_subscription_id=?3 AND paid_transaction_id IS NULL
            AND julianday(subscription_ends_at)=julianday(?4) AND plan_price_id=?5`)
            .bind(
              params.tenantId,
              params.transactionId,
              params.subscriptionId,
              params.paidEnd,
              params.paidPriceId,
            ),
        ]
      : []),
    ...(params.transactionId && params.targetUserId
      ? [
          db
            .prepare(`UPDATE users SET paid_transaction_id=?2
          WHERE id=?1 AND stripe_subscription_id=?3 AND paid_transaction_id IS NULL
            AND julianday(subscription_ends_at)=julianday(?4) AND plan_price_id=?5`)
            .bind(
              params.targetUserId,
              params.transactionId,
              params.subscriptionId,
              params.paidEnd,
              params.paidPriceId,
            ),
        ]
      : []),
    db
      .prepare(`UPDATE tenants SET stripe_customer_id=?4,stripe_subscription_id=?5,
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
            AND (subscription_ends_at IS NULL OR julianday(subscription_ends_at)<julianday(?6))))`)
      .bind(
        params.tenantId,
        null,
        null,
        params.customerId,
        params.subscriptionId,
        params.paidEnd,
        params.cycle,
        params.storedBillingStatus,
        params.occurred,
        params.renewalCanceledAt,
        params.isPaidEvent ? 1 : 0,
        params.paidPlanTier,
        params.paidStart,
        params.intentAutoRenew,
        params.paidPriceId,
        params.paidPlanId,
        params.transactionId,
        params.nextBilledAt,
      ),
    ...(params.targetUserId
      ? [
          db
            .prepare(`UPDATE users SET commercial_status=?2,plan_status=?3,stripe_customer_id=?4,stripe_subscription_id=?5,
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
              AND (subscription_ends_at IS NULL OR julianday(subscription_ends_at)<julianday(?6))))`)
            .bind(
              params.targetUserId,
              params.commercialStatus,
              params.planStatusValue,
              params.customerId,
              params.subscriptionId,
              params.paidEnd,
              params.cycle,
              params.storedBillingStatus,
              params.occurred,
              params.renewalCanceledAt,
              params.isPaidEvent ? 1 : 0,
              params.paidPlanTier,
              params.paidStart,
              params.intentAutoRenew,
              params.paidPriceId,
              params.paidPlanId,
              params.transactionId,
              params.nextBilledAt,
            ),
        ]
      : []),
    ...(params.transactionId
      ? [
          prepareRefreshTenantRevocation(db, params.transactionId),
          prepareRefreshUserRevocation(db, params.transactionId),
        ]
      : []),
    db
      .prepare(
        'INSERT INTO billing_events(event_id,tenant_id,occurred_at,event_type) VALUES (?1,?2,?3,?4)',
      )
      .bind(params.eventId, params.tenantId, params.occurred, params.eventType),
    ...(params.intentId
      ? [
          db
            .prepare(
              "UPDATE checkout_intents SET status='completed' WHERE id=?1 AND ?2 IS NOT NULL",
            )
            .bind(params.intentId, params.transactionId),
        ]
      : []),
    db
      .prepare(`UPDATE plan_changes SET status='completed' WHERE tenant_id=?1 AND status IN ('prepared','applied')
        AND plan_tier=?2 AND billing_cycle=?5 AND price_id=?6 AND subscription_id=?7 AND julianday(effective_at)<=julianday(?3)
        AND EXISTS(SELECT 1 FROM tenants WHERE id=?1 AND billing_event_at=?4 AND plan_tier=?2 AND subscription_starts_at=?3)`)
      .bind(
        params.tenantId,
        params.paidPlanTier ?? '',
        params.paidStart,
        params.occurred,
        params.paidPlanCycle || '',
        params.paidPriceId,
        params.subscriptionId,
      ),
    ...(params.targetUserId
      ? [
          db
            .prepare(`UPDATE plan_changes SET status='completed' WHERE user_id=?1 AND status IN ('prepared','applied')
          AND plan_tier=?2 AND billing_cycle=?5 AND price_id=?6 AND subscription_id=?7 AND julianday(effective_at)<=julianday(?3)`)
            .bind(
              params.targetUserId,
              params.paidPlanTier ?? '',
              params.paidStart,
              params.occurred,
              params.paidPlanCycle || '',
              params.paidPriceId,
              params.subscriptionId,
            ),
        ]
      : []),
    ...(params.paidPlanId
      ? [
          db
            .prepare(`UPDATE plan_offer_migrations SET status='completed'
          WHERE tenant_id=?1 AND subscription_id=?2 AND target_offer_id=?3 AND status='accepted'
            AND julianday(effective_at)<=julianday(?4) AND EXISTS(SELECT 1 FROM tenants WHERE id=?1 AND paid_transaction_id=?5)`)
            .bind(
              params.tenantId,
              params.subscriptionId,
              params.paidPlanId,
              params.paidStart,
              params.transactionId,
            ),
        ]
      : []),
    db
      .prepare(`UPDATE plan_changes SET status='completed' WHERE tenant_id=?1 AND plan_tier='free' AND status='applied'
        AND julianday(effective_at)<=julianday('now')`)
      .bind(params.tenantId),
    ...(params.targetUserId
      ? [
          db
            .prepare(`UPDATE plan_changes SET status='completed' WHERE user_id=?1 AND plan_tier='free' AND status='applied'
          AND julianday(effective_at)<=julianday('now')`)
            .bind(params.targetUserId),
        ]
      : []),
  ]);
}
