import { bookableCatalogServices, professionalOffersService } from '../catalog';
import { validLocalDate, durationMinutes } from '../shared/dates';
import type { CatalogItem, ProfessionalRecord } from '../shared/types';
import type { AppointmentConflictQuery, AppointmentConflictResponse } from './agenda-contract';
import type { AppointmentRecord } from './appointments-repo';
import {
  listProfessionalAppointmentsOnDate,
  listProfessionalBlocks,
  listProfessionalsBusySlots,
} from './availability-repo';
import { getProfessionalById, listProfessionals } from './professionals-repo';
import { agendaLocalMinute } from './agenda-clock';
import { externalBusyByPerson } from './external-busy';
import { dayShiftForProfessional } from './solo';

export { agendaLocalMinute };

export function parseDurationMinutes(durationStr?: string | null): number {
  if (!durationStr) return 30;
  const s = String(durationStr).toLowerCase().trim();
  const hMatch = s.match(/(\d+)\s*h(?:oras?)?(?:\s*(\d+))?/);
  if (hMatch?.[1]) {
    const hours = parseInt(hMatch[1], 10);
    const mins = hMatch[2] ? parseInt(hMatch[2], 10) : 0;
    return hours * 60 + mins;
  }
  const mMatch = s.match(/(\d+)\s*m/);
  if (mMatch?.[1]) {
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
  const date = dateMatch?.[1];
  const hourStr = timeMatch?.[1];
  const minStr = timeMatch?.[2];
  if (!date || !hourStr || !minStr) return null;

  const startMin = parseInt(hourStr, 10) * 60 + parseInt(minStr, 10);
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
  const hourStr = m?.[1];
  const minStr = m?.[2];
  if (!hourStr || !minStr) return null;
  const hours = parseInt(hourStr, 10);
  const mins = parseInt(minStr, 10);
  if (hours > 23 || mins > 59) return null;
  return hours * 60 + mins;
}

const WEEKDAY_SHORT_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function professionalWorkingDays(professional: ProfessionalRecord): number[] {
  try {
    const parsed: unknown = JSON.parse(professional.working_days);
    if (Array.isArray(parsed)) return parsed.map(Number);
  } catch {}
  return [1, 2, 3, 4, 5];
}

/** Horário de trabalho da pessoa em um dia da semana (0 é domingo), ou `null` na folga. */
export function professionalShift(professional: ProfessionalRecord, weekday: number) {
  return professionalWorkingDays(professional).includes(weekday)
    ? dayShiftForProfessional(professional, weekday)
    : null;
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
  const blocks = await listProfessionalBlocks(db, tenantId, professionalId);
  const targetStart = `${targetInterval.date} ${String(Math.floor(targetInterval.startMin / 60)).padStart(2, '0')}:${String(targetInterval.startMin % 60).padStart(2, '0')}`;
  const targetEnd = `${targetInterval.date} ${String(Math.floor(targetInterval.endMin / 60)).padStart(2, '0')}:${String(targetInterval.endMin % 60).padStart(2, '0')}`;
  if (blocks.some((b) => targetStart < b.ends_at && targetEnd > b.starts_at))
    return { conflict: true, reason: 'Horário ocupado por um bloqueio da agenda.' };
  const external = (
    await externalBusyByPerson(
      db,
      tenantId,
      [professionalId],
      targetInterval.date,
      targetInterval.date,
    )
  ).get(professionalId);
  if (
    external?.some(
      (item) => targetInterval.startMin < item.end && targetInterval.endMin > item.start,
    )
  )
    return { conflict: true, reason: 'Horário ocupado na agenda do Google.' };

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
      if (yy === undefined || mm === undefined || dd === undefined) {
        return { conflict: true, reason: 'Informe uma data e um horário válidos.' };
      }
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
  const results = await listProfessionalAppointmentsOnDate(
    db,
    tenantId,
    targetInterval.date,
    professionalId,
  );

  if (results.length === 0) {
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

const agendaMinute = (date: number) => new Date(date).toISOString().slice(0, 16).replace('T', ' ');
const agendaTime = (date: string) => Date.parse(date.replace(' ', 'T').slice(0, 16) + ':00Z');
const minuteMs = 60_000;
const dayMs = 86_400_000;

type Interval = { start: number; end: number };

/** Agendamentos não cancelados e bloqueios de cada profissional no período, sem corte. */
async function busyIntervals(
  db: D1Database,
  tenantId: string,
  professionals: ProfessionalRecord[],
  from: string,
  to: string,
) {
  const busy = new Map<number, Interval[]>();
  const results = await listProfessionalsBusySlots(
    db,
    tenantId,
    professionals.map((pro) => pro.id),
    from,
    to,
  );
  for (const item of results) {
    const intervals = busy.get(item.professional_id) ?? [];
    intervals.push({ start: agendaTime(item.starts_at), end: agendaTime(item.ends_at) });
    busy.set(item.professional_id, intervals);
  }
  // Ocupado no Google da pessoa e da agenda geral do negócio (já sem os eventos do Pazo).
  const external = await externalBusyByPerson(
    db,
    tenantId,
    professionals.map((pro) => pro.id),
    from.slice(0, 10),
    to.slice(0, 10),
  );
  for (const [professionalId, items] of external) {
    const intervals = busy.get(professionalId) ?? [];
    for (const item of items) {
      const day = agendaTime(`${item.day} 00:00`);
      intervals.push({ start: day + item.start * minuteMs, end: day + item.end * minuteMs });
    }
    busy.set(professionalId, intervals);
  }
  return busy;
}

/**
 * Expediente de um profissional num dia (meia-noite em `day`, no relógio da agenda) e os
 * períodos ocupados dele, já com o intervalo, em ordem. `undefined` quando ele não atende.
 */
function workingDay(professional: ProfessionalRecord, day: number, busy: Interval[]) {
  const dayOfWeek = new Date(day).getUTCDay();
  if (!professionalWorkingDays(professional).includes(dayOfWeek)) return;
  const shift = dayShiftForProfessional(professional, dayOfWeek);
  const start = parseHmMinutes(shift.start);
  const end = parseHmMinutes(shift.end);
  if (start === null || end === null || start >= end) return;
  const intervals = [...busy];
  const breakStart = parseHmMinutes(professional.break_start);
  const breakEnd = parseHmMinutes(professional.break_end);
  if (breakStart !== null && breakEnd !== null && breakEnd > breakStart)
    intervals.push({ start: day + breakStart * minuteMs, end: day + breakEnd * minuteMs });
  intervals.sort((first, second) => first.start - second.start);
  return { start: day + start * minuteMs, end: day + end * minuteMs, intervals };
}

export async function findNextMeetingSlot(
  db: D1Database,
  tenantId: string,
  professionals: ProfessionalRecord[],
  duration: string,
  earliest: number,
) {
  const minutes = durationMinutes(duration);
  if (!minutes || !professionals.length || !Number.isFinite(earliest)) return;
  const start = agendaLocalMinute(Math.ceil(earliest / minuteMs) * minuteMs);
  const startAt = agendaTime(start);
  const endAt = startAt + 14 * dayMs;
  const busy = await busyIntervals(db, tenantId, professionals, start, agendaMinute(endAt));
  const length = minutes * minuteMs;
  for (let day = Math.floor(startAt / dayMs) * dayMs; day < endAt; day += dayMs) {
    let best: { at: number; professional: ProfessionalRecord } | undefined;
    for (const professional of professionals) {
      const work = workingDay(professional, day, busy.get(professional.id) ?? []);
      if (!work) continue;
      let at = Math.max(startAt, work.start);
      const end = Math.min(endAt, work.end);
      for (const interval of work.intervals) {
        if (at + length <= interval.start) break;
        if (at < interval.end) at = interval.end;
      }
      if (at + length <= end && (!best || at < best.at)) best = { at, professional };
    }
    if (best) return { scheduledAt: agendaMinute(best.at), professional: best.professional };
  }
}

/** Passo entre os horários oferecidos, em minutos. */
export const freeSlotStepMinutes = 30;

/**
 * Horários livres de um dia (`AAAA-MM-DD`) para um serviço, por profissional: expediente do dia,
 * intervalo, bloqueios e agendamentos não cancelados, sem corte. Começa no início do expediente
 * e anda de meia em meia hora; descarta o que começa antes de `notBefore` (o agora da agenda).
 */
export async function freeSlotsOnDay(
  db: D1Database,
  tenantId: string,
  professionals: ProfessionalRecord[],
  duration: string,
  date: string,
  notBefore = agendaLocalMinute(Date.now()),
) {
  const minutes = durationMinutes(duration);
  const day = agendaTime(`${date} 00:00`);
  if (
    !minutes ||
    !professionals.length ||
    !Number.isFinite(day) ||
    agendaMinute(day).slice(0, 10) !== date
  )
    return [];
  const busy = await busyIntervals(
    db,
    tenantId,
    professionals,
    `${date} 00:00`,
    agendaMinute(day + dayMs),
  );
  const earliest = agendaTime(notBefore);
  const length = minutes * minuteMs;
  return professionals.flatMap((professional) => {
    const work = workingDay(professional, day, busy.get(professional.id) ?? []);
    if (!work) return [];
    const times: string[] = [];
    for (let at = work.start; at + length <= work.end; at += freeSlotStepMinutes * minuteMs) {
      if (at < earliest) continue;
      if (work.intervals.some((interval) => at < interval.end && at + length > interval.start))
        continue;
      times.push(agendaMinute(at).slice(11));
    }
    return times.length
      ? [{ professionalId: professional.id, professionalName: professional.name, times }]
      : [];
  });
}

/**
 * Horários livres de um serviço do catálogo num dia, entre os profissionais ativos que o
 * atendem (ou só o profissional pedido). A IA consulta por aqui antes de oferecer horário.
 */
export async function freeServiceSlots(
  db: D1Database,
  tenantId: string,
  service: { id: string; duration?: string | null },
  date: string,
  professionalId?: number,
) {
  const professionals = (await listProfessionals(db, tenantId, true)).filter(
    (professional) =>
      professionalOffersService(professional, service.id) &&
      (professionalId === undefined || professional.id === professionalId),
  );
  return freeSlotsOnDay(db, tenantId, professionals, service.duration ?? '', date);
}

const formatMinutesHm = (total: number) =>
  `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;

/**
 * Confere disponibilidade real na agenda do servidor para o modal de novo agendamento:
 * serviço do catálogo, habilitação do profissional, expediente, intervalo, bloqueios e consultas.
 */
export async function describeAppointmentConflict(
  db: D1Database,
  tenantId: string,
  catalog: readonly CatalogItem[],
  query: AppointmentConflictQuery,
): Promise<AppointmentConflictResponse> {
  const service = bookableCatalogServices(catalog).find((item) => item.id === query.serviceId);
  if (!service) return { conflict: true, reason: 'Selecione um serviço cadastrado com duração.' };

  const professional = await getProfessionalById(db, tenantId, query.professionalId);
  if (!professional) return { conflict: true, reason: 'Profissional inválido.' };
  if (!professional.active)
    return {
      conflict: true,
      reason: `O profissional ${professional.name} está pausado/inativo no momento.`,
    };
  if (!professionalOffersService(professional, service.id))
    return {
      conflict: true,
      reason: `${professional.name} não está habilitado para este serviço.`,
    };

  const check = await checkAppointmentConflict(
    db,
    tenantId,
    `${query.date} ${query.time}`,
    service.duration,
    query.excludeId,
    professional.id,
  );
  if (!check.conflict) return { conflict: false };
  if (check.reason) return { conflict: true, reason: check.reason };
  if (check.conflictWith) {
    const interval = parseAppointmentTimeInterval(
      check.conflictWith.scheduled_at,
      check.conflictWith.duration,
    );
    return {
      conflict: true,
      contactName: check.conflictWith.contact_name || 'Contato',
      startStr: interval ? formatMinutesHm(interval.startMin) : query.time,
      endStr: interval ? formatMinutesHm(interval.endMin) : query.time,
    };
  }
  return { conflict: true, reason: 'Horário indisponível.' };
}
