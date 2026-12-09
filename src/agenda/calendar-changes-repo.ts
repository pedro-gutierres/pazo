// `agenda_calendar_changes`: agendamentos que mudaram num negócio ligado ao Google. Os
// gatilhos `appointment_calendar_change_on_*` anotam; o cron de minuto lê, leva ao Google e
// apaga a anotação.

export interface CalendarChangeRow {
  id: number;
  tenant_id: string;
  appointment_id: number;
}

/** Lote do minuto, na ordem em que mudaram; o resto fica para o minuto seguinte. */
export async function takeCalendarChanges(db: D1Database): Promise<CalendarChangeRow[]> {
  const { results } = await db
    .prepare('SELECT id,tenant_id,appointment_id FROM agenda_calendar_changes ORDER BY id LIMIT 50')
    .all<CalendarChangeRow>();
  return results;
}

export async function deleteCalendarChanges(db: D1Database, ids: number[]) {
  if (!ids.length) return;
  await db
    .prepare('DELETE FROM agenda_calendar_changes WHERE id IN (SELECT value FROM json_each(?1))')
    .bind(JSON.stringify(ids))
    .run();
}

/**
 * Anota os agendamentos não cancelados entre `fromLocal` e `toLocal` (de uma pessoa, ou de
 * todas com `personId` nulo), para irem ao Google de quem acabou de conectar.
 */
export async function queueUpcomingCalendarChanges(
  db: D1Database,
  tenantId: string,
  personId: number | null,
  fromLocal: string,
  toLocal: string,
) {
  await db
    .prepare(`INSERT INTO agenda_calendar_changes(tenant_id,appointment_id)
      SELECT tenant_id,id FROM appointments WHERE tenant_id=?1 AND status!='canceled'
        AND scheduled_at>=?2 AND scheduled_at<?3 AND (?4 IS NULL OR professional_id=?4)`)
    .bind(tenantId, fromLocal, toLocal, personId)
    .run();
}
