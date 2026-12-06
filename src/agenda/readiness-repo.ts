const time = (column: string) =>
  '(' + column + " GLOB '[0-2][0-9]:[0-5][0-9]' AND " + column + " <= '23:59')";

const activeProfessionals =
  'FROM business_people bp JOIN agenda_schedules p ON p.person_id=bp.id AND p.tenant_id=bp.tenant_id WHERE bp.tenant_id=tenants.id AND bp.active=1';
export const validAgendaAvailability = `EXISTS (SELECT 1 ${activeProfessionals}) AND NOT EXISTS (
  SELECT 1 ${activeProfessionals} AND NOT COALESCE((
    CASE WHEN json_valid(p.working_days) THEN json_type(p.working_days)='array'
      AND json_array_length(p.working_days)>0 AND NOT EXISTS (
        SELECT 1 FROM json_each(p.working_days) d WHERE d.type<>'integer' OR d.value NOT BETWEEN 0 AND 6
      ) ELSE 0 END
    AND ${time('p.start_hour')} AND ${time('p.end_hour')} AND p.start_hour<p.end_hour
    AND ((p.break_start IS NULL AND p.break_end IS NULL) OR (
      ${time('p.break_start')} AND ${time('p.break_end')}
      AND p.break_start>=p.start_hour AND p.break_start<p.break_end AND p.break_end<=p.end_hour
    ))
  ),0)
)`;

/** Peça de gravação do dono (`agenda`): cria a linha inicial de `agenda_attendance` no cadastro do negócio. */
export function initAgendaAttendanceStatement(
  db: D1Database,
  tenantId: string,
  scheduleMode = 'pazo',
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT OR IGNORE INTO agenda_attendance(tenant_id, schedule_mode)
       SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM tenants WHERE id=?1)`,
    )
    .bind(tenantId, scheduleMode);
}

/** Grava o modo da agenda escolhido no cadastro, só se os profissionais ativos têm expediente válido. */
export async function setScheduleModeIfAvailable(
  db: D1Database,
  tenantId: string,
  mode: string,
  reviewedAt: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT INTO agenda_attendance(tenant_id, schedule_mode, agenda_reviewed_at, agenda_ready_at, updated_at)
       SELECT tenants.id, ?2, ?3, ?3, ?3 FROM tenants
       WHERE tenants.id=?1 AND (${validAgendaAvailability})
       ON CONFLICT(tenant_id) DO UPDATE SET
         schedule_mode=excluded.schedule_mode,
         agenda_reviewed_at=excluded.agenda_reviewed_at,
         agenda_ready_at=excluded.agenda_ready_at,
         updated_at=excluded.updated_at`,
    )
    .bind(tenantId, mode, reviewedAt)
    .run();
  return Boolean(result.meta.changes);
}

export function refreshAgendaAfterProfessionalChange(db: D1Database, tenantId: string) {
  return db
    .prepare(
      `INSERT INTO agenda_attendance(tenant_id, schedule_mode, agenda_ready_at, updated_at)
       SELECT tenants.id, 'pazo', CASE WHEN (${validAgendaAvailability}) THEN ?2 ELSE NULL END, ?2
       FROM tenants WHERE tenants.id=?1 AND changes()=1
       ON CONFLICT(tenant_id) DO UPDATE SET
         agenda_ready_at=CASE WHEN EXISTS (SELECT 1 FROM tenants WHERE tenants.id=?1 AND (${validAgendaAvailability}))
           AND (agenda_attendance.schedule_mode='pazo' OR agenda_attendance.agenda_reviewed_at IS NOT NULL)
           THEN ?2 ELSE NULL END,
         updated_at=?2`,
    )
    .bind(tenantId, new Date().toISOString());
}
