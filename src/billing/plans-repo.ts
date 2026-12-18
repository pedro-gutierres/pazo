import type { Tenant, TenantRow } from '../shared/types';
import type { BillingCycle, PlanMetric, PlanOffer } from './billing-contract';
import { ALWAYS, paramAfter, type SqlGuard } from '../shared/sql-guard';

export const offerColumns =
  'id,plan_id,version,name,responses,transcription,images,professionals,voice,monthly,yearly,published,workspaces';
const offerJson = `json_object(${offerColumns
  .split(',')
  .map((column) => `'${column}',o.${column}`)
  .join(',')})`;
const paidOfferId = `COALESCE(NULLIF(u.plan_offer_id,'free-v1'),u.plan_tier||'-v1')`;
const freeOfferId = `(SELECT id FROM plan_offers WHERE plan_id='free' AND published=1)`;
export const effectiveAccountOfferId = `CASE
  WHEN u.plan_tier IN ('pro','ultra') AND COALESCE(u.paid_access_revoked,0)=0
    AND (julianday(u.subscription_ends_at)>julianday('now') OR (
      u.stripe_subscription_id IS NOT NULL AND u.auto_renew=1 AND u.renewal_canceled_at IS NULL
      AND u.billing_status IN ('active','past_due') AND julianday(u.subscription_ends_at,'+7 days')>julianday('now')
    )) THEN ${paidOfferId}
  ELSE ${freeOfferId} END`;
export const tenantOfferFrom =
  'FROM tenants LEFT JOIN users u ON u.id=tenants.owner_user_id LEFT JOIN agenda_config ac ON ac.tenant_id=tenants.id';
const accountBillingColumns = [
  'subscription_starts_at',
  'subscription_ends_at',
  'stripe_customer_id',
  'stripe_subscription_id',
  'billing_cycle',
  'auto_renew',
  'quota_anchor_at',
  'quota_bridge_at',
  'plan_price_id',
  'paid_transaction_id',
  'paid_access_revoked',
  'billing_status',
  'billing_event_at',
  'billing_next_at',
  'renewal_canceled_at',
  'plan_status',
];
const workspaceColumns = [
  'id',
  'slug',
  'name',
  'active',
  'created_at',
  'owner_user_id',
  'business_profile',
  'preset_id',
  'vertical',
  'niche_template',
  'monthly_responses_limit',
  'legal_name',
  'cnpj',
  'admin_phone',
  'responsible_name',
  'contact_email',
];
export const tenantOfferSelect = `${workspaceColumns.map((column) => `tenants.${column}`).join(',')},
  ac.agenda_ready_at,ac.agenda_reviewed_at,ac.schedule_mode,
  COALESCE(u.plan_tier,'free') AS plan_tier,
  CASE WHEN u.plan_tier IN ('pro','ultra') THEN ${paidOfferId} ELSE ${freeOfferId} END AS plan_offer_id,
  COALESCE(u.commercial_status,'free') AS commercial_status,
  ${accountBillingColumns.map((column) => `u.${column} AS ${column}`).join(',')},
  (SELECT ${offerJson} FROM plan_offers o WHERE o.id=${paidOfferId}) AS active_offer,
  (SELECT ${offerJson} FROM plan_offers o WHERE o.id=${freeOfferId}) AS free_offer`;

/** Leitura leve do negócio e sua assinatura/oferta, sem puxar catálogo ou canais. */
export async function getBillingTenantById(
  db: D1Database,
  tenantId: string,
): Promise<Tenant | null> {
  const row = await db
    .prepare(`SELECT ${tenantOfferSelect} ${tenantOfferFrom} WHERE tenants.id = ?1`)
    .bind(tenantId)
    .first<TenantRow>();
  if (!row) return null;
  return {
    ...row,
    whatsapp: null,
    active_people_count: 0,
    catalog: [],
    catalog_snapshot: '[]',
    account_settings: {},
    channels_snapshot: '[]',
    addons: [],
    addons_snapshot: '[]',
  };
}

export async function findAccountOffer(db: D1Database, userId: number) {
  return db
    .prepare(`SELECT o.* FROM users u JOIN plan_offers o
    ON o.id=${effectiveAccountOfferId} WHERE u.id=?1`)
    .bind(userId)
    .first<PlanOffer>();
}

export async function listPublishedOffers(db: D1Database) {
  const { results } = await db
    .prepare(
      `SELECT ${offerColumns} FROM plan_offers WHERE published=1 ORDER BY plan_id<>'free',plan_id`,
    )
    .all<PlanOffer>();
  return results;
}

