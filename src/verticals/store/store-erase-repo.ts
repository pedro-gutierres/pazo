/** Apaga os detalhes de venda dos produtos e o jeito de atender de um negócio excluído. */
export function eraseStoreBusiness(db: D1Database, tenantId: string): D1PreparedStatement[] {
  return [
    'DELETE FROM store_product_details WHERE tenant_id=?1',
    'DELETE FROM store_attendance WHERE tenant_id=?1',
  ].map((sql) => db.prepare(sql).bind(tenantId));
}
