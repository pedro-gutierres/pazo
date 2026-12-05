import type { BillingCycle, PlanOffer } from './plans';

export type OfferMigrationRow = {
  id: string;
  tenant_id: string;
  subscription_id: string;
  source_offer_id: string;
  target_offer_id: string;
  cycle: BillingCycle;
  effective_at: string;
  accept_by: string;
  email_to: string;
  notice_started_at: string | null;
  notice_sent_at: string | null;
  notice_id: string | null;
  notice_delivered_at: string | null;
  status: string;
};

export function findOpenOfferMigration(db: D1Database, tenantId: string) {
  return db
    .prepare(`SELECT * FROM plan_offer_migrations WHERE tenant_id=?1
    AND status IN ('notice_pending','offered','accepted','review','deferred')`)
    .bind(tenantId)
    .first<OfferMigrationRow>();
}

export function prepareAcceptOfferMigrationStatement(
  db: D1Database,
  migrationId: string,
  acceptedAt: string,
  acceptedBy: number,
) {
  return db
    .prepare(`UPDATE plan_offer_migrations SET status='accepted',accepted_at=?2,accepted_by=?3
    WHERE id=?1 AND status='offered'`)
    .bind(migrationId, acceptedAt, acceptedBy);
}

export async function listAdminBillingOverview(db: D1Database) {
  const [offers, migrations, reviews] = await Promise.all([
    db.prepare('SELECT * FROM plan_offers ORDER BY plan_id,version DESC').all(),
    db
      .prepare(
        'SELECT id,tenant_id,status,effective_at,notice_delivered_at,accepted_at FROM plan_offer_migrations ORDER BY effective_at DESC LIMIT 100',
      )
      .all(),
    db
      .prepare(
        'SELECT * FROM billing_reviews WHERE resolved_at IS NULL ORDER BY created_at DESC LIMIT 100',
      )
      .all(),
  ]);
  return {
    offers: offers.results,
    migrations: migrations.results,
    reviews: reviews.results,
  };
}

export async function publishPlanOffer(
  db: D1Database,
  offer: PlanOffer,
  environment: 'live' | 'sandbox',
  prices: { monthly: string; yearly: string },
) {
  await db.batch([
    db
      .prepare('UPDATE plan_offers SET published=0 WHERE plan_id=?1 AND published=1')
      .bind(offer.plan_id),
    db
      .prepare(
        'INSERT INTO plan_offers(id,plan_id,version,name,responses,transcription,images,professionals,voice,monthly,yearly,published,workspaces) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,1,?12)',
      )
      .bind(
        offer.id,
        offer.plan_id,
        offer.version,
        offer.name,
        offer.responses,
        offer.transcription,
        offer.images,
        null,
        offer.voice,
        offer.monthly,
        offer.yearly,
        offer.workspaces,
      ),
    ...(offer.plan_id === 'free'
      ? []
      : (['monthly', 'yearly'] as const).map((cycle) =>
          db
            .prepare('INSERT INTO plan_offer_prices VALUES (?1,?2,?3,?4)')
            .bind(environment, prices[cycle], offer.id, cycle),
        )),
  ]);
}

export async function hasOpenPlanChangeForTenant(db: D1Database, tenantId: string) {
  return db
    .prepare("SELECT 1 FROM plan_changes WHERE tenant_id=?1 AND status IN ('prepared','applied')")
    .bind(tenantId)
    .first();
}

export async function insertOfferMigration(
  db: D1Database,
  params: {
    id: string;
    tenantId: string;
    subscriptionId: string;
    sourceOfferId: string;
    targetOfferId: string;
    cycle: BillingCycle;
    effectiveAt: string;
    acceptBy: string;
    emailTo: string;
    status: 'notice_pending' | 'deferred';
  },
) {
  await db
    .prepare(`INSERT INTO plan_offer_migrations(id,tenant_id,subscription_id,source_offer_id,target_offer_id,cycle,effective_at,accept_by,email_to,status)
          VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)`)
    .bind(
      params.id,
      params.tenantId,
      params.subscriptionId,
      params.sourceOfferId,
      params.targetOfferId,
      params.cycle,
      params.effectiveAt,
      params.acceptBy,
      params.emailTo,
      params.status,
    )
    .run();
}

export async function resolveBillingReviewAndDeferMigration(db: D1Database, reviewId: string) {
  const result = await db.batch([
    db
      .prepare(
        'UPDATE billing_reviews SET resolved_at=CURRENT_TIMESTAMP WHERE id=?1 AND resolved_at IS NULL',
      )
      .bind(reviewId),
    db
      .prepare("UPDATE plan_offer_migrations SET status='deferred' WHERE id=?1 AND status='review'")
      .bind(reviewId),
  ]);
  return result.some((row) => row.meta.changes);
}

