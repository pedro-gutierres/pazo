import { connectionTab } from '../../shared/dashboard-navigation';
import type { Env } from '../../shared/types';
import { sendTransactionalEmail } from '../../shared/email';
import { escapeHtml } from '../../shared/http';
import { isWhatsAppAccountError } from './whatsapp';
import {
  claimWhatsAppHealthAlert,
  completeWhatsAppHealthAlert,
  expireStaleWhatsAppHealthAlerts,
  listDueWhatsAppHealthAlerts,
  rescheduleWhatsAppHealthAlert,
  updateTenantWhatsAppHealth,
  type WhatsAppHealthConnection,
  type WhatsAppHealthSignal,
} from './whatsapp-health-repo';
import { logError } from '../../shared/log';

export async function recordWhatsAppHealth(
  env: Env,
  connection: WhatsAppHealthConnection,
  signal: WhatsAppHealthSignal,
  reason?: string,
) {
  try {
    const changed = await updateTenantWhatsAppHealth(
      env.DB,
      connection,
      signal,
      new Date().toISOString(),
      reason,
    );
    if (signal === 'disconnected' && changed) await flushWhatsAppAlerts(env, connection.tenant_id);
  } catch (error) {
    logError('WHATSAPP_HEALTH_RECORD_FAILED', {
      tenant_id: connection.tenant_id,
      channel: 'whatsapp',
      error,
      details: { signal },
    });
  }
}

export async function recordWhatsAppFailure(
  env: Env,
  connection: WhatsAppHealthConnection,
  error: unknown,
) {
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
  connection: WhatsAppHealthConnection,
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

export async function flushWhatsAppAlerts(env: Env, tenantId?: string) {
  const now = Date.now();
  const cutoff = now - 23 * 60 * 60 * 1000;
  await expireStaleWhatsAppHealthAlerts(env.DB, now, cutoff);
  const alerts = await listDueWhatsAppHealthAlerts(env.DB, now, tenantId);
  for (const alert of alerts) {
    const lease = Date.now() + 30_000;
    const claimed = await claimWhatsAppHealthAlert(env.DB, alert.id, lease, now);
    if (!claimed) continue;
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
        : `<p>O WhatsApp${alert.account_label ? ' ' + escapeHtml(alert.account_label) : ''} do negócio <strong>${escapeHtml(alert.workspace_name)}</strong> foi desconectado.</p>
        <p><a href="https://pazo.dev${path}">Abrir configurações do WhatsApp</a></p>`,
    });
    if (result.success) {
      await completeWhatsAppHealthAlert(env.DB, alert, Date.now(), lease, new Date().toISOString());
    } else {
      const next = Date.now() + Math.min(60, 2 ** Math.min(alert.attempts, 6)) * 60_000;
      await rescheduleWhatsAppHealthAlert(env.DB, alert.id, next, lease);
    }
  }
}
