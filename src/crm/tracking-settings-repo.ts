import { splitTotal, totalColumn } from '../shared/list-total';
import type {
  IntegrationDelivery,
  WorkspaceTrackingConfig,
  WorkspaceWebhook,
} from './tracking-contract';

/** Preferências comuns e controles das conexões do painel. */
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
  CASE WHEN kind='meta_capi' THEN json_extract(payload_json,'$.channel')
    ELSE (SELECT c.channel FROM conversations c WHERE c.tenant_id=integration_deliveries.tenant_id
      AND c.id=integration_deliveries.conversation_id) END AS channel`;

export function trackingConfig(db: D1Database, tenantId: string) {
  return db
    .prepare(`WITH single_account AS (
      SELECT channel,min(id) AS id FROM channel_accounts WHERE tenant_id=?1 AND status='connected'
      GROUP BY channel HAVING count(*)=1
    )
    SELECT cfg.*,coalesce(w.enabled,1) AS meta_whatsapp_enabled,coalesce(i.enabled,1) AS meta_instagram_enabled,
      w.dataset_id AS meta_whatsapp_dataset_id,w.dataset_account AS meta_whatsapp_dataset_account,
      i.dataset_id AS meta_instagram_dataset_id,i.dataset_account AS meta_instagram_dataset_account
    FROM workspace_tracking_configs cfg
    LEFT JOIN connection_tracking_configs w ON w.tenant_id=cfg.tenant_id AND w.channel_account_id=(SELECT id FROM single_account WHERE channel='whatsapp')
    LEFT JOIN connection_tracking_configs i ON i.tenant_id=cfg.tenant_id AND i.channel_account_id=(SELECT id FROM single_account WHERE channel='instagram')
    WHERE cfg.tenant_id=?1`)
    .bind(tenantId)
    .first<WorkspaceTrackingConfig>();
}

export interface ConnectionTrackingToggle {
  channelAccountId: number;
  enabled: number;
}

export interface ConnectedTrackingAccountRow {
  channel_account_id: number;
  channel: 'whatsapp' | 'instagram';
  external_account_id: string;
  waba_id: string | null;
  access_token_enc: string | null;
  connection_version: number;
  label: string;
  enabled: number;
  dataset_id: string | null;
  dataset_account: string | null;
}

export async function listConnectedTrackingAccounts(
  db: D1Database,
  tenantId: string,
): Promise<ConnectedTrackingAccountRow[]> {
  const { results } = await db
    .prepare(`SELECT a.id AS channel_account_id, a.channel, a.external_account_id, a.waba_id,
      a.access_token_enc, a.connection_version,
      CASE WHEN a.channel='instagram'
        THEN COALESCE(CASE WHEN nullif(trim(a.username),'') IS NOT NULL THEN '@' || trim(a.username) END,
          NULLIF(trim(a.display_name),''), a.external_account_id)
        ELSE COALESCE(NULLIF(trim(a.username),''), NULLIF(trim(a.display_name),''), a.external_account_id)
        END AS label,
      coalesce(k.enabled, 1) AS enabled, k.dataset_id, k.dataset_account
    FROM channel_accounts a
    LEFT JOIN connection_tracking_configs k ON k.tenant_id=a.tenant_id AND k.channel_account_id=a.id
    WHERE a.tenant_id=?1 AND a.channel IN ('whatsapp','instagram') AND a.status='connected'
    ORDER BY a.channel, a.id`)
    .bind(tenantId)
    .all<ConnectedTrackingAccountRow>();
  return results;
}

/** Só grava com Tráfego ativo. Os gatilhos tracking_custom_pixel_changed e
 * tracking_capi_channel_disabled cancelam as pendências afetadas no mesmo lote. */
export async function updateTrackingConfig(
  db: D1Database,
  tenantId: string,
  changes: TrackingConfigChange[],
  connectionToggles: ConnectionTrackingToggle[] = [],
) {
  if (!changes.length && !connectionToggles.length) return;
  const values: (string | number | null)[] = [tenantId];
  const toggles = changes.filter(({ column }) => column.endsWith('_enabled'));
  const sets = changes
    .filter(({ column }) => !column.endsWith('_enabled'))
    .map(({ column, value, mergeJson }) => {
      const parameter = '?' + values.push(value);
      return column + '=' + (mergeJson ? `json_patch(${column},${parameter})` : parameter);
    });
  await db.batch([
    db
      .prepare(`INSERT INTO workspace_tracking_configs(tenant_id) SELECT id FROM tracking_workspaces WHERE id=?1
        ON CONFLICT(tenant_id) DO NOTHING`)
      .bind(tenantId),
    ...toggles.flatMap(({ column, value }) => {
      const channel = column === 'meta_whatsapp_enabled' ? 'whatsapp' : 'instagram';
      return [
        db
          .prepare(`INSERT INTO crm_assert(ok) SELECT count(*)=1 FROM channel_accounts
          WHERE tenant_id=?1 AND channel=?2 AND status='connected'`)
          .bind(tenantId, channel),
        db
          .prepare(`INSERT OR IGNORE INTO connection_tracking_configs(tenant_id,channel_account_id)
          SELECT a.tenant_id,min(a.id) FROM channel_accounts a JOIN tracking_workspaces t ON t.id=a.tenant_id
          WHERE a.tenant_id=?1 AND a.channel=?2 AND a.status='connected' GROUP BY a.tenant_id HAVING count(*)=1`)
          .bind(tenantId, channel),
        db
          .prepare(`UPDATE connection_tracking_configs SET enabled=?3,revision=revision+1
          WHERE tenant_id=?1 AND channel_account_id=(SELECT min(id) FROM channel_accounts
            WHERE tenant_id=?1 AND channel=?2 AND status='connected' HAVING count(*)=1)
          AND EXISTS (SELECT 1 FROM tracking_workspaces WHERE id=?1)`)
          .bind(tenantId, channel, value),
      ];
    }),
    ...connectionToggles.flatMap(({ channelAccountId, enabled }) => [
      db
        .prepare(`INSERT INTO crm_assert(ok) SELECT EXISTS(SELECT 1 FROM channel_accounts
        WHERE tenant_id=?1 AND id=?2 AND channel IN ('whatsapp','instagram') AND status='connected')`)
        .bind(tenantId, channelAccountId),
      db
        .prepare(`INSERT OR IGNORE INTO connection_tracking_configs(tenant_id,channel_account_id)
        SELECT a.tenant_id,a.id FROM channel_accounts a JOIN tracking_workspaces t ON t.id=a.tenant_id
        WHERE a.tenant_id=?1 AND a.id=?2 AND a.status='connected'`)
        .bind(tenantId, channelAccountId),
      db
        .prepare(`UPDATE connection_tracking_configs SET enabled=?3,revision=revision+1
        WHERE tenant_id=?1 AND channel_account_id=?2
        AND EXISTS (SELECT 1 FROM tracking_workspaces WHERE id=?1)`)
        .bind(tenantId, channelAccountId, enabled),
    ]),
    db
      .prepare(`UPDATE workspace_tracking_configs SET ${[...sets, "updated_at=datetime('now')"].join(',')}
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
    .all<IntegrationDelivery & { total: number }>();
  const { items, total } = splitTotal(results);
  return { deliveries: items, total };
}

