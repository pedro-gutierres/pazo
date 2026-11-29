import type { Env } from '../shared/types';
import { sendSubscriptionConfirmedEmail } from '../account/email';

export async function notifySubscriptionConfirmation(
  env: Env,
  tenantId: string,
  planName: string,
  cycle: string,
  endsAt: string | null,
) {
  const tenant = await env.DB.prepare(
    'SELECT contact_email, responsible_name FROM tenants WHERE id=?1',
  )
    .bind(tenantId)
    .first<{ contact_email: string; responsible_name: string }>();
  if (!tenant?.contact_email) return;
  await sendSubscriptionConfirmedEmail(env, {
    to: tenant.contact_email,
    name: tenant.responsible_name || 'Cliente',
    planName,
    cycle: cycle === 'yearly' ? 'Anual' : 'Mensal',
    endsAt: endsAt ? new Date(endsAt).toLocaleDateString('pt-BR') : undefined,
  });
}
