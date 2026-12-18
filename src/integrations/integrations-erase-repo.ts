/** Apaga as ligações do negócio excluído com serviços de fora e o que elas guardaram. */
export function eraseIntegrationsBusiness(db: D1Database, tenantId: string): D1PreparedStatement[] {
  return [
    'DELETE FROM oauth_states WHERE tenant_id=?1',
    'DELETE FROM integration_jobs WHERE tenant_id=?1',
    'DELETE FROM integration_events WHERE tenant_id=?1',
    'DELETE FROM integration_connections WHERE tenant_id=?1',
  ].map((sql) => db.prepare(sql).bind(tenantId));
}
