import type { AttendanceSelection } from './attendance-selection-contract';

export function attendanceSelectionJsonSql(tenant: string, vertical: string) {
  return `CASE ${vertical}
    WHEN 'agenda' THEN (SELECT json_object(
      'vertical','agenda','updated_at',a.selection_version,
      'service_ids',json(a.service_ids_json),'delay_tolerance',coalesce(a.delay_tolerance,''),
      'allow_catalog_actions',json(CASE a.allow_catalog_actions WHEN 1 THEN 'true' ELSE 'false' END))
      FROM agenda_attendance a WHERE a.tenant_id=${tenant} AND a.selection_version IS NOT NULL)
    WHEN 'store' THEN (SELECT json_object(
      'vertical','store','updated_at',s.updated_at,'products',json(s.featured_products_json),
      'allow_catalog_actions',json(CASE s.allow_catalog_actions WHEN 1 THEN 'true' ELSE 'false' END))
      FROM store_attendance s WHERE s.tenant_id=${tenant})
    END`;
}

export function readAttendanceSelection(snapshot?: string | null): AttendanceSelection | null {
  return snapshot ? (JSON.parse(snapshot) as AttendanceSelection) : null;
}

export async function saveBusinessAttendance(
  db: D1Database,
  write: D1PreparedStatement,
  pause: D1PreparedStatement,
) {
  const [result] = await db.batch([write, pause]);
  return result?.meta.changes === 1;
}
