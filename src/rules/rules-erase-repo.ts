/** Apaga as regras de qualificação de um negócio excluído. */
export function eraseRulesBusiness(db: D1Database, tenantId: string): D1PreparedStatement[] {
  return [
    'DELETE FROM consultive_attendance_rules WHERE tenant_id=?1',
    'DELETE FROM rules WHERE tenant_id=?1',
  ].map((sql) => db.prepare(sql).bind(tenantId));
}
