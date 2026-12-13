import { deliveryJoins, deliveryFields, type AgendaDestination } from './agenda-delivery-repo';
import type { AppointmentRecord } from './appointments-repo';

export interface AppointmentWithTenant extends AppointmentRecord, AgendaDestination {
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
  const query = `SELECT a.*, ${deliveryFields}
       FROM appointments a
       ${deliveryJoins}
       LEFT JOIN agenda_config ac ON ac.tenant_id = t.id
       WHERE t.active=1 AND COALESCE(ac.confirm_eve,1)=1 AND (?2 IS NULL OR a.tenant_id=?2)
         AND a.scheduled_at LIKE ?1 AND a.status='scheduled'
         AND a.confirmation_claim IS NOT a.scheduled_at`;
  const stmt = db.prepare(query).bind(`${datePrefix}%`, targetTenantId ?? null);
  const { results } = await stmt.all<AppointmentWithTenant>();
  return results || [];
}
