import type { AppointmentRecord } from './appointments-repo';

export async function listProfessionalBlocks(
  db: D1Database,
  tenantId: string,
  professionalId: number,
): Promise<Array<{ starts_at: string; ends_at: string }>> {
  const { results } = await db
    .prepare(
      `SELECT starts_at,ends_at FROM appointment_blocks WHERE tenant_id=?1 AND professional_id=?2`,
    )
    .bind(tenantId, professionalId)
    .all<{ starts_at: string; ends_at: string }>();
  return results || [];
}

export async function listProfessionalAppointmentsOnDate(
  db: D1Database,
  tenantId: string,
  date: string,
  professionalId: number,
): Promise<AppointmentRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM appointments
       WHERE tenant_id = ?1
         AND status != 'canceled'
         AND scheduled_at LIKE ?2 AND professional_id = ?3`,
    )
    .bind(tenantId, `${date}%`, professionalId)
    .all<AppointmentRecord>();
  return results || [];
}

export async function listProfessionalsBusySlots(
  db: D1Database,
  tenantId: string,
  professionalIds: number[],
  from: string,
  to: string,
): Promise<Array<{ professional_id: number; starts_at: string; ends_at: string }>> {
  const { results } = await db
    .prepare(`WITH selected AS (SELECT value FROM json_each(?4))
    SELECT professional_id,scheduled_at AS starts_at,COALESCE(ends_at,datetime(scheduled_at,'+30 minutes')) AS ends_at FROM appointments
    WHERE tenant_id=?1 AND professional_id IN selected AND status!='canceled' AND scheduled_at<?3
      AND COALESCE(ends_at,datetime(scheduled_at,'+30 minutes'))>?2
    UNION ALL
    SELECT professional_id,starts_at,ends_at FROM appointment_blocks
    WHERE tenant_id=?1 AND professional_id IN selected AND starts_at<?3 AND ends_at>?2
    ORDER BY starts_at`)
    .bind(tenantId, from, to, JSON.stringify(professionalIds))
    .all<{ professional_id: number; starts_at: string; ends_at: string }>();
  return results;
}
