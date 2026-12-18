/**
 * Apaga a agenda de um negócio excluído. Os horários saem antes das mudanças para a agenda de
 * fora, porque apagar um horário ainda registra uma mudança.
 */
export function eraseAgendaBusiness(db: D1Database, tenantId: string): D1PreparedStatement[] {
  return [
    'DELETE FROM agenda_returns WHERE tenant_id=?1',
    'DELETE FROM appointments WHERE tenant_id=?1',
    'DELETE FROM agenda_calendar_changes WHERE tenant_id=?1',
    'DELETE FROM appointment_blocks WHERE tenant_id=?1',
    'DELETE FROM agenda_external_busy WHERE tenant_id=?1',
    'DELETE FROM agenda_schedules WHERE tenant_id=?1',
    'DELETE FROM agenda_service_details WHERE tenant_id=?1',
    'DELETE FROM agenda_attendance WHERE tenant_id=?1',
    'DELETE FROM agenda_config WHERE tenant_id=?1',
  ].map((sql) => db.prepare(sql).bind(tenantId));
}
