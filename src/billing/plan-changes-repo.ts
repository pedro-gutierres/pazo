import type { Tenant } from '../shared/types';
import type { PlanChange } from './plan-changes';

export async function findOpenPlanChange(db: D1Database, tenantId: string, userId?: number | null) {
  return db
    .prepare(
      "SELECT * FROM plan_changes WHERE ((?2 IS NOT NULL AND user_id=?2) OR tenant_id=?1) AND status IN ('prepared','applied')",
    )
    .bind(tenantId, userId ?? null)
    .first<PlanChange>();
}

export async function markPlanChangeUndoRequested(db: D1Database, changeId: string) {
  await db.prepare('UPDATE plan_changes SET undo_requested=1 WHERE id=?1').bind(changeId).run();
}

export async function supersedeAppliedChangeAndReopenMigration(
  db: D1Database,
  changeId: string,
  tenantId: string,
  offerId: string | null,
) {
  await db.batch([
    db
      .prepare("UPDATE plan_changes SET status='superseded' WHERE id=?1 AND status='applied'")
      .bind(changeId),
    db
      .prepare(
        "UPDATE plan_offer_migrations SET status='offered',accepted_at=NULL,accepted_by=NULL WHERE tenant_id=?1 AND status='accepted' AND target_offer_id=?2",
      )
      .bind(tenantId, offerId),
  ]);
}

export async function markRenewalCanceledOnAccount(
  db: D1Database,
  tenantId: string,
  targetUserId: number | null,
  effectiveIso: string,
) {
  await db.batch([
    db
      .prepare('UPDATE tenants SET auto_renew=0,renewal_canceled_at=?2 WHERE id=?1')
      .bind(tenantId, effectiveIso),
    ...(targetUserId
      ? [
          db
            .prepare('UPDATE users SET auto_renew=0,renewal_canceled_at=?2 WHERE id=?1')
            .bind(targetUserId, effectiveIso),
        ]
      : []),
  ]);
}

export async function supersedeOpenChangesForSubscription(
  db: D1Database,
  tenantId: string,
  subscriptionId: string,
) {
  await db
    .prepare(
      "UPDATE plan_changes SET status='superseded' WHERE tenant_id=?1 AND subscription_id=?2 AND status IN ('prepared','applied')",
    )
    .bind(tenantId, subscriptionId)
    .run();
}

export async function cancelOpenMigrationsForSubscription(
  db: D1Database,
  tenantId: string,
  subscriptionId: string,
) {
  await db
    .prepare(
      "UPDATE plan_offer_migrations SET status='canceled' WHERE tenant_id=?1 AND subscription_id=?2 AND status IN ('accepted','offered','notice_pending','deferred')",
    )
    .bind(tenantId, subscriptionId)
    .run();
}

export async function markPlanChangeApplied(
  db: D1Database,
  params: {
    changeId: string;
    scheduleId: string | null;
    tenantId: string;
    targetUserId: number | null;
    autoRenew: number;
    renewalCanceledAt: string | null;
  },
) {
  await db.batch([
    db
      .prepare(
        "UPDATE plan_changes SET status='applied',stripe_schedule_id=COALESCE(?2,stripe_schedule_id) WHERE id=?1 AND status='prepared'",
      )
      .bind(params.changeId, params.scheduleId),
    db
      .prepare('UPDATE tenants SET auto_renew=?2,renewal_canceled_at=?3 WHERE id=?1')
      .bind(params.tenantId, params.autoRenew, params.renewalCanceledAt),
    ...(params.targetUserId
      ? [
          db
            .prepare('UPDATE users SET auto_renew=?2,renewal_canceled_at=?3 WHERE id=?1')
            .bind(params.targetUserId, params.autoRenew, params.renewalCanceledAt),
        ]
      : []),
  ]);
}

export async function insertPreparedPlanChange(
  db: D1Database,
  change: PlanChange,
  acceptance?: D1PreparedStatement,
) {
  await db.batch([
    db
      .prepare(
        "UPDATE plan_changes SET status='superseded' WHERE ((?2 IS NOT NULL AND user_id=?2) OR tenant_id=?1) AND status='applied'",
      )
      .bind(change.tenant_id, change.user_id ?? null),
    db
      .prepare(
        'INSERT INTO plan_changes(id,tenant_id,subscription_id,plan_tier,billing_cycle,price_id,auto_renew,effective_at,offer_id,expected_amount,user_id) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)',
      )
      .bind(
        change.id,
        change.tenant_id,
        change.subscription_id,
        change.plan_tier,
        change.billing_cycle,
        change.price_id,
        change.auto_renew,
        change.effective_at,
        change.offer_id ?? null,
        change.expected_amount ?? null,
        change.user_id ?? null,
      ),
    ...(acceptance ? [acceptance] : []),
  ]);
}

