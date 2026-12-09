// `integration_calendar_events`: qual evento do Google corresponde a cada agendamento, por
// ligação. Sobrevive ao agendamento apagado (o evento ainda precisa sair do Google).

export interface CalendarEventRow {
  connection_id: number;
  appointment_id: number;
  external_event_id: string;
  etag: string | null;
  updated_at: number;
}

export function findCalendarEvent(db: D1Database, connectionId: number, appointmentId: number) {
  return db
    .prepare(
      'SELECT * FROM integration_calendar_events WHERE connection_id=?1 AND appointment_id=?2',
    )
    .bind(connectionId, appointmentId)
    .first<CalendarEventRow>();
}

export async function saveCalendarEvent(
  db: D1Database,
  row: { connectionId: number; appointmentId: number; eventId: string; etag: string | null },
  now: number,
) {
  await db
    .prepare(`INSERT INTO integration_calendar_events(connection_id,appointment_id,external_event_id,
      etag,updated_at) VALUES(?1,?2,?3,?4,?5)
      ON CONFLICT(connection_id,appointment_id) DO UPDATE SET external_event_id=excluded.external_event_id,
        etag=excluded.etag,updated_at=excluded.updated_at`)
    .bind(row.connectionId, row.appointmentId, row.eventId, row.etag, now)
    .run();
}

export async function deleteCalendarEvent(
  db: D1Database,
  connectionId: number,
  appointmentId: number,
) {
  await db
    .prepare('DELETE FROM integration_calendar_events WHERE connection_id=?1 AND appointment_id=?2')
    .bind(connectionId, appointmentId)
    .run();
}

/** Ligações do negócio que já têm um evento deste agendamento. */
export async function calendarEventConnections(
  db: D1Database,
  tenantId: string,
  appointmentId: number,
): Promise<number[]> {
  const { results } = await db
    .prepare(`SELECT e.connection_id FROM integration_calendar_events e
      JOIN integration_connections c ON c.id=e.connection_id
      WHERE c.tenant_id=?1 AND e.appointment_id=?2`)
    .bind(tenantId, appointmentId)
    .all<{ connection_id: number }>();
  return results.map((row) => row.connection_id);
}
