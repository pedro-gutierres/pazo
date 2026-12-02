import { validLocalDate, durationMinutes } from '../shared/dates';
import type { ProfessionalRecord } from '../shared/types';
import type { AppointmentRecord } from './appointments-repo';
import { getProfessionalById } from './professionals-repo';
import { dayShiftForProfessional } from './solo';

export function parseDurationMinutes(durationStr?: string | null): number {
  if (!durationStr) return 30;
  const s = String(durationStr).toLowerCase().trim();
  const hMatch = s.match(/(\d+)\s*h(?:oras?)?(?:\s*(\d+))?/);
  if (hMatch) {
    const hours = parseInt(hMatch[1], 10);
    const mins = hMatch[2] ? parseInt(hMatch[2], 10) : 0;
    return hours * 60 + mins;
  }
  const mMatch = s.match(/(\d+)\s*m/);
  if (mMatch) {
    return parseInt(mMatch[1], 10);
  }
  const num = parseInt(s, 10);
  if (!Number.isNaN(num) && num > 0) return num;
  return 30;
}

export function parseAppointmentTimeInterval(
  scheduledAt: string,
  durationStr?: string | null,
): { date: string; startMin: number; endMin: number } | null {
  if (!validLocalDate(scheduledAt)) return null;
  const dateMatch = scheduledAt.match(/(\d{4}-\d{2}-\d{2})/);
  const timeMatch = scheduledAt.match(/(\d{2}):(\d{2})/);
  if (!dateMatch || !timeMatch) return null;

  const date = dateMatch[1];
  const startMin = parseInt(timeMatch[1], 10) * 60 + parseInt(timeMatch[2], 10);
  const durMin = parseDurationMinutes(durationStr);
  const endMin = startMin + durMin;
  if (durationMinutes(durationStr || '30 min') === null || endMin > 1440) return null;

  return { date, startMin, endMin };
}

