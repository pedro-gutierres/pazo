import { attendanceSettingsJsonSql } from '../attendance';
import { channelSettingsJsonSql } from '../channels';
import type {
  AttendanceSelection,
  AttendanceSelectionSource,
} from './attendance-selection-contract';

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

export type AttendanceImportGuard = {
  settings: string | null;
  channels: string;
  source?: AttendanceSelectionSource;
};

export function attendanceImportGuardSql(start: number) {
  return `AND ${attendanceSettingsJsonSql('t.id')} IS ?${start}
    AND ${channelSettingsJsonSql('t.id')} IS ?${start + 1}
    AND (?${start + 2} IS NULL OR EXISTS (SELECT 1 FROM rules r
      WHERE r.tenant_id=t.id AND r.id=?${start + 2} AND r.updated_at=?${start + 3}))`;
}

export function attendanceImportGuardValues(guard?: AttendanceImportGuard) {
  return guard
    ? [
        guard.settings,
        guard.channels,
        guard.source?.rule_id ?? null,
        guard.source?.updated_at ?? null,
      ]
    : [];
}

export async function saveBusinessAttendance(db: D1Database, statements: D1PreparedStatement[]) {
  const [result] = await db.batch(statements);
  return result?.meta.changes === 1;
}
