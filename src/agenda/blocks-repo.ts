import type { AgendaBlock } from './agenda-contract';

export async function listAppointmentBlocks(db: D1Database, tenantId: string) {
  const { results } = await db
    .prepare(
      'SELECT b.*,p.name AS professional_name FROM appointment_blocks b JOIN business_people p ON p.id=b.professional_id AND p.tenant_id=b.tenant_id WHERE b.tenant_id=?1 ORDER BY b.starts_at',
    )
    .bind(tenantId)
    .all<AgendaBlock>();
  return results;
}

export async function deleteAppointmentBlock(
  db: D1Database,
  tenantId: string,
  blockId: number,
): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM appointment_blocks WHERE tenant_id=?1 AND id=?2')
    .bind(tenantId, blockId)
    .run();
  return Boolean(result.meta.changes);
}

export async function createAppointmentBlock(
  db: D1Database,
  tenantId: string,
  professionalId: number,
  startsAt: string,
  endsAt: string,
): Promise<number> {
  const result = await db
    .prepare(
      'INSERT INTO appointment_blocks (tenant_id,professional_id,starts_at,ends_at) VALUES (?1,?2,?3,?4)',
    )
    .bind(tenantId, professionalId, startsAt, endsAt)
    .run();
  return result.meta.last_row_id;
}