export function integrationDelivery(db: D1Database, tenantId: string, id: string) {
  return db
    .prepare(
      'SELECT ' + deliveryFields + ' FROM integration_deliveries WHERE id=?1 AND tenant_id=?2',
    )
    .bind(id, tenantId)
    .first<IntegrationDelivery>();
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
      conversation_id,payload_json,is_test,next_attempt_at,channel_account_id,connection_version)
      SELECT ?1,t.id,?3,?4,?5,?6,?7,?8,1,?9,a.id,a.connection_version FROM tracking_workspaces t
      LEFT JOIN conversations c ON c.tenant_id=t.id AND c.id=?7 AND c.channel=?4
      LEFT JOIN channel_accounts a ON a.tenant_id=t.id AND a.id=c.channel_account_id AND a.channel=c.channel AND a.status='connected'
      WHERE t.id=?2 AND (?3='webhook' OR a.id IS NOT NULL)`)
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
  accountId: number | null = null,
  version: number | null = null,
) {
  await db
    .prepare(`INSERT INTO connection_tracking_configs(tenant_id,channel_account_id,dataset_id,dataset_account)
    SELECT a.tenant_id,min(a.id),?2,?3 FROM channel_accounts a JOIN tracking_workspaces t ON t.id=a.tenant_id
    WHERE a.tenant_id=?1 AND a.channel=?4 AND a.status='connected'
      AND (CASE WHEN a.channel='whatsapp' THEN a.waba_id ELSE a.external_account_id END)=?3
      AND (?5 IS NULL OR (a.id=?5 AND a.connection_version=?6))
    GROUP BY a.tenant_id HAVING count(*)=1
    ON CONFLICT(tenant_id,channel_account_id) DO UPDATE SET dataset_id=excluded.dataset_id,
      dataset_account=excluded.dataset_account,revision=revision+1`)
    .bind(tenantId, datasetId, account, channel, accountId, version)
    .run();
}

/** Conversa do Instagram usada no teste, só do perfil conectado. */
export function instagramCapiTestConversation(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  channelAccountId?: number,
) {
  return db
    .prepare(`SELECT c.channel_account_id,c.external_contact_id AS igSid,a.external_account_id AS instagramAccountId
      FROM conversations c JOIN channel_accounts a ON a.id=c.channel_account_id AND a.tenant_id=c.tenant_id
      WHERE c.tenant_id=?1 AND c.id=?2 AND c.channel='instagram' AND a.channel='instagram'
        AND a.status='connected' AND a.access_token_enc IS NOT NULL
        AND (?3 IS NULL OR c.channel_account_id=?3)`)
    .bind(tenantId, conversationId, channelAccountId ?? null)
    .first<{ channel_account_id: number; igSid: string; instagramAccountId: string }>();
}

/** Conversa do WhatsApp usada no teste, com o clique de anúncio quando houver. */
export function whatsappCapiTestConversation(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  channelAccountId?: number,
) {
  return db
    .prepare(`SELECT c.channel_account_id,w.waba_id,COALESCE(ct.phone,c.external_contact_id) AS contact_phone,c.ctwa_clid,unixepoch(c.attributed_at) AS click_time
      FROM conversations c LEFT JOIN contacts ct ON ct.id=c.contact_id AND ct.tenant_id=c.tenant_id
      LEFT JOIN whatsapp_accounts w ON w.tenant_id=c.tenant_id AND w.account_id=c.channel_account_id
      WHERE c.tenant_id=?1 AND c.channel='whatsapp' AND c.id=?2
        AND (?3 IS NULL OR c.channel_account_id=?3)`)
    .bind(tenantId, conversationId, channelAccountId ?? null)
    .first<{
      channel_account_id: number;
      waba_id: string | null;
      contact_phone: string;
      ctwa_clid: string | null;
      click_time: number | null;
    }>();
}
