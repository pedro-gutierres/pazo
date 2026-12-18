/** Apaga as cobranças feitas aos clientes de um negócio excluído de vez. */
export function erasePaymentsBusiness(db: D1Database, tenantId: string): D1PreparedStatement[] {
  return [db.prepare('DELETE FROM charges WHERE tenant_id=?1').bind(tenantId)];
}
