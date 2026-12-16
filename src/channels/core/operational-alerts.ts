import { channelNames, connectionTab, workspacePath } from '../../shared/dashboard-navigation';
import type { Env } from '../../shared/types';
import { sendTransactionalEmail } from '../../shared/email';
import { escapeHtml } from '../../shared/http';
import {
  claimOperationalAlert,
  completeOperationalAlert,
  expireStaleOperationalAlerts,
  listDueOperationalAlerts,
  rescheduleOperationalAlert,
} from './operational-alerts-repo';

export async function flushOperationalAlerts(env: Env, tenantId?: string) {
  const now = Date.now();
  const cutoff = now - 23 * 60 * 60 * 1000;
  await expireStaleOperationalAlerts(env.DB, now, cutoff);
  const alerts = await listDueOperationalAlerts(env.DB, now, tenantId);
  for (const alert of alerts) {
    const lease = Date.now() + 30_000;
    const claimed = await claimOperationalAlert(env.DB, alert.id, lease, now);
    if (!claimed) continue;
    const claude = alert.kind === 'attendance_claude';
    const name = claude ? '' : channelNames[alert.channel];
    const path = alert.owner_slug
      ? workspacePath(
          alert.owner_slug,
          alert.workspace_slug,
          alert.channel ? connectionTab(alert.channel) : 'conexoes',
        )
      : '/home';
    const subject = claude
      ? 'Atendimento automático pausado no Pazo'
      : `${name} desconectado no Pazo`;
    const result = await sendTransactionalEmail(env, {
      to: alert.recipient,
      subject,
      idempotencyKey: (claude ? 'attendance-claude/' : alert.channel + '-health/') + alert.id,
      html: claude
        ? `<p>O atendimento automático de <strong>${escapeHtml(alert.workspace_name)}</strong> está enviando uma resposta temporária após falhas consecutivas. Uma nova tentativa será feita após 15 minutos, quando chegar uma mensagem.</p>`
        : `<p>O ${name}${alert.account_label ? ' ' + escapeHtml(alert.account_label) : ''} do negócio <strong>${escapeHtml(alert.workspace_name)}</strong> foi desconectado.</p>
        <p><a href="https://pazo.dev${path}">Abrir configurações do ${name}</a></p>`,
    });
    if (result.success) {
      await completeOperationalAlert(env.DB, alert, Date.now(), lease, new Date().toISOString());
    } else {
      const next = Date.now() + Math.min(60, 2 ** Math.min(alert.attempts, 6)) * 60_000;
      await rescheduleOperationalAlert(env.DB, alert.id, next, lease);
    }
  }
}
