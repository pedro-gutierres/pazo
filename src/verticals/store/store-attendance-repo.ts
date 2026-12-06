export interface StoreAttendanceRecord {
  tenant_id: string;
  featured_products_json: string;
  allow_catalog_actions: number;
  updated_at: string;
}

export async function getStoreAttendance(
  db: D1Database,
  tenantId: string,
): Promise<StoreAttendanceRecord | null> {
  return db
    .prepare('SELECT * FROM store_attendance WHERE tenant_id = ?1')
    .bind(tenantId)
    .first<StoreAttendanceRecord>();
}

export async function upsertStoreAttendance(
  db: D1Database,
  tenantId: string,
  input: {
    featuredProductsJson?: string;
    allowCatalogActions?: boolean;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO store_attendance(tenant_id, featured_products_json, allow_catalog_actions, updated_at)
       VALUES (?1, ?2, ?3, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
       ON CONFLICT(tenant_id) DO UPDATE SET
         featured_products_json=excluded.featured_products_json,
         allow_catalog_actions=excluded.allow_catalog_actions,
         updated_at=excluded.updated_at`,
    )
    .bind(tenantId, input.featuredProductsJson ?? '[]', input.allowCatalogActions === false ? 0 : 1)
    .run();
}
