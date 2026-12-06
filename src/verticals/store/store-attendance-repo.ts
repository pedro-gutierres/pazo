import {
  attendanceImportGuardSql,
  attendanceImportGuardValues,
  type AttendanceImportGuard,
} from '../../app/attendance-selection-repo';
import { catalogItemsJsonSql } from '../../catalog';
import type { CatalogProductSelection } from '../../rules';

export function writeStoreAttendanceSelection(
  db: D1Database,
  input: {
    tenantId: string;
    products: CatalogProductSelection[];
    allowCatalogActions: boolean;
    version: string;
    previous: string | null;
    expectedCatalog: string;
    importGuard?: AttendanceImportGuard;
  },
) {
  return db
    .prepare(`INSERT INTO store_attendance(tenant_id,featured_products_json,allow_catalog_actions,updated_at)
      SELECT t.id,?2,?3,?4 FROM tenants t WHERE t.id=?1 AND t.active=1 AND t.vertical='store'
        AND (SELECT updated_at FROM store_attendance WHERE tenant_id=t.id) IS ?5
        AND ${catalogItemsJsonSql('t.id')} IS ?6
        ${input.importGuard ? attendanceImportGuardSql(7) : ''}
      ON CONFLICT(tenant_id) DO UPDATE SET
        featured_products_json=excluded.featured_products_json,
        allow_catalog_actions=excluded.allow_catalog_actions,
        updated_at=excluded.updated_at`)
    .bind(
      input.tenantId,
      JSON.stringify(input.products),
      Number(input.allowCatalogActions),
      input.version,
      input.previous,
      input.expectedCatalog,
      ...attendanceImportGuardValues(input.importGuard),
    );
}
