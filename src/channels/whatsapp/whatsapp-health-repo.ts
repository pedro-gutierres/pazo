import type { Tenant } from '../../shared/types';

export type WhatsAppHealthConnection = Pick<Tenant, 'id' | 'phone_number_id' | 'access_token_enc'>;
export type WhatsAppHealthSignal =
  | 'connected'
  | 'inbound'
  | 'disconnected'
  | 'transient'
  | 'configuration';

export interface WhatsAppHealthAlert {
  id: string;
  tenant_id: string;
  recipient: string;
  workspace_name: string;
  workspace_slug: string;
  owner_slug: string;
  incident_at: string;
  attempts: number;
  kind: 'whatsapp' | 'attendance_claude';
}

export async function updateTenantWhatsAppHealth(
  db: D1Database,
  connection: WhatsAppHealthConnection,
  signal: WhatsAppHealthSignal,
  now: string,
  reason?: string,
): Promise<boolean> {
  const current = 'WHERE id=?1 AND phone_number_id=?2 AND access_token_enc IS ?3 AND active=1';
  const timestamp = 'AND (wa_health_updated_at IS NULL OR wa_health_updated_at<=?4)';
  const sql =
    signal === 'connected' || signal === 'inbound'
      ? `UPDATE tenants SET wa_health_status='connected',wa_health_error=NULL,wa_health_failures=0,
          wa_alert_sent_at=NULL,wa_health_updated_at=?4 ${current} ${timestamp}
          AND ${
            signal === 'inbound'
              ? "wa_health_status='unknown' AND access_token_enc IS NOT NULL"
              : "(wa_health_status<>'connected' OR wa_health_failures>0)"
          }`
      : signal === 'transient'
        ? `UPDATE tenants SET wa_health_failures=wa_health_failures+1,
            wa_health_status=CASE WHEN wa_health_failures>=2 THEN 'error' ELSE wa_health_status END,
            wa_health_error=CASE WHEN wa_health_failures>=2 THEN ?5 ELSE wa_health_error END,
            wa_health_updated_at=CASE WHEN wa_health_failures>=2 THEN ?4 ELSE wa_health_updated_at END
            ${current} ${timestamp} AND wa_health_status<>'disconnected' AND wa_health_failures<3`
        : `UPDATE tenants SET wa_health_status='${signal === 'configuration' ? 'error' : 'disconnected'}',
            wa_health_error=?5,wa_health_updated_at=?4,wa_health_failures=0,wa_alert_sent_at=NULL
            ${current} ${timestamp} AND ${
              signal === 'configuration'
                ? "wa_health_status<>'disconnected' AND (wa_health_status<>'error' OR wa_health_error IS NOT ?5)"
                : "(wa_health_status<>'disconnected' OR wa_health_error IS NULL)"
            }`;
  const statement = db.prepare(sql);
  const args = [
    connection.id,
    connection.phone_number_id,
    connection.access_token_enc ?? null,
    now,
  ];
  const result = await (sql.includes('?5')
    ? statement.bind(...args, reason)
    : statement.bind(...args)
  ).run();
  return Boolean(result.meta.changes);
}

export async function expireStaleWhatsAppHealthAlerts(db: D1Database, now: number, cutoff: number) {
  await db
    .prepare(
      'UPDATE whatsapp_health_alerts SET finished_at=?1 WHERE finished_at IS NULL AND created_at<=?2',
    )
    .bind(now, cutoff)
    .run();
}

export async function listDueWhatsAppHealthAlerts(
  db: D1Database,
  now: number,
  tenantId?: string,
): Promise<WhatsAppHealthAlert[]> {
  const alerts = await db
    .prepare(`SELECT id,tenant_id,recipient,workspace_name,workspace_slug,owner_slug,incident_at,attempts,kind
    FROM whatsapp_health_alerts WHERE finished_at IS NULL AND next_attempt_at<=?1 AND lease_until<=?1
      AND (?2 IS NULL OR (tenant_id=?2 AND kind='whatsapp')) ORDER BY next_attempt_at,id LIMIT ?3`)
    .bind(now, tenantId ?? null, tenantId ? 1 : 5)
    .all<WhatsAppHealthAlert>();
  return alerts.results;
}

export async function claimWhatsAppHealthAlert(
  db: D1Database,
  alertId: string,
  leaseUntil: number,
  now: number,
): Promise<boolean> {
  const claimed = await db
    .prepare(`UPDATE whatsapp_health_alerts SET lease_until=?2,attempts=attempts+1
      WHERE id=?1 AND finished_at IS NULL AND lease_until<=?3 AND next_attempt_at<=?3`)
    .bind(alertId, leaseUntil, now)
    .run();
  return Boolean(claimed.meta.changes);
}

export async function completeWhatsAppHealthAlert(
  db: D1Database,
  alert: Pick<WhatsAppHealthAlert, 'id' | 'tenant_id' | 'incident_at' | 'kind'>,
  finishedAt: number,
  leaseUntil: number,
  sentAtIso: string,
) {
  const claude = alert.kind === 'attendance_claude';
  await db.batch([
    db
      .prepare(
        'UPDATE whatsapp_health_alerts SET finished_at=?2,lease_until=0 WHERE id=?1 AND lease_until=?3',
      )
      .bind(alert.id, finishedAt, leaseUntil),
    ...(!claude
      ? [
          db
            .prepare(
              `UPDATE tenants SET wa_alert_sent_at=?3 WHERE id=?1 AND wa_health_updated_at=?2 AND wa_health_status='disconnected'`,
            )
            .bind(alert.tenant_id, alert.incident_at, sentAtIso),
        ]
      : []),
  ]);
}

export async function rescheduleWhatsAppHealthAlert(
  db: D1Database,
  alertId: string,
  nextAttemptAt: number,
  leaseUntil: number,
) {
  await db
    .prepare(
      'UPDATE whatsapp_health_alerts SET next_attempt_at=?2,lease_until=0 WHERE id=?1 AND lease_until=?3',
    )
    .bind(alertId, nextAttemptAt, leaseUntil)
    .run();
}
