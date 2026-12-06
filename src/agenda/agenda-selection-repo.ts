import {
  attendanceImportGuardSql,
  attendanceImportGuardValues,
  type AttendanceImportGuard,
} from '../app/attendance-selection-repo';
import { catalogItemsJsonSql } from '../catalog';
export function writeAgendaAttendanceSelection(
  db: D1Database,
  input: {
    tenantId: string;
    serviceIds: string[];
    delayTolerance: string | null;
    allowCatalogActions: boolean;
    version: string;
    previous: string | null;
    expectedCatalog: string;
    importGuard?: AttendanceImportGuard;
  },
) {
  return db
    .prepare(`INSERT INTO agenda_attendance
        (tenant_id,service_ids_json,delay_tolerance,allow_catalog_actions,selection_version)
      SELECT t.id,?2,?3,?4,?5 FROM tenants t WHERE t.id=?1 AND t.active=1 AND t.vertical='agenda'
        AND (SELECT selection_version FROM agenda_attendance WHERE tenant_id=t.id) IS ?6
        AND ${catalogItemsJsonSql('t.id')} IS ?7
        ${input.importGuard ? attendanceImportGuardSql(8) : ''}
      ON CONFLICT(tenant_id) DO UPDATE SET
        service_ids_json=excluded.service_ids_json,
        delay_tolerance=excluded.delay_tolerance,
        allow_catalog_actions=excluded.allow_catalog_actions,
        selection_version=excluded.selection_version`)
    .bind(
      input.tenantId,
      JSON.stringify(input.serviceIds),
      input.delayTolerance,
      Number(input.allowCatalogActions),
      input.version,
      input.previous,
      input.expectedCatalog,
      ...attendanceImportGuardValues(input.importGuard),
    );
}