export async function updateOfferMigrationStatus(
  db: D1Database,
  migrationId: string,
  status: string,
) {
  await db
    .prepare('UPDATE plan_offer_migrations SET status=?2 WHERE id=?1')
    .bind(migrationId, status)
    .run();
}

export async function scheduleDeferredMigrationNotice(
  db: D1Database,
  params: {
    id: string;
    effectiveAt: string;
    acceptBy: string;
    emailTo: string;
  },
) {
  await db
    .prepare(`UPDATE plan_offer_migrations SET status='notice_pending',effective_at=?2,accept_by=?3,email_to=?4,
      notice_started_at=NULL,notice_sent_at=NULL,notice_id=NULL,notice_delivered_at=NULL WHERE id=?1`)
    .bind(params.id, params.effectiveAt, params.acceptBy, params.emailTo)
    .run();
}

export async function markOfferMigrationNoticeStarted(
  db: D1Database,
  migrationId: string,
  startedAt: string,
) {
  await db
    .prepare(
      'UPDATE plan_offer_migrations SET notice_started_at=COALESCE(notice_started_at,?2) WHERE id=?1',
    )
    .bind(migrationId, startedAt)
    .run();
}

export async function recordOfferMigrationNoticeSent(
  db: D1Database,
  migrationId: string,
  noticeId: string,
  sentAt: string,
) {
  await db
    .prepare('UPDATE plan_offer_migrations SET notice_id=?2,notice_sent_at=?3 WHERE id=?1')
    .bind(migrationId, noticeId, sentAt)
    .run();
}

export async function markOfferMigrationOffered(
  db: D1Database,
  migrationId: string,
  deliveredAt: string,
) {
  await db
    .prepare("UPDATE plan_offer_migrations SET status='offered',notice_delivered_at=?2 WHERE id=?1")
    .bind(migrationId, deliveredAt)
    .run();
}

export async function cancelOfferMigrationAndRenewal(
  db: D1Database,
  params: {
    migrationId: string;
    tenantId: string;
    ownerUserId: number | null;
    effectiveAt: string;
    subscriptionId: string;
  },
) {
  await db.batch([
    db
      .prepare("UPDATE plan_offer_migrations SET status='canceled' WHERE id=?1")
      .bind(params.migrationId),
    db
      .prepare('UPDATE tenants SET auto_renew=0,renewal_canceled_at=?2 WHERE id=?1')
      .bind(params.tenantId, params.effectiveAt),
    db
      .prepare(
        'UPDATE users SET auto_renew=0,renewal_canceled_at=?2 WHERE id=?1 AND stripe_subscription_id=?3',
      )
      .bind(params.ownerUserId, params.effectiveAt, params.subscriptionId),
  ]);
}

export async function flagOfferMigrationForReview(
  db: D1Database,
  migrationId: string,
  tenantId: string,
) {
  await db.batch([
    db
      .prepare(
        "UPDATE plan_offer_migrations SET status='review' WHERE id=?1 AND status IN ('offered','canceled')",
      )
      .bind(migrationId),
    db
      .prepare(
        "INSERT OR IGNORE INTO billing_reviews(id,tenant_id,reason) VALUES (?1,?2,'offer_cancellation_unconfirmed')",
      )
      .bind(migrationId, tenantId),
  ]);
}

export async function listOfferMigrationsDueForReconciliation(db: D1Database) {
  const { results } = await db
    .prepare(`SELECT m.* FROM plan_offer_migrations m JOIN tenants t ON t.id=m.tenant_id
    WHERE m.status='notice_pending' OR (m.status='offered' AND julianday(m.accept_by)<=julianday('now'))
      OR (m.status='canceled' AND m.notice_delivered_at IS NOT NULL AND m.accepted_at IS NULL
        AND t.stripe_subscription_id=m.subscription_id AND t.renewal_canceled_at IS NULL
        AND t.billing_status='active' AND julianday(m.effective_at)>julianday('now')
        AND NOT EXISTS(SELECT 1 FROM plan_offer_migrations current WHERE current.tenant_id=m.tenant_id
          AND current.status IN ('notice_pending','offered','accepted','review','deferred')))
      OR (m.status='deferred' AND julianday(t.subscription_ends_at)>julianday(m.effective_at)
        AND julianday(t.subscription_ends_at)>julianday('now','+30 days','+2 hours')) ORDER BY m.effective_at LIMIT 10`)
    .all<OfferMigrationRow>();
  return results;
}

export async function findOfferMigrationById(db: D1Database, migrationId: string) {
  return db
    .prepare('SELECT * FROM plan_offer_migrations WHERE id=?1')
    .bind(migrationId)
    .first<OfferMigrationRow>();
}
