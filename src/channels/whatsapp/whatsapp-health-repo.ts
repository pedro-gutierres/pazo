import type { WhatsAppAccount } from '../../shared/types';

export type WhatsAppHealthConnection = Pick<
  WhatsAppAccount,
  'tenant_id' | 'phone_number_id' | 'access_token_enc'
>;
export type WhatsAppHealthSignal =
  | 'connected'
  | 'inbound'
  | 'disconnected'
  | 'transient'
  | 'configuration';

export interface WhatsAppHealthAlert {
  channel_account_id: number | null;
  account_label: string | null;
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
  // Só a conexão atual (mesmo número e mesmo token) de um negócio ativo recebe o sinal.
  const current = `channel='whatsapp' AND status='connected'
    AND external_account_id=?2 AND access_token_enc IS ?3
    AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND t.active=1)`;
  const timestamp = 'AND (health_updated_at IS NULL OR health_updated_at<=?4)';
  const sql =
    signal === 'connected' || signal === 'inbound'
      ? `UPDATE channel_accounts SET health_status='connected',health_error=NULL,health_failures=0,
          alert_sent_at=NULL,health_updated_at=?4 WHERE tenant_id=?1 AND ${current} ${timestamp}
          AND ${
            signal === 'inbound'
              ? "health_status='unknown' AND access_token_enc IS NOT NULL"
              : "(health_status<>'connected' OR health_failures>0)"
          }`
      : signal === 'transient'
        ? `UPDATE channel_accounts SET health_failures=health_failures+1,
            health_status=CASE WHEN health_failures>=2 THEN 'error' ELSE health_status END,
            health_error=CASE WHEN health_failures>=2 THEN ?5 ELSE health_error END,
            health_updated_at=CASE WHEN health_failures>=2 THEN ?4 ELSE health_updated_at END
            WHERE tenant_id=?1 AND ${current} ${timestamp} AND health_status<>'disconnected' AND health_failures<3`
        : `UPDATE channel_accounts SET health_status='${signal === 'configuration' ? 'error' : 'disconnected'}',
            health_error=?5,health_updated_at=?4,health_failures=0,alert_sent_at=NULL
            WHERE tenant_id=?1 AND ${current} ${timestamp} AND ${
              signal === 'configuration'
                ? "health_status<>'disconnected' AND (health_status<>'error' OR health_error IS NOT ?5)"
                : "(health_status<>'disconnected' OR health_error IS NULL)"
            }`;
  const statement = db.prepare(sql);
  const args = [
    connection.tenant_id,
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
    .prepare(`SELECT id,tenant_id,channel_account_id,recipient,workspace_name,workspace_slug,owner_slug,incident_at,attempts,kind,
    (SELECT coalesce(nullif(a.username,''),nullif(a.display_name,''),a.external_account_id)
       FROM channel_accounts a WHERE a.tenant_id=whatsapp_health_alerts.tenant_id AND a.id=whatsapp_health_alerts.channel_account_id) AS account_label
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
  alert: Pick<
    WhatsAppHealthAlert,
    'id' | 'tenant_id' | 'incident_at' | 'kind' | 'channel_account_id'
  >,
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
              `UPDATE channel_accounts SET alert_sent_at=?3 WHERE tenant_id=?1 AND channel='whatsapp'
              AND id=?4 AND changes()=1 AND health_updated_at=?2 AND health_status='disconnected'`,
            )
            .bind(alert.tenant_id, alert.incident_at, sentAtIso, alert.channel_account_id),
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
