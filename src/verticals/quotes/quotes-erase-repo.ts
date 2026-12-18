/** Apaga orçamentos, fotos enviadas e o jeito de atender de um negócio excluído. */
export function eraseQuotesBusiness(db: D1Database, tenantId: string): D1PreparedStatement[] {
  return [
    'DELETE FROM quote_media WHERE tenant_id=?1',
    'DELETE FROM quote_options WHERE tenant_id=?1',
    'DELETE FROM quotes WHERE tenant_id=?1',
    'DELETE FROM quote_service_details WHERE tenant_id=?1',
    'DELETE FROM quotes_attendance WHERE tenant_id=?1',
  ].map((sql) => db.prepare(sql).bind(tenantId));
}