export async function findOfferById(db: D1Database, id: string) {
  return db
    .prepare(`SELECT ${offerColumns} FROM plan_offers WHERE id=?1`)
    .bind(id)
    .first<PlanOffer>();
}

export async function findOfferByEnvironmentPrice(
  db: D1Database,
  environment: 'live' | 'sandbox',
  priceId: string,
) {
  return db
    .prepare(`SELECT o.*,p.cycle FROM plan_offer_prices p JOIN plan_offers o ON o.id=p.offer_id
    WHERE p.environment=?1 AND p.price_id=?2`)
    .bind(environment, priceId)
    .first<PlanOffer & { cycle: BillingCycle }>();
}

export async function findOfferPriceId(
  db: D1Database,
  offerId: string,
  environment: 'live' | 'sandbox',
  cycle: BillingCycle,
) {
  return db
    .prepare(
      'SELECT price_id FROM plan_offer_prices WHERE offer_id=?1 AND environment=?2 AND cycle=?3',
    )
    .bind(offerId, environment, cycle)
    .first<string>('price_id');
}

export async function findPlanUsageStatus(
  db: D1Database,
  tenantId: string,
  metric: PlanMetric,
  requestId: string,
) {
  return db
    .prepare('SELECT status FROM plan_usage WHERE tenant_id=?1 AND metric=?2 AND request_id=?3')
    .bind(tenantId, metric, requestId)
    .first<{ status: string }>();
}

export async function findTenantWithOffer(db: D1Database, tenantId: string) {
  return db
    .prepare(`SELECT ${tenantOfferSelect} ${tenantOfferFrom} WHERE tenants.id=?1`)
    .bind(tenantId)
    .first<TenantRow>();
}

export async function deleteReleasedPlanUsage(
  db: D1Database,
  tenantId: string,
  metric: PlanMetric,
  requestId: string,
) {
  await db
    .prepare(
      "DELETE FROM plan_usage WHERE tenant_id=?1 AND metric=?2 AND request_id=?3 AND status='released'",
    )
    .bind(tenantId, metric, requestId)
    .run();
}

export async function reservePlanUsageRow(
  db: D1Database,
  params: {
    tenantId: string;
    windowKey: string;
    metric: PlanMetric;
    requestId: string;
    amount: number;
    limit: number | null;
    reservedAt: string;
    carryMonth: string | null;
    graceFrom: string | null;
    graceLimit: number | null;
    billingEventAt: string | null;
    quotaAnchorAt: string | null;
    paidAccessRevoked: number;
    renewalCanceledAt: string | null;
    autoRenew: number;
    planOfferId: string | null;
    planTier: string | null;
    baseMonth: string;
    ownerUserId: number | null;
  },
) {
  // The insert and its quota trigger are one atomic database statement.
  return db
    .prepare(`INSERT INTO plan_usage(user_id,tenant_id,month,metric,request_id,amount,limit_value,reserved_at,carry_month,grace_from,grace_limit,base_month)
      SELECT ?19,t.id,?2,?3,?4,?5,?6,?7,?8,?9,?10,?18 FROM tenants t
      LEFT JOIN users u ON u.id=t.owner_user_id
      WHERE t.id=?1 AND t.active=1
        AND u.billing_event_at IS ?11
        AND u.quota_anchor_at IS ?12
        AND COALESCE(u.paid_access_revoked,0)=?13
        AND u.renewal_canceled_at IS ?14
        AND COALESCE(u.auto_renew,1)=?15
        AND (CASE WHEN u.plan_tier IN ('pro','ultra') THEN ${paidOfferId} ELSE ${freeOfferId} END) IS ?16
        AND COALESCE(u.plan_tier,'free') IS ?17
        AND t.owner_user_id IS ?19`)
    .bind(
      params.tenantId,
      params.windowKey,
      params.metric,
      params.requestId,
      params.amount,
      params.limit,
      params.reservedAt,
      params.carryMonth,
      params.graceFrom,
      params.graceLimit,
      params.billingEventAt,
      params.quotaAnchorAt,
      params.paidAccessRevoked,
      params.renewalCanceledAt,
      params.autoRenew,
      params.planOfferId,
      params.planTier,
      params.baseMonth,
      params.ownerUserId,
    )
    .run();
}

