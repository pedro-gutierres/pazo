/** Apaga as ofertas (serviços, produtos e cardápio) de um negócio excluído. */
export function eraseCatalogBusiness(db: D1Database, tenantId: string): D1PreparedStatement[] {
  return [db.prepare('DELETE FROM catalog_items WHERE tenant_id=?1').bind(tenantId)];
}
