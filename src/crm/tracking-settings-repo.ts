import { splitTotal, totalColumn } from '../shared/list-total';
import type { WorkspaceTrackingConfig, WorkspaceWebhook } from './tracking-contract';

/** Colunas de `workspace_tracking_configs` que o painel pode alterar. */
export type TrackingConfigColumn =
  | 'meta_whatsapp_enabled'
  | 'meta_instagram_enabled'
  | 'meta_custom_dataset_id'
  | 'meta_custom_token_enc'
  | 'capi_events_json'
  | 'text_rules_json';

export interface TrackingConfigChange {
  column: TrackingConfigColumn;
  value: string | number | null;
  /** Mescla o JSON enviado ao valor salvo (`json_patch`) em vez de substituí-lo. */
  mergeJson?: boolean;
}

const deliveryFields = `id,kind,target_id,event_name,event_id,conversation_id,is_test,status,attempts,http_status,error_code,response_excerpt,created_at,completed_at,
  CASE WHEN kind='meta_capi' THEN coalesce(json_extract(payload_json,'$.channel'),'whatsapp')
    ELSE (SELECT c.channel FROM conversations c WHERE c.tenant_id=integration_deliveries.tenant_id
      AND c.id=integration_deliveries.conversation_id) END AS channel`;

export function trackingConfig(db: D1Database, tenantId: string) {
  return db
    .prepare('SELECT * FROM workspace_tracking_configs WHERE tenant_id=?1')
    .bind(tenantId)
    .first<WorkspaceTrackingConfig>();
}

/** Grava as alterações só se o módulo de tráfego estiver ativo (`tracking_workspaces`). */
export async function updateTrackingConfig(
  db: D1Database,
  tenantId: string,
  changes: TrackingConfigChange[],
) {
  if (!changes.length) return;
  const values: (string | number | null)[] = [tenantId];
  const sets = changes.map(({ column, value, mergeJson }) => {
    const parameter = '?' + values.push(value);
    return column + '=' + (mergeJson ? `json_patch(${column},${parameter})` : parameter);
  });
  await db.batch([
    db
      .prepare(`INSERT INTO workspace_tracking_configs(tenant_id) SELECT id FROM tracking_workspaces WHERE id=?1
        ON CONFLICT(tenant_id) DO NOTHING`)
      .bind(tenantId),
    db
      .prepare(`UPDATE workspace_tracking_configs SET ${sets.join(',')},updated_at=datetime('now')
        WHERE tenant_id=?1 AND EXISTS (SELECT 1 FROM tracking_workspaces WHERE id=?1)`)
      .bind(...values),
  ]);
}

export async function listWorkspaceWebhooks(db: D1Database, tenantId: string) {
  const { results } = await db
    .prepare('SELECT * FROM workspace_webhooks WHERE tenant_id=?1 ORDER BY created_at,id')
    .bind(tenantId)
    .all<WorkspaceWebhook>();
  return results;
}

export function workspaceWebhook(db: D1Database, tenantId: string, id: string) {
  return db
    .prepare('SELECT * FROM workspace_webhooks WHERE tenant_id=?1 AND id=?2')
    .bind(tenantId, id)
    .first<WorkspaceWebhook>();
}

export interface WebhookFields {
  name: string;
  url: string;
  events_json: string;
  active: number;
  secret_enc: string | null;
}

/** Cria o webhook se o módulo de tráfego estiver ativo. Retorna se gravou. */
export async function insertWorkspaceWebhook(
  db: D1Database,
  tenantId: string,
  id: string,
  fields: WebhookFields,
) {
  const result = await db
    .prepare(`INSERT INTO workspace_webhooks(tenant_id,id,name,url,events_json,active,secret_enc)
      SELECT id,?2,?3,?4,?5,?6,?7 FROM tracking_workspaces WHERE id=?1`)
    .bind(
      tenantId,
      id,
      fields.name,
      fields.url,
      fields.events_json,
      fields.active,
      fields.secret_enc,
    )
    .run();
  return result.meta.changes > 0;
}

/**
 * Atualiza só os campos marcados em `changed`. Retorna se gravou.
 * O gatilho `tracking_webhook_destination_changed` falha entregas pendentes se URL ou ativo mudarem.
 */
export async function updateWorkspaceWebhook(
  db: D1Database,
  tenantId: string,
  id: string,
  fields: WebhookFields,
  changed: Record<keyof WebhookFields, boolean>,
) {
  const result = await db
    .prepare(`UPDATE workspace_webhooks SET
      name=CASE WHEN ?8 THEN ?3 ELSE name END,url=CASE WHEN ?9 THEN ?4 ELSE url END,
      events_json=CASE WHEN ?10 THEN ?5 ELSE events_json END,active=CASE WHEN ?11 THEN ?6 ELSE active END,
      secret_enc=CASE WHEN ?12 THEN ?7 ELSE secret_enc END
      WHERE tenant_id=?1 AND id=?2 AND EXISTS (SELECT 1 FROM tracking_workspaces WHERE id=?1)`)
    .bind(
      tenantId,
      id,
      fields.name,
      fields.url,
      fields.events_json,
      fields.active,
      fields.secret_enc,
      changed.name,
      changed.url,
      changed.events_json,
      changed.active,
      changed.secret_enc,
    )
    .run();
  return result.meta.changes > 0;
}

