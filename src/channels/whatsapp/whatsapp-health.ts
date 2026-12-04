import { connectionTab } from '../../shared/dashboard-navigation';
import type { Env, Tenant } from '../../shared/types';
import { sendTransactionalEmail } from '../../account/email';
import { escapeHtml } from '../../shared/http';
import { isWhatsAppAccountError } from './whatsapp';
import { logError } from '../../shared/log';

type Connection = Pick<Tenant, 'id' | 'phone_number_id' | 'access_token_enc'>;
type Signal = 'connected' | 'inbound' | 'disconnected' | 'transient' | 'configuration';

export async function recordWhatsAppHealth(
  env: Env,
  connection: Connection,
  signal: Signal,
  reason?: string,
) {
  try {
    const current = 'WHERE id=?1 AND phone_number_id=?2 AND access_token_enc IS ?3 AND active=1';
    const now = new Date().toISOString();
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
    const statement = env.DB.prepare(sql);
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
    if (signal === 'disconnected' && result.meta.changes)
      await flushWhatsAppAlerts(env, connection.id);
  } catch (error) {
    logError('WHATSAPP_HEALTH_RECORD_FAILED', {
      tenant_id: connection.id,
      channel: 'whatsapp',
      error,
      details: { signal },
    });
  }
}

export async function recordWhatsAppFailure(env: Env, connection: Connection, error: unknown) {
  if (typeof error !== 'object' || !error) return;
  const { metaCode, metaStatus, name } = error as {
    metaCode?: number;
    metaStatus?: number;
    name?: string;
  };
  if (isWhatsAppAccountError(metaCode, metaStatus)) {
    await recordWhatsAppHealth(
      env,
      connection,
      'disconnected',
      metaCode ? 'meta_' + metaCode : 'meta_auth',
    );
  } else if (
    (metaStatus !== undefined && metaStatus >= 500) ||
    name === 'TimeoutError' ||
    name === 'AbortError' ||
    name === 'TypeError'
  ) {
    await recordWhatsAppHealth(env, connection, 'transient', 'meta_transport');
  }
}

export async function observeWhatsAppSend<T extends string | null>(
  env: Env,
  connection: Connection,
  send: () => Promise<T>,
) {
  let id: T;
  try {
    id = await send();
  } catch (error) {
    await recordWhatsAppFailure(env, connection, error);
    throw error;
  }
  if (id) await recordWhatsAppHealth(env, connection, 'connected');
  return id;
}

type Alert = {
  id: string;
  tenant_id: string;
  recipient: string;
  workspace_name: string;
  workspace_slug: string;
  owner_slug: string;
  incident_at: string;
  attempts: number;
  kind: 'whatsapp' | 'attendance_claude';
};

export async function flushWhatsAppAlerts(env: Env, tenantId?: string) {
  const now = Date.now();
  const cutoff = now - 23 * 60 * 60 * 1000;
  await env.DB.prepare(
    'UPDATE whatsapp_health_alerts SET finished_at=?1 WHERE finished_at IS NULL AND created_at<=?2',
  )
    .bind(now, cutoff)
    .run();
  const alerts =
    await env.DB.prepare(`SELECT id,tenant_id,recipient,workspace_name,workspace_slug,owner_slug,incident_at,attempts,kind
    FROM whatsapp_health_alerts WHERE finished_at IS NULL AND next_attempt_at<=?1 AND lease_until<=?1
      AND (?2 IS NULL OR (tenant_id=?2 AND kind='whatsapp')) ORDER BY next_attempt_at,id LIMIT ?3`)
      .bind(now, tenantId ?? null, tenantId ? 1 : 5)
      .all<Alert>();
  for (const alert of alerts.results) {
    const lease = Date.now() + 30_000;
    const claimed =
      await env.DB.prepare(`UPDATE whatsapp_health_alerts SET lease_until=?2,attempts=attempts+1
      WHERE id=?1 AND finished_at IS NULL AND lease_until<=?3 AND next_attempt_at<=?3`)
        .bind(alert.id, lease, now)
        .run();
    if (!claimed.meta.changes) continue;
    const path = alert.owner_slug
      ? '/' +
        encodeURIComponent(alert.owner_slug) +
        '/' +
        encodeURIComponent(alert.workspace_slug) +
        '#' +
        connectionTab('whatsapp')
      : '/home';
    const claude = alert.kind === 'attendance_claude';
    const subject = claude
      ? 'Atendimento automático pausado no Pazo'
      : 'WhatsApp desconectado no Pazo';
    const result = await sendTransactionalEmail(env, {
      to: alert.recipient,
      subject,
      idempotencyKey: (claude ? 'attendance-claude/' : 'whatsapp-health/') + alert.id,
      html: claude
        ? `<p>O atendimento automático de <strong>${escapeHtml(alert.workspace_name)}</strong> está enviando uma resposta temporária após falhas consecutivas. Uma nova tentativa será feita após 15 minutos, quando chegar uma mensagem.</p>`
        : `<p>O WhatsApp do negócio <strong>${escapeHtml(alert.workspace_name)}</strong> foi desconectado.</p>
        <p><a href="https://pazo.dev${path}">Abrir configurações do WhatsApp</a></p>`,
    });
    if (result.success) {
      const sentAt = new Date().toISOString();
      await env.DB.batch([
        env.DB.prepare(
          'UPDATE whatsapp_health_alerts SET finished_at=?2,lease_until=0 WHERE id=?1 AND lease_until=?3',
        ).bind(alert.id, Date.now(), lease),
        ...(!claude
          ? [
              env.DB.prepare(
                `UPDATE tenants SET wa_alert_sent_at=?3 WHERE id=?1 AND wa_health_updated_at=?2 AND wa_health_status='disconnected'`,
              ).bind(alert.tenant_id, alert.incident_at, sentAt),
            ]
          : []),
      ]);
    } else {
      const next = Date.now() + Math.min(60, 2 ** Math.min(alert.attempts, 6)) * 60_000;
      await env.DB.prepare(
        'UPDATE whatsapp_health_alerts SET next_attempt_at=?2,lease_until=0 WHERE id=?1 AND lease_until=?3',
      )
        .bind(alert.id, next, lease)
        .run();
    }
  }
}