function parseHmMinutes(hm?: string | null): number | null {
  if (!hm) return null;
  const m = String(hm)
    .trim()
    .match(/^(\d{2}):(\d{2})$/);
  if (!m) return null;
  if (Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

const WEEKDAY_SHORT_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function professionalWorkingDays(professional: ProfessionalRecord): number[] {
  try {
    const parsed: unknown = JSON.parse(professional.working_days);
    if (Array.isArray(parsed)) return parsed.map(Number);
  } catch {}
  return [1, 2, 3, 4, 5];
}

export async function checkAppointmentConflict(
  db: D1Database,
  tenantId: string,
  scheduledAt: string,
  durationStr?: string | null,
  excludeId?: number,
  professionalId?: number | null,
): Promise<{
  conflict: boolean;
  reason?: string;
  conflictWith?: AppointmentRecord;
  outsideHours?: boolean;
}> {
  const targetInterval = parseAppointmentTimeInterval(scheduledAt, durationStr);
  if (!targetInterval) {
    return { conflict: true, reason: 'Informe uma data e um horário válidos.' };
  }

  if (!professionalId) return { conflict: true, reason: 'Selecione um profissional.' };
  const { results: blocks } = await db
    .prepare(
      `SELECT starts_at,ends_at FROM appointment_blocks WHERE tenant_id=?1 AND professional_id=?2`,
    )
    .bind(tenantId, professionalId)
    .all<{ starts_at: string; ends_at: string }>();
  const targetStart = `${targetInterval.date} ${String(Math.floor(targetInterval.startMin / 60)).padStart(2, '0')}:${String(targetInterval.startMin % 60).padStart(2, '0')}`;
  const targetEnd = `${targetInterval.date} ${String(Math.floor(targetInterval.endMin / 60)).padStart(2, '0')}:${String(targetInterval.endMin % 60).padStart(2, '0')}`;
  if ((blocks || []).some((b) => targetStart < b.ends_at && targetEnd > b.starts_at))
    return { conflict: true, reason: 'Horário ocupado por um bloqueio da agenda.' };

  // 1. Se um profissional foi informado, valida dia da semana, expediente e intervalo dele
  if (professionalId) {
    const prof = await getProfessionalById(db, tenantId, professionalId);
    if (!prof) return { conflict: true, reason: 'Profissional inválido.' };
    if (prof) {
      if (!prof.active) {
        return {
          conflict: true,
          reason: `O profissional ${prof.name} está pausado/inativo no momento.`,
        };
      }

      const [yy, mm, dd] = targetInterval.date.split('-').map(Number);
      const dayOfWeek = new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay();
      const workingDays = professionalWorkingDays(prof);

      if (!workingDays.includes(dayOfWeek)) {
        const daysLabel = workingDays
          .map((d) => WEEKDAY_SHORT_PT[d] ?? '')
          .filter(Boolean)
          .join(', ');
        return {
          conflict: true,
          outsideHours: true,
          reason: `${prof.name} não atende neste dia (${WEEKDAY_SHORT_PT[dayOfWeek]}). Dias de atendimento: ${daysLabel || 'não configurados'}.`,
        };
      }

      const dayShift = dayShiftForProfessional(prof, dayOfWeek);
      const shiftStart = parseHmMinutes(dayShift.start);
      const shiftEnd = parseHmMinutes(dayShift.end);
      if (shiftStart === null || shiftEnd === null || shiftStart >= shiftEnd)
        return { conflict: true, reason: 'O expediente do profissional precisa ser corrigido.' };
      if (shiftStart !== null && shiftEnd !== null) {
        if (targetInterval.startMin < shiftStart || targetInterval.endMin > shiftEnd) {
          return {
            conflict: true,
            outsideHours: true,
            reason: `Horário fora do expediente de ${prof.name} (${dayShift.start} às ${dayShift.end}).`,
          };
        }
      }

      const breakStart = parseHmMinutes(prof.break_start);
      const breakEnd = parseHmMinutes(prof.break_end);
      if (breakStart !== null && breakEnd !== null && breakStart < breakEnd) {
        if (targetInterval.startMin < breakEnd && targetInterval.endMin > breakStart) {
          return {
            conflict: true,
            outsideHours: true,
            reason: `Horário coincide com o intervalo de ${prof.name} (${prof.break_start} às ${prof.break_end}).`,
          };
        }
      }
    }
  }

  // Verifica sobreposição de consultas do profissional.
  const { results } = await db
    .prepare(
      `SELECT * FROM appointments
       WHERE tenant_id = ?1
         AND status != 'cancelado'
         AND scheduled_at LIKE ?2 AND professional_id = ?3`,
    )
    .bind(tenantId, `${targetInterval.date}%`, professionalId)
    .all<AppointmentRecord>();

  if (!results || results.length === 0) {
    return { conflict: false };
  }

  for (const existing of results) {
    if (excludeId && existing.id === excludeId) continue;

    const exInterval = parseAppointmentTimeInterval(existing.scheduled_at, existing.duration);
    if (!exInterval) continue;

    // Conflito temporal por sobreposição de intervalos: startA < endB && endA > startB
    if (
      targetInterval.startMin < exInterval.endMin &&
      targetInterval.endMin > exInterval.startMin
    ) {
      return { conflict: true, conflictWith: existing };
    }
  }

  return { conflict: false };
}

export function agendaLocalMinute(timestamp: number) {
  const fields = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(timestamp));
  const local = Object.fromEntries(fields.map(({ type, value }) => [type, value]));
  return `${local.year}-${local.month}-${local.day} ${local.hour}:${local.minute}`;
}

const agendaMinute = (date: number) => new Date(date).toISOString().slice(0, 16).replace('T', ' ');
const agendaTime = (date: string) => Date.parse(date.replace(' ', 'T').slice(0, 16) + ':00Z');

export async function findNextMeetingSlot(
  db: D1Database,
  tenantId: string,
  professionals: ProfessionalRecord[],
  duration: string,
  earliest: number,
) {
  const minutes = durationMinutes(duration);
  if (!minutes || !professionals.length || !Number.isFinite(earliest)) return;
  const minuteMs = 60_000;
  const dayMs = 86_400_000;
  const start = agendaLocalMinute(Math.ceil(earliest / minuteMs) * minuteMs);
  const startAt = agendaTime(start);
  const endAt = startAt + 14 * dayMs;
  const busy = new Map<number, { start: number; end: number }[]>();
  const { results } = await db
    .prepare(`WITH selected AS (SELECT value FROM json_each(?4))
    SELECT professional_id,scheduled_at AS starts_at,COALESCE(ends_at,datetime(scheduled_at,'+30 minutes')) AS ends_at FROM appointments
    WHERE tenant_id=?1 AND professional_id IN selected AND status!='cancelado' AND scheduled_at<?3
      AND COALESCE(ends_at,datetime(scheduled_at,'+30 minutes'))>?2
    UNION ALL
    SELECT professional_id,starts_at,ends_at FROM appointment_blocks
    WHERE tenant_id=?1 AND professional_id IN selected AND starts_at<?3 AND ends_at>?2
    ORDER BY starts_at`)
    .bind(tenantId, start, agendaMinute(endAt), JSON.stringify(professionals.map((pro) => pro.id)))
    .all<{ professional_id: number; starts_at: string; ends_at: string }>();
  for (const item of results) {
    const intervals = busy.get(item.professional_id) ?? [];
    intervals.push({ start: agendaTime(item.starts_at), end: agendaTime(item.ends_at) });
    busy.set(item.professional_id, intervals);
  }
  const schedules = professionals.map((professional) => ({
    professional,
    days: professionalWorkingDays(professional),
    start: parseHmMinutes(professional.start_hour),
    end: parseHmMinutes(professional.end_hour),
    breakStart: parseHmMinutes(professional.break_start),
    breakEnd: parseHmMinutes(professional.break_end),
  }));
  const length = minutes * minuteMs;
  for (let day = Math.floor(startAt / dayMs) * dayMs; day < endAt; day += dayMs) {
    let best: { at: number; professional: ProfessionalRecord } | undefined;
    const dayOfWeek = new Date(day).getUTCDay();
    for (const shift of schedules) {
      if (!shift.days.includes(dayOfWeek)) continue;
      const dayShift = dayShiftForProfessional(shift.professional, dayOfWeek);
      const shiftStart = parseHmMinutes(dayShift.start);
      const shiftEnd = parseHmMinutes(dayShift.end);
      if (shiftStart === null || shiftEnd === null || shiftStart >= shiftEnd) continue;
      let at = Math.max(startAt, day + shiftStart * minuteMs);
      const end = Math.min(endAt, day + shiftEnd * minuteMs);
      const intervals = [...(busy.get(shift.professional.id) ?? [])];
      if (
        shift.breakStart !== null &&
        shift.breakEnd !== null &&
        shift.breakEnd > shift.breakStart
      ) {
        intervals.push({
          start: day + shift.breakStart * minuteMs,
          end: day + shift.breakEnd * minuteMs,
        });
        intervals.sort((first, second) => first.start - second.start);
      }
      for (const interval of intervals) {
        if (at + length <= interval.start) break;
        if (at < interval.end) at = interval.end;
      }
      if (at + length <= end && (!best || at < best.at))
        best = { at, professional: shift.professional };
    }
    if (best) return { scheduledAt: agendaMinute(best.at), professional: best.professional };
  }
}