/**
 * Peça de gravação: encerra (`completed`) ou devolve (`released`) uma reserva de uso, para o
 * chamador pôr no mesmo `batch` da entrega. `withImages` inclui as reservas de imagem da mesma
 * resposta (`<requestId>:image:<n>`); `guard` só deixa gravar enquanto a condição valer.
 */
export function settlePlanUsageStatement(
  db: D1Database,
  input: {
    tenantId: string;
    requestId: string;
    status: 'released' | 'completed';
    metrics?: readonly PlanMetric[];
    withImages?: boolean;
    guard?: SqlGuard;
  },
): D1PreparedStatement {
  const guard = input.guard ?? ALWAYS;
  const at = paramAfter(guard);
  const images = input.withImages
    ? ` OR (metric='images' AND instr(request_id,${at(3)}||':image:')=1)`
    : '';
  const metrics = input.metrics?.length
    ? ` AND metric IN (${input.metrics.map((metric) => `'${metric}'`).join(',')})`
    : '';
  return db
    .prepare(
      `UPDATE plan_usage SET status=${at(1)} WHERE tenant_id=${at(2)} AND status='reserved'
      AND (request_id=${at(3)}${images})${metrics} AND (${guard.sql})`,
    )
    .bind(...guard.binds, input.status, input.tenantId, input.requestId);
}

export async function updatePlanUsageStatus(
  db: D1Database,
  tenantId: string,
  metric: PlanMetric,
  requestId: string,
  status: 'released' | 'completed',
) {
  await db
    .prepare(
      "UPDATE plan_usage SET status=?4 WHERE tenant_id=?1 AND metric=?2 AND request_id=?3 AND status='reserved'",
    )
    .bind(tenantId, metric, requestId, status)
    .run();
}

export async function findTenantOwnerUserId(db: D1Database, tenantId: string) {
  return db
    .prepare('SELECT owner_user_id FROM tenants WHERE id=?1')
    .bind(tenantId)
    .first<number>('owner_user_id');
}

/** Uso do período por negócio e por cota; `planUsage` soma a conta inteira. */
export async function listPlanUsageTotals(
  db: D1Database,
  params: {
    targetUserId: number | null;
    paidWindowKey: string;
    paidWindowCarry: string | null;
    graceFrom: string | null;
    tenantId: string;
  },
) {
  const { results } = await db
    .prepare(`SELECT p.metric,p.tenant_id,t.name,
    SUM(CASE WHEN p.reserved_at>=?4 THEN p.amount ELSE 0 END) AS grace_used,SUM(p.amount) AS used
    FROM plan_usage p LEFT JOIN tenants t ON t.id=p.tenant_id WHERE (
      (?1 IS NOT NULL AND (p.user_id = ?1 OR p.tenant_id = ?5))
      OR (?1 IS NULL AND p.tenant_id = ?5)
    ) AND p.status!='released'
      AND (p.month IN (?2,?3) OR (length(p.month)=7 AND p.reserved_at>=?2) OR p.reserved_at>=?4)
    GROUP BY p.tenant_id,p.metric`)
    .bind(
      params.targetUserId,
      params.paidWindowKey,
      params.paidWindowCarry,
      params.graceFrom,
      params.tenantId,
    )
    .all<{
      metric: PlanMetric;
      tenant_id: string;
      name: string | null;
      used: number;
      grace_used: number;
    }>();
  return results;
}

export async function hasOpenBillingReview(db: D1Database, tenantId: string) {
  return db
    .prepare('SELECT 1 FROM billing_reviews WHERE tenant_id=?1 AND resolved_at IS NULL LIMIT 1')
    .bind(tenantId)
    .first();
}

export async function downgradeTenantToFreePlan(
  db: D1Database,
  tenantId: string,
  targetUserId: number | null,
) {
  const updated = await db
    .prepare(`UPDATE users SET plan_tier='free',plan_offer_id=NULL,commercial_status='free',auto_renew=0
      WHERE id=COALESCE(?2,(SELECT owner_user_id FROM tenants WHERE id=?1))
        AND NOT COALESCE(julianday(subscription_ends_at)>julianday('now'),0)
        AND (stripe_subscription_id IS NULL OR billing_status='canceled')`)
    .bind(tenantId, targetUserId)
    .run();
  return updated.meta.changes > 0;
}

export async function findTenantNotificationContact(db: D1Database, tenantId: string) {
  return db
    .prepare('SELECT contact_email, responsible_name FROM tenants WHERE id=?1')
    .bind(tenantId)
    .first<{ contact_email: string; responsible_name: string }>();
}
