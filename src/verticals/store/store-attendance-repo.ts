import { catalogItemsJsonSql } from '../../catalog';
import type { CatalogProductSelection } from '../../rules';

export const storeCatalogReferenceSql = `SELECT 'Atendimento da Loja' AS name FROM store_attendance s
  JOIN tenants t ON t.id=s.tenant_id AND t.vertical='store'
  WHERE s.tenant_id=?1 AND EXISTS (
    SELECT 1 FROM json_each(s.featured_products_json) WHERE json_extract(value,'$.id')=?2)`;

export function writeStoreAttendanceSelection(
  db: D1Database,
  input: {
    tenantId: string;
    products: CatalogProductSelection[];
    allowCatalogActions: boolean;
    version: string;
    previous: string | null;
    expectedCatalog: string;
  },
) {
  return db
    .prepare(`INSERT INTO store_attendance(tenant_id,featured_products_json,allow_catalog_actions,updated_at)
      SELECT t.id,?2,?3,?4 FROM tenants t WHERE t.id=?1 AND t.active=1 AND t.vertical='store'
        AND (SELECT updated_at FROM store_attendance WHERE tenant_id=t.id) IS ?5
        AND ${catalogItemsJsonSql('t.id')} IS ?6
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
    );
}
