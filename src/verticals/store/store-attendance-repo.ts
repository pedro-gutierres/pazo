import { catalogItemsJsonSql } from '../../catalog';
import type { CatalogProductSelection } from '../../rules';

export const storeCatalogReferenceSql = `SELECT 'Atendimento da Loja' AS name FROM store_attendance s
  JOIN tenants t ON t.id=s.tenant_id AND t.vertical='store'
  WHERE s.tenant_id=?1 AND EXISTS (
    SELECT 1 FROM json_each(s.featured_products_json) WHERE json_extract(value,'$.id')=?2)`;

export function storeSelectionJsonSql(tenant: string, attendanceIdExpr = "'default'") {
  return `(SELECT json_object(
      'vertical','store','updated_at',s.updated_at,'products',json(s.featured_products_json),
      'allow_catalog_actions',json(CASE s.allow_catalog_actions WHEN 1 THEN 'true' ELSE 'false' END))
      FROM store_attendance s WHERE s.tenant_id=${tenant} AND s.attendance_id=${attendanceIdExpr})`;
}

export function storeConfiguredSql(tenant: string, attendanceIdExpr = "'default'") {
  return `EXISTS (SELECT 1 FROM store_attendance sa WHERE sa.tenant_id=${tenant} AND sa.attendance_id=${attendanceIdExpr} AND json_array_length(sa.featured_products_json)>0)`;
}

export async function readStoreSelectionForProfile(
  db: D1Database,
  tenantId: string,
  attendanceId = 'default',
) {
  const row = await db
    .prepare(
      `SELECT featured_products_json, allow_catalog_actions, updated_at
       FROM store_attendance
       WHERE tenant_id=?1 AND attendance_id=?2`,
    )
    .bind(tenantId, attendanceId)
    .first<{
      featured_products_json: string;
      allow_catalog_actions: number;
      updated_at: string;
    }>();
  if (!row) return null;
  return {
    vertical: 'store' as const,
    products: JSON.parse(row.featured_products_json) as CatalogProductSelection[],
    allow_catalog_actions: row.allow_catalog_actions === 1,
    updated_at: row.updated_at,
  };
}

export function copyStoreSelectionStatement(
  db: D1Database,
  tenantId: string,
  sourceAttendanceId: string,
  targetAttendanceId: string,
) {
  return db
    .prepare(
      `INSERT INTO store_attendance
         (tenant_id,attendance_id,featured_products_json,allow_catalog_actions,updated_at)
       SELECT tenant_id,?3,featured_products_json,allow_catalog_actions,strftime('%Y-%m-%dT%H:%M:%fZ','now')
       FROM store_attendance
       WHERE tenant_id=?1 AND attendance_id=?2`,
    )
    .bind(tenantId, sourceAttendanceId, targetAttendanceId);
}

export function writeStoreAttendanceSelection(
  db: D1Database,
  input: {
    tenantId: string;
    attendanceId?: string;
    products: CatalogProductSelection[];
    allowCatalogActions: boolean;
    version: string;
    previous: string | null;
    expectedCatalog: string;
  },
) {
  const attendanceId = input.attendanceId ?? 'default';
  return db
    .prepare(`INSERT INTO store_attendance(tenant_id,attendance_id,featured_products_json,allow_catalog_actions,updated_at)
      SELECT t.id,?7,?2,?3,?4 FROM tenants t
        JOIN attendance_profiles p ON p.tenant_id=t.id AND p.id=?7 AND p.archived_at IS NULL
        WHERE t.id=?1 AND t.active=1 AND t.vertical='store'
        AND (SELECT updated_at FROM store_attendance WHERE tenant_id=t.id AND attendance_id=?7) IS ?5
        AND ${catalogItemsJsonSql('t.id')} IS ?6
      ON CONFLICT(tenant_id,attendance_id) DO UPDATE SET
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
      attendanceId,
    );
}
