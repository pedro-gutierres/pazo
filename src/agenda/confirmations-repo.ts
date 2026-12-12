import type { AppointmentRecord } from './appointments-repo';

export interface AppointmentWithTenant extends AppointmentRecord {
  phone_number_id: string | null;
  waba_id: string | null;
  access_token_enc: string | null;
  origin_account_id: string | null;
  origin_contact_id: string | null;
  origin_recipient: string | null;
}

export async function listAppointmentsForDayBeforeConfirmation(
  db: D1Database,
  datePrefix: string,
  targetTenantId?: string,
): Promise<AppointmentWithTenant[]> {
  // Busca agendamentos de amanhã ainda não confirmados de TODOS os negócios ativos (ou de um negócio específico)
  const query = targetTenantId
    ? `SELECT a.*, w.phone_number_id, w.waba_id, w.access_token_enc, ca.external_account_id AS origin_account_id,
        c.external_contact_id AS origin_contact_id, COALESCE(ct_appt.whatsapp_bsuid,ct_appt.phone,ct.whatsapp_bsuid,ct.phone) AS origin_recipient
       FROM appointments a
       INNER JOIN tenants t ON t.id = a.tenant_id
       LEFT JOIN agenda_config ac ON ac.tenant_id = t.id
       LEFT JOIN whatsapp_accounts w ON w.tenant_id = t.id
       LEFT JOIN conversations c ON c.id=a.origin_conversation_id AND c.tenant_id=a.tenant_id
       LEFT JOIN contacts ct_appt ON ct_appt.id=a.contact_id AND ct_appt.tenant_id=a.tenant_id
       LEFT JOIN contacts ct ON ct.id=c.contact_id AND ct.tenant_id=a.tenant_id
       LEFT JOIN channel_accounts ca ON ca.id=c.channel_account_id
       WHERE t.active = 1
         AND COALESCE(ac.confirm_eve, 1) = 1
         AND a.tenant_id = ?2
         AND a.scheduled_at LIKE ?1
         AND a.status = 'scheduled'`
    : `SELECT a.*, w.phone_number_id, w.waba_id, w.access_token_enc, ca.external_account_id AS origin_account_id,
        c.external_contact_id AS origin_contact_id, COALESCE(ct_appt.whatsapp_bsuid,ct_appt.phone,ct.whatsapp_bsuid,ct.phone) AS origin_recipient
       FROM appointments a
       INNER JOIN tenants t ON t.id = a.tenant_id
       LEFT JOIN agenda_config ac ON ac.tenant_id = t.id
       LEFT JOIN whatsapp_accounts w ON w.tenant_id = t.id
       LEFT JOIN conversations c ON c.id=a.origin_conversation_id AND c.tenant_id=a.tenant_id
       LEFT JOIN contacts ct_appt ON ct_appt.id=a.contact_id AND ct_appt.tenant_id=a.tenant_id
       LEFT JOIN contacts ct ON ct.id=c.contact_id AND ct.tenant_id=a.tenant_id
       LEFT JOIN channel_accounts ca ON ca.id=c.channel_account_id
       WHERE t.active = 1
         AND COALESCE(ac.confirm_eve, 1) = 1
         AND a.scheduled_at LIKE ?1
         AND a.status = 'scheduled'`;

  const stmt = targetTenantId
    ? db.prepare(query).bind(`${datePrefix}%`, targetTenantId)
    : db.prepare(query).bind(`${datePrefix}%`);

  const { results } = await stmt.all<AppointmentWithTenant>();
  return results || [];
}