export async function reactivateRenewalOnAccount(
  db: D1Database,
  tenantId: string,
  targetUserId: number | null,
  keepChange: boolean,
) {
  await db.batch([
    db
      .prepare('UPDATE tenants SET auto_renew=1,renewal_canceled_at=NULL WHERE id=?1')
      .bind(tenantId),
    ...(targetUserId
      ? [
          db
            .prepare('UPDATE users SET auto_renew=1,renewal_canceled_at=NULL WHERE id=?1')
            .bind(targetUserId),
        ]
      : []),
    keepChange
      ? db
          .prepare(
            "UPDATE plan_changes SET auto_renew=1 WHERE ((?2 IS NOT NULL AND user_id=?2) OR tenant_id=?1) AND status='applied'",
          )
          .bind(tenantId, targetUserId ?? null)
      : db
          .prepare(
            "UPDATE plan_changes SET status='superseded' WHERE ((?2 IS NOT NULL AND user_id=?2) OR tenant_id=?1) AND status='applied'",
          )
          .bind(tenantId, targetUserId ?? null),
  ]);
}

export async function completeDueFreePlanChanges(db: D1Database) {
  await db
    .prepare(
      "UPDATE plan_changes SET status='completed' WHERE plan_tier='free' AND status='applied' AND julianday(effective_at)<=julianday('now')",
    )
    .run();
}

export async function listStalePendingCheckoutIntents(db: D1Database) {
  const { results } = await db
    .prepare(`SELECT id,tenant_id,created_at FROM checkout_intents
    WHERE status='pending' AND transaction_id IS NULL AND julianday(created_at)<=julianday('now','-2 minutes') ORDER BY created_at LIMIT 5`)
    .all<{
      id: string;
      tenant_id: string;
      created_at: string;
    }>();
  return results;
}

export async function resolvePendingCheckoutIntent(
  db: D1Database,
  intentId: string,
  transactionId: string | null,
  status: 'pending' | 'failed',
) {
  await db
    .prepare(
      "UPDATE checkout_intents SET transaction_id=?2,status=?3 WHERE id=?1 AND status='pending' AND transaction_id IS NULL",
    )
    .bind(intentId, transactionId, status)
    .run();
}

export async function listPreparedPlanChanges(db: D1Database) {
  const { results } = await db
    .prepare("SELECT * FROM plan_changes WHERE status='prepared' ORDER BY created_at LIMIT 5")
    .all<PlanChange>();
  return results;
}

export async function failPreparedPlanChangeWithReview(
  db: D1Database,
  changeId: string,
  tenantId: string,
  offerId: string | null,
) {
  await db.batch([
    db
      .prepare("UPDATE plan_changes SET status='failed' WHERE id=?1 AND status='prepared'")
      .bind(changeId),
    db
      .prepare(
        "UPDATE plan_offer_migrations SET status='review' WHERE tenant_id=?1 AND status='accepted' AND target_offer_id=?2",
      )
      .bind(tenantId, offerId),
    db
      .prepare(
        "INSERT OR IGNORE INTO billing_reviews(id,tenant_id,reason) VALUES (?1,?2,'plan_change_unconfirmed')",
      )
      .bind(changeId, tenantId),
  ]);
}

export async function listCanceledRenewalPaidChanges(db: D1Database) {
  const { results } = await db
    .prepare(`SELECT t.id FROM tenants t JOIN plan_changes c
    ON c.tenant_id=t.id AND c.subscription_id=t.stripe_subscription_id
    WHERE t.billing_status='active' AND t.renewal_canceled_at IS NOT NULL AND julianday(t.subscription_ends_at)>julianday('now')
      AND c.status IN ('prepared','applied') AND c.plan_tier IN ('pro','ultra') LIMIT 5`)
    .all<{ id: string }>();
  return results;
}

export async function listRequestedPlanChangeUndos(db: D1Database) {
  const { results } = await db
    .prepare("SELECT * FROM plan_changes WHERE status='applied' AND undo_requested=1 LIMIT 5")
    .all<PlanChange>();
  return results;
}

export async function recordPlanChangeUndoReview(
  db: D1Database,
  changeId: string,
  tenantId: string,
) {
  await db
    .prepare(
      "INSERT OR IGNORE INTO billing_reviews(id,tenant_id,reason) VALUES (?1,?2,'plan_change_undo')",
    )
    .bind(changeId, tenantId)
    .run();
}

export async function listTenantsPendingRenewalCancellation(db: D1Database) {
  const { results } = await db
    .prepare(`SELECT * FROM tenants WHERE auto_renew=0 AND billing_status='active' AND renewal_canceled_at IS NULL
    AND stripe_subscription_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM plan_changes c WHERE c.tenant_id=tenants.id AND c.status IN ('prepared','applied')) LIMIT 5`)
    .all<Omit<Tenant, 'whatsapp'>>();
  return results;
}

export async function markTenantRenewalCanceledAt(
  db: D1Database,
  tenantId: string,
  endsAt: string | null,
) {
  await db
    .prepare('UPDATE tenants SET renewal_canceled_at=?2 WHERE id=?1 AND auto_renew=0')
    .bind(tenantId, endsAt)
    .run();
}