/** Exclui o webhook e falha no mesmo lote as entregas pendentes daquele destino. */
export async function deleteWorkspaceWebhook(db: D1Database, tenantId: string, id: string) {
  await db.batch([
    db.prepare('DELETE FROM workspace_webhooks WHERE tenant_id=?1 AND id=?2').bind(tenantId, id),
    db
      .prepare(
        `UPDATE integration_deliveries
         SET status='failed',error_code='DESTINATION_REMOVED',completed_at=datetime('now'),lease_token=NULL,lease_until=0
         WHERE tenant_id=?1 AND kind='webhook' AND target_id=?2 AND status='pending'`,
      )
      .bind(tenantId, id),
  ]);
}

/** As 30 entregas mais recentes e o total do histórico. */
export async function recentIntegrationDeliveries(db: D1Database, tenantId: string) {
  const { results } = await db
    .prepare(
      `SELECT ${deliveryFields},${totalColumn} FROM integration_deliveries
      WHERE tenant_id=?1 ORDER BY created_at DESC,id DESC LIMIT 30`,
    )
    .bind(tenantId)
    .all<Record<string, unknown> & { total: number }>();
  const { items, total } = splitTotal(results);
  return { deliveries: items, total };
}

export function integrationDelivery(db: D1Database, tenantId: string, id: string) {
  return db
    .prepare(
      'SELECT ' + deliveryFields + ' FROM integration_deliveries WHERE id=?1 AND tenant_id=?2',
    )
    .bind(id, tenantId)
    .first<{ status: string }>();
}

export interface TestDelivery {
  id: string;
  kind: 'meta_capi' | 'webhook';
  target: string;
  eventName: string;
  eventId: string;
  conversationId: string | null;
  payload: unknown;
  nextAttemptAt: number;
}

/** Enfileira uma entrega de teste se o módulo de tráfego estiver ativo. Retorna se gravou. */
export async function insertTestDelivery(db: D1Database, tenantId: string, delivery: TestDelivery) {
  const result = await db
    .prepare(`INSERT INTO integration_deliveries(id,tenant_id,kind,target_id,event_name,event_id,
      conversation_id,payload_json,is_test,next_attempt_at)
      SELECT ?1,id,?3,?4,?5,?6,?7,?8,1,?9 FROM tracking_workspaces WHERE id=?2`)
    .bind(
      delivery.id,
      tenantId,
      delivery.kind,
      delivery.target,
      delivery.eventName,
      delivery.eventId,
      delivery.conversationId,
      JSON.stringify(delivery.payload),
      delivery.nextAttemptAt,
    )
    .run();
  return result.meta.changes > 0;
}

/**
 * Guarda o conjunto de dados que a Meta devolveu para a conta conectada do canal. Só grava se o
 * rastreamento estiver ativo; a conta (`account`) diz a qual WABA ou perfil o conjunto pertence.
 */
export async function saveChannelDataset(
  db: D1Database,
  tenantId: string,
  channel: 'whatsapp' | 'instagram',
  account: string,
  datasetId: string,
) {
  const column = channel === 'whatsapp' ? 'meta_whatsapp' : 'meta_instagram';
  await db.batch([
    db
      .prepare(`INSERT INTO workspace_tracking_configs(tenant_id) SELECT id FROM tracking_workspaces WHERE id=?1
        ON CONFLICT(tenant_id) DO NOTHING`)
      .bind(tenantId),
    db
      .prepare(`UPDATE workspace_tracking_configs SET ${column}_dataset_id=?2,${column}_dataset_account=?3,
        updated_at=datetime('now') WHERE tenant_id=?1 AND EXISTS (SELECT 1 FROM tracking_workspaces WHERE id=?1)`)
      .bind(tenantId, datasetId, account),
  ]);
}

/** Conversa do Instagram usada no teste, só do perfil conectado. */
export function instagramCapiTestConversation(
  db: D1Database,
  tenantId: string,
  conversationId: string,
) {
  return db
    .prepare(`SELECT c.external_contact_id AS igSid,a.external_account_id AS instagramAccountId
      FROM conversations c JOIN channel_accounts a ON a.id=c.channel_account_id AND a.tenant_id=c.tenant_id
      WHERE c.tenant_id=?1 AND c.id=?2 AND c.channel='instagram' AND a.channel='instagram'
        AND a.status='connected' AND a.access_token_enc IS NOT NULL`)
    .bind(tenantId, conversationId)
    .first<{ igSid: string; instagramAccountId: string }>();
}

/** Conversa do WhatsApp usada no teste, com o clique de anúncio quando houver. */
export function whatsappCapiTestConversation(
  db: D1Database,
  tenantId: string,
  conversationId: string,
) {
  return db
    .prepare(`SELECT COALESCE(ct.phone,c.external_contact_id) AS contact_phone,c.ctwa_clid,unixepoch(c.attributed_at) AS click_time
      FROM conversations c LEFT JOIN contacts ct ON ct.id=c.contact_id
      WHERE c.tenant_id=?1 AND c.channel='whatsapp' AND c.id=?2`)
    .bind(tenantId, conversationId)
    .first<{ contact_phone: string; ctwa_clid: string | null; click_time: number | null }>();
}
