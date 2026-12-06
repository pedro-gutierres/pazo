import type { Env } from '../shared/types';
import { sendSubscriptionConfirmedEmail } from '../shared/email';
import { findTenantNotificationContact } from './plans-repo';

export async function notifySubscriptionConfirmation(
  env: Env,
  tenantId: string,
  planName: string,
  cycle: string,
  endsAt: string | null,
) {
  const tenant = await findTenantNotificationContact(env.DB, tenantId);
  if (!tenant?.contact_email) return;
  await sendSubscriptionConfirmedEmail(env, {
    to: tenant.contact_email,
    name: tenant.responsible_name || 'Cliente',
    planName,
    cycle: cycle === 'yearly' ? 'Anual' : 'Mensal',
    endsAt: endsAt ? new Date(endsAt).toLocaleDateString('pt-BR') : undefined,
  });
}
