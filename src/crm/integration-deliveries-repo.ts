import type { WorkspaceTrackingConfig, WorkspaceWebhook } from './tracking-contract';

export interface IntegrationDeliveryRecord {
  id: string;
  tenant_id: string;
  kind: 'meta_capi' | 'webhook';
  target_id: string;
  event_name: string;
  event_id: string;
  conversation_id: string | null;
  payload_json: string;
  attempts: number;
  is_test: number;
}

export type MetaDeliveryCredentials = Pick<
  WorkspaceTrackingConfig,
  'meta_page_id' | 'meta_access_token_enc' | 'meta_test_event_code'
> & {
  contact_phone: string | null;
  waba_id: string | null;
};

export function findInstagramMetaDeliveryCredentials(
  db: D1Database,
  delivery: IntegrationDeliveryRecord,
  instagramAccountId: string,
  igSid: string,
) {
  return db
    .prepare(`SELECT cfg.meta_instagram_test_event_code AS meta_test_event_code,
        a.access_token_enc AS meta_access_token_enc,NULL AS meta_page_id,NULL AS contact_phone,NULL AS waba_id
      FROM workspace_tracking_configs cfg JOIN tracking_workspaces t ON t.id=cfg.tenant_id
      JOIN conversations c ON c.tenant_id=t.id AND c.id=?2 AND c.channel='instagram' AND c.external_contact_id=?7
      JOIN channel_accounts a ON a.tenant_id=t.id AND a.id=c.channel_account_id AND a.channel='instagram'
        AND a.status='connected' AND a.external_account_id=?6 AND a.access_token_enc IS NOT NULL
      WHERE cfg.tenant_id=?1 AND cfg.meta_instagram_dataset_id=?3 AND cfg.meta_instagram_account_id=a.external_account_id
        AND (?4=1 OR cfg.meta_instagram_capi_enabled=1)
        AND EXISTS (SELECT 1 FROM integration_deliveries d WHERE d.id=?5 AND d.status='pending')`)
    .bind(
      delivery.tenant_id,
      delivery.conversation_id,
      delivery.target_id,
      delivery.is_test,
      delivery.id,
      instagramAccountId,
      igSid,
    )
    .first<MetaDeliveryCredentials>();
}

export function findWhatsAppMetaDeliveryCredentials(
  db: D1Database,
  delivery: IntegrationDeliveryRecord,
) {
  return db
    .prepare(`SELECT cfg.*,COALESCE(ct.phone,c.external_contact_id) AS contact_phone,t.waba_id FROM workspace_tracking_configs cfg
      JOIN tracking_workspaces t ON t.id=cfg.tenant_id
      LEFT JOIN conversations c ON c.tenant_id=t.id AND c.id=?2 AND c.channel='whatsapp'
      LEFT JOIN contacts ct ON ct.id=c.contact_id
      WHERE cfg.tenant_id=?1 AND cfg.meta_dataset_id=?3 AND (?4=1 OR cfg.meta_capi_enabled=1)
        AND EXISTS (SELECT 1 FROM integration_deliveries d WHERE d.id=?5 AND d.status='pending')`)
    .bind(
      delivery.tenant_id,
      delivery.conversation_id,
      delivery.target_id,
      delivery.is_test,
      delivery.id,
    )
    .first<MetaDeliveryCredentials>();
}

export async function hasValidDeliveryLease(
  db: D1Database,
  deliveryId: string,
  leaseToken: string,
): Promise<boolean> {
  const valid = await db
    .prepare('SELECT 1 AS valid FROM integration_deliveries WHERE id=?1 AND lease_token=?2')
    .bind(deliveryId, leaseToken)
    .first<number>('valid');
  return Boolean(valid);
}

