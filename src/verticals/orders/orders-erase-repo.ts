/** Apaga pedidos, cardápio de opções, entrega e o jeito de atender de um negócio excluído. */
export function eraseOrdersBusiness(db: D1Database, tenantId: string): D1PreparedStatement[] {
  return [
    'DELETE FROM order_items WHERE tenant_id=?1',
    'DELETE FROM orders WHERE tenant_id=?1',
    'DELETE FROM order_drafts WHERE tenant_id=?1',
    'DELETE FROM order_options WHERE tenant_id=?1',
    'DELETE FROM order_option_groups WHERE tenant_id=?1',
    'DELETE FROM order_delivery_zones WHERE tenant_id=?1',
    'DELETE FROM orders_attendance WHERE tenant_id=?1',
  ].map((sql) => db.prepare(sql).bind(tenantId));
}
