import type { BillingCycle, PlanTier } from './billing-contract';

export async function acquireTenantBillingLock(
  db: D1Database,
  tenantId: string,
  token: string,
  lockUntil: number,
  now: number,
) {
  const lock = await db
    .prepare(`UPDATE users SET billing_lock_token=?2,billing_lock_until=?3
      WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1) AND billing_lock_until<=?4`)
    .bind(tenantId, token, lockUntil, now)
    .run();
  return lock.meta.changes > 0;
}

export async function releaseTenantBillingLock(db: D1Database, tenantId: string, token: string) {
  await db
    .prepare(`UPDATE users SET billing_lock_until=0,billing_lock_token=NULL
      WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1) AND billing_lock_token=?2`)
    .bind(tenantId, token)
    .run();
}

export async function findScheduledPlanChangeNearDate(
  db: D1Database,
  subscriptionId: string,
  startIso: string,
) {
  return db
    .prepare(`SELECT price_id,expected_amount FROM plan_changes
            WHERE subscription_id=?1 AND status IN ('prepared','applied','completed') AND ABS(julianday(effective_at)-julianday(?2))*86400<=120
            ORDER BY created_at DESC LIMIT 1`)
    .bind(subscriptionId, startIso)
    .first<{ price_id: string; expected_amount: number | null }>();
}

export async function findOverlappingBillingPaymentTransactionId(
  db: D1Database,
  subscriptionId: string,
  startIso: string,
  endIso: string,
) {
  return db
    .prepare(`SELECT transaction_id FROM billing_payments WHERE subscription_id=?1
            AND starts_at<?3 AND ends_at>?2 ORDER BY starts_at DESC LIMIT 1`)
    .bind(subscriptionId, startIso, endIso)
    .first<string>('transaction_id');
}

export async function listTenantsDueForRenewalRecheck(db: D1Database, now: number, nowIso: string) {
  const { results } = await db
    .prepare(`SELECT COALESCE(
      (SELECT bp.tenant_id FROM billing_payments bp WHERE bp.subscription_id=u.stripe_subscription_id ORDER BY bp.starts_at DESC LIMIT 1),
      (SELECT ci.tenant_id FROM checkout_intents ci WHERE ci.user_id=u.id ORDER BY ci.created_at DESC LIMIT 1),
      (SELECT t.id FROM tenants t WHERE t.owner_user_id=u.id ORDER BY t.created_at,t.id LIMIT 1)
    ) AS id,u.id AS user_id,u.stripe_subscription_id
    FROM users u
    WHERE u.stripe_subscription_id IS NOT NULL AND u.subscription_ends_at IS NOT NULL
      AND u.billing_recheck_at<=?1 AND u.billing_status IN ('active','past_due')
      AND (u.paid_transaction_id IS NULL OR julianday(u.subscription_ends_at)<=julianday(?2))
      AND EXISTS(SELECT 1 FROM tenants t WHERE t.owner_user_id=u.id)
    ORDER BY u.billing_recheck_at LIMIT 5`)
    .bind(now, nowIso)
    .all<{ id: string; user_id: number; stripe_subscription_id: string }>();
  return results;
}

export async function claimTenantRenewalRecheck(
  db: D1Database,
  tenantId: string,
  nextRecheckAt: number,
  now: number,
) {
  const claimed = await db
    .prepare(`UPDATE users SET billing_recheck_at=?2
      WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1) AND billing_recheck_at<=?3`)
    .bind(tenantId, nextRecheckAt, now)
    .run();
  return claimed.meta.changes > 0;
}

export async function findPendingCheckoutIntentForAccount(
  db: D1Database,
  tenantId: string,
  userId: number | null,
) {
  return db
    .prepare(
      "SELECT id,transaction_id,offer_id,billing_cycle,auto_renew FROM checkout_intents WHERE ((?2 IS NOT NULL AND user_id=?2) OR tenant_id=?1) AND status='pending'",
    )
    .bind(tenantId, userId)
    .first<{
      id: string;
      transaction_id: string | null;
      offer_id: string | null;
      billing_cycle: BillingCycle;
      auto_renew: number;
    }>();
}

export async function markPendingCheckoutIntentFailed(db: D1Database, intentId: string) {
  await db
    .prepare("UPDATE checkout_intents SET status='failed' WHERE id=?1 AND status='pending'")
    .bind(intentId)
    .run();
}

export async function insertPendingCheckoutIntent(
  db: D1Database,
  params: {
    id: string;
    tenantId: string;
    cycle: BillingCycle;
    planTier: PlanTier;
    offerId: string;
    priceId: string;
    expectedAmount: number;
    userId: number | null;
  },
) {
  await db
    .prepare(
      'INSERT INTO checkout_intents(id,tenant_id,billing_cycle,plan_tier,auto_renew,offer_id,price_id,expected_amount,user_id) VALUES (?1,?2,?3,?4,1,?5,?6,?7,?8)',
    )
    .bind(
      params.id,
      params.tenantId,
      params.cycle,
      params.planTier,
      params.offerId,
      params.priceId,
      params.expectedAmount,
      params.userId,
    )
    .run();
}

export async function findUserEmailById(db: D1Database, userId: number) {
  return db.prepare('SELECT email FROM users WHERE id=?1').bind(userId).first<string>('email');
}

export async function markUnassignedCheckoutIntentFailed(db: D1Database, intentId: string) {
  await db
    .prepare(
      "UPDATE checkout_intents SET status='failed' WHERE id=?1 AND transaction_id IS NULL AND status='pending'",
    )
    .bind(intentId)
    .run();
}

export async function attachCheckoutIntentTransactionId(
  db: D1Database,
  intentId: string,
  sessionId: string,
) {
  await db
    .prepare('UPDATE checkout_intents SET transaction_id=?2 WHERE id=?1')
    .bind(intentId, sessionId)
    .run();
}
