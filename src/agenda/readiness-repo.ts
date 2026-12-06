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

/** Grava o modo da agenda escolhido no cadastro, só se os profissionais ativos têm expediente válido. */
export async function setScheduleModeIfAvailable(
  db: D1Database,
  tenantId: string,
  mode: string,
  reviewedAt: string,
): Promise<boolean> {
  const result = await db
    .prepare(`UPDATE tenants SET schedule_mode=?2,agenda_reviewed_at=?3,agenda_ready_at=?3
      WHERE id=?1 AND (${validAgendaAvailability})`)
    .bind(tenantId, mode, reviewedAt)
    .run();
  return Boolean(result.meta.changes);
}

export function refreshAgendaAfterProfessionalChange(db: D1Database, tenantId: string) {
  return db
    .prepare(`UPDATE tenants SET agenda_ready_at=CASE WHEN (${validAgendaAvailability})
    AND (schedule_mode='pazo' OR agenda_reviewed_at IS NOT NULL) THEN ?2 ELSE NULL END
    WHERE id=?1 AND changes()=1`)
    .bind(tenantId, new Date().toISOString());
}
