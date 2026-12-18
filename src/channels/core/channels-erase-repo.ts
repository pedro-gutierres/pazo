/** Apaga conversas, mensagens, avisos e os canais de um negócio excluído. */
export function eraseChannelsBusiness(db: D1Database, tenantId: string): D1PreparedStatement[] {
  return [
    'DELETE FROM operational_alerts WHERE tenant_id=?1',
    'DELETE FROM messages WHERE tenant_id=?1',
    'DELETE FROM conversations WHERE tenant_id=?1',
    'DELETE FROM channel_settings WHERE tenant_id=?1',
    'DELETE FROM channel_accounts WHERE tenant_id=?1',
  ].map((sql) => db.prepare(sql).bind(tenantId));
}
