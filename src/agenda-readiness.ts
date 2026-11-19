import { listProfessionals } from './db';

// Preserve the first explicit review for external schedules and validate all active working hours.
export async function refreshAgendaReadiness(db: D1Database, tenantId: string, previouslyReady: boolean) {
  if (!previouslyReady) return;
  const professionals = await listProfessionals(db, tenantId, true);
  const minutes = (time: string | null) => time && /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
    ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) : null;
  const valid = professionals.length > 0 && professionals.every(p => {
    let days: unknown;
    try { days = JSON.parse(p.working_days); } catch { return false; }
    const start = minutes(p.start_hour), end = minutes(p.end_hour);
    const pauseStart = minutes(p.break_start), pauseEnd = minutes(p.break_end);
    return Array.isArray(days) && days.length > 0 && days.every(d => Number.isInteger(d) && d >= 0 && d <= 6)
      && start !== null && end !== null && start < end
      && (!(p.break_start || p.break_end) || (pauseStart !== null && pauseEnd !== null && pauseStart < pauseEnd && pauseStart >= start && pauseEnd <= end));
  });
  if (valid) await db.prepare("UPDATE tenants SET agenda_ready_at=?2,schedule_mode=COALESCE(schedule_mode,'pazo') WHERE id=?1")
    .bind(tenantId, new Date().toISOString()).run();
}
