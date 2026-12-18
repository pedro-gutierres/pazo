/** Apaga os contatos e os endereços salvos dos clientes de um negócio excluído. */
export function eraseContactsBusiness(db: D1Database, tenantId: string): D1PreparedStatement[] {
  return [
    'DELETE FROM contact_addresses WHERE tenant_id=?1',
    'DELETE FROM contacts WHERE tenant_id=?1',
  ].map((sql) => db.prepare(sql).bind(tenantId));
}
