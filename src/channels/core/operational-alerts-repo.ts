import type { SupportedChannel } from '../../shared/types';

export type OperationalAlert = {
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
} & (
  | { kind: 'channel_health'; channel: SupportedChannel }
  | { kind: 'attendance_claude'; channel: null }
);

export async function expireStaleOperationalAlerts(db: D1Database, now: number, cutoff: number) {
  await db
    .prepare(
      'UPDATE operational_alerts SET finished_at=?1 WHERE finished_at IS NULL AND created_at<=?2',
    )
    .bind(now, cutoff)
    .run();
}

export async function listDueOperationalAlerts(
  db: D1Database,
  now: number,
  tenantId?: string,
): Promise<OperationalAlert[]> {
  const alerts = await db
    .prepare(`SELECT id,tenant_id,channel_account_id,recipient,workspace_name,workspace_slug,owner_slug,incident_at,attempts,kind,channel,
    (SELECT coalesce(nullif(a.username,''),nullif(a.display_name,''),a.external_account_id)
       FROM channel_accounts a WHERE a.tenant_id=operational_alerts.tenant_id AND a.id=operational_alerts.channel_account_id) AS account_label
    FROM operational_alerts WHERE finished_at IS NULL AND next_attempt_at<=?1 AND lease_until<=?1
      AND (?2 IS NULL OR (tenant_id=?2 AND kind='channel_health')) ORDER BY next_attempt_at,id LIMIT ?3`)
    .bind(now, tenantId ?? null, tenantId ? 1 : 5)
    .all<OperationalAlert>();
  return alerts.results;
}

export async function claimOperationalAlert(
  db: D1Database,
  alertId: string,
  leaseUntil: number,
  now: number,
): Promise<boolean> {
  const claimed = await db
    .prepare(`UPDATE operational_alerts SET lease_until=?2,attempts=attempts+1
      WHERE id=?1 AND finished_at IS NULL AND lease_until<=?3 AND next_attempt_at<=?3`)
    .bind(alertId, leaseUntil, now)
    .run();
  return Boolean(claimed.meta.changes);
}

export async function completeOperationalAlert(
  db: D1Database,
  alert: Pick<
    OperationalAlert,
    'id' | 'tenant_id' | 'incident_at' | 'kind' | 'channel_account_id' | 'channel'
  >,
  finishedAt: number,
  leaseUntil: number,
  sentAtIso: string,
) {
  const claude = alert.kind === 'attendance_claude';
  await db.batch([
    db
      .prepare(
        'UPDATE operational_alerts SET finished_at=?2,lease_until=0 WHERE id=?1 AND lease_until=?3',
      )
      .bind(alert.id, finishedAt, leaseUntil),
    ...(!claude
      ? [
          db
            .prepare(
              `UPDATE channel_accounts SET alert_sent_at=?3 WHERE tenant_id=?1 AND channel=?5
              AND id=?4 AND changes()=1 AND health_updated_at=?2 AND health_status='disconnected'`,
            )
            .bind(
              alert.tenant_id,
              alert.incident_at,
              sentAtIso,
              alert.channel_account_id,
              alert.channel,
            ),
        ]
      : []),
  ]);
}

export async function rescheduleOperationalAlert(
  db: D1Database,
  alertId: string,
  nextAttemptAt: number,
  leaseUntil: number,
) {
  await db
    .prepare(
      'UPDATE operational_alerts SET next_attempt_at=?2,lease_until=0 WHERE id=?1 AND lease_until=?3',
    )
    .bind(alertId, nextAttemptAt, leaseUntil)
    .run();
}
