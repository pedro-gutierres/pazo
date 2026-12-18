/** Apaga o atendimento da IA de um negócio excluído: perfis, testes, perguntas e casos graves. */
export function eraseAttendanceBusiness(db: D1Database, tenantId: string): D1PreparedStatement[] {
  return [
    'DELETE FROM attendance_bindings WHERE tenant_id=?1',
    'DELETE FROM attendance_profiles WHERE tenant_id=?1',
    'DELETE FROM attendance_settings WHERE tenant_id=?1',
    'DELETE FROM attendance_milestones WHERE tenant_id=?1',
    'DELETE FROM attendance_product_requests WHERE tenant_id=?1',
    'DELETE FROM attendance_owner_questions WHERE tenant_id=?1',
    'DELETE FROM attendance_grave_cases WHERE tenant_id=?1',
    'DELETE FROM attendance_simulation_attempts WHERE tenant_id=?1',
    'DELETE FROM attendance_simulation_requests WHERE tenant_id=?1',
    'DELETE FROM attendance_qualification_evidence WHERE tenant_id=?1',
    'DELETE FROM attendance_claude_circuits WHERE tenant_id=?1',
  ].map((sql) => db.prepare(sql).bind(tenantId));
}