export function findActiveWebhookForDelivery(db: D1Database, delivery: IntegrationDeliveryRecord) {
  return db
    .prepare(`SELECT w.* FROM workspace_webhooks w JOIN tracking_workspaces t ON t.id=w.tenant_id
      WHERE w.tenant_id=?1 AND w.id=?2 AND (w.active=1 OR ?3=1)`)
    .bind(delivery.tenant_id, delivery.target_id, delivery.is_test)
    .first<WorkspaceWebhook>();
}

export function claimIntegrationDelivery(
  db: D1Database,
  params: {
    id: string;
    leaseUntil: number;
    leaseToken: string;
    now: number;
    directTest: boolean;
    maxAttempts: number;
  },
) {
  return db
    .prepare(`UPDATE integration_deliveries
      SET attempts=attempts+1,lease_until=?2,lease_token=?3
      WHERE id=?1 AND status='pending' AND (next_attempt_at<=?4 OR (?5=1 AND is_test=1))
        AND lease_until<=?4 AND attempts<CASE WHEN is_test=1 THEN 1 ELSE ?6 END RETURNING *`)
    .bind(
      params.id,
      params.leaseUntil,
      params.leaseToken,
      params.now,
      params.directTest ? 1 : 0,
      params.maxAttempts,
    )
    .first<IntegrationDeliveryRecord>();
}

export async function finishIntegrationDelivery(
  db: D1Database,
  params: {
    id: string;
    leaseToken: string;
    status: 'pending' | 'failed' | 'sent';
    httpStatus: number | null;
    errorCode: string | null;
    excerpt: string | null;
    nextAttemptAt: number;
    completedAtIso: string | null;
  },
) {
  await db
    .prepare(`UPDATE integration_deliveries SET status=?3,http_status=?4,error_code=?5,response_excerpt=?6,
      next_attempt_at=?7,completed_at=datetime(?8),lease_token=NULL,lease_until=0 WHERE id=?1 AND lease_token=?2`)
    .bind(
      params.id,
      params.leaseToken,
      params.status,
      params.httpStatus,
      params.errorCode,
      params.excerpt,
      params.nextAttemptAt,
      params.completedAtIso,
    )
    .run();
}

export async function failExpiredIntegrationDeliveries(
  db: D1Database,
  params: {
    completedAtIso: string;
    now: number;
    maxAttempts: number;
    tenantId: string | null;
    limit: number;
  },
) {
  await db
    .prepare(`UPDATE integration_deliveries SET status='failed',error_code='LEASE_EXPIRED',
      completed_at=datetime(?1),lease_token=NULL,lease_until=0 WHERE id IN (
      SELECT id FROM integration_deliveries WHERE status='pending' AND lease_until<=?2 AND next_attempt_at<=?2
        AND attempts>=CASE WHEN is_test=1 THEN 1 ELSE ?3 END AND (?4 IS NULL OR tenant_id=?4)
      ORDER BY next_attempt_at LIMIT ?5)`)
    .bind(params.completedAtIso, params.now, params.maxAttempts, params.tenantId, params.limit)
    .run();
}

export async function listDueIntegrationDeliveryIds(
  db: D1Database,
  now: number,
  tenantId: string | null,
  limit: number,
) {
  const { results } = await db
    .prepare(`SELECT id FROM integration_deliveries
      WHERE status='pending' AND next_attempt_at<=?1 AND lease_until<=?1 AND (?2 IS NULL OR tenant_id=?2)
      ORDER BY next_attempt_at,created_at,id LIMIT ?3`)
    .bind(now, tenantId, limit)
    .all<{ id: string }>();
  return results;
}

export async function deleteCompletedIntegrationDeliveriesBefore(
  db: D1Database,
  cutoffIso: string,
) {
  await db
    .prepare(`DELETE FROM integration_deliveries WHERE id IN (
    SELECT id FROM integration_deliveries WHERE status IN ('sent','failed') AND completed_at IS NOT NULL
      AND completed_at<datetime(?1) ORDER BY completed_at LIMIT 1000)`)
    .bind(cutoffIso)
    .run();
}
