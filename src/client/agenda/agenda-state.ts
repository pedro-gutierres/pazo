import { signal } from '@preact/signals';
import type { ProfessionalRecord } from '../../shared/types';
import type { ClientAppointment } from '../types';
import type { AgendaItem, AgendaProfessional } from './agenda-views';

export type AgendaService = {
  id: string;
  name: string;
  duration: string;
  professionalIds: number[];
};

export const agendaServices = signal<AgendaService[]>([]);

export const PROF_WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export const MONTH_NAMES = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

export const WEEKDAY_NAMES = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];

export function parseProfWorkingDays(raw: unknown): number[] {
  if (Array.isArray(raw)) return raw.map(Number);
  try {
    const parsed = JSON.parse(String(raw || '[1,2,3,4,5]'));
    if (Array.isArray(parsed)) return parsed.map(Number);
  } catch {}
  return [1, 2, 3, 4, 5];
}

export function sanitizeHexColor(hex: unknown): string {
  return /^#[0-9a-fA-F]{3,8}$/.test(String(hex || '').trim()) ? String(hex).trim() : '#10b981';
}

export function eligibleProfessionalsForService(
  serviceId: string,
  currentId: string,
  list: ProfessionalRecord[],
  services: AgendaService[] = agendaServices.value,
): ProfessionalRecord[] {
  const eligible = services.find((item) => item.id === serviceId)?.professionalIds ?? [];
  return list.filter((p) => String(p.id) === currentId || eligible.includes(Number(p.id)));
}

export function formatScheduleDateTime(dateStr?: string | null): string {
  if (!dateStr) return '-';
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (match) {
    const [, y, m, d, hh, mm] = match;
    const dateFormatted = d + '/' + m + '/' + y;
    return hh && mm ? dateFormatted + ' às ' + hh + ':' + mm : dateFormatted;
  }
  const dt = new Date(dateStr);
  if (!Number.isNaN(dt.getTime())) {
    const day = String(dt.getDate()).padStart(2, '0');
    const month = String(dt.getMonth() + 1).padStart(2, '0');
    const year = dt.getFullYear();
    const hours = String(dt.getHours()).padStart(2, '0');
    const minutes = String(dt.getMinutes()).padStart(2, '0');
    return day + '/' + month + '/' + year + ' às ' + hours + ':' + minutes;
  }
  return dateStr;
}

export function appointmentLabel(appointment: { procedure?: string }, fallback = 'Atendimento') {
  return appointment.procedure || fallback;
}

export function parseDurationMinutes(durationStr?: string | null): number {
  if (!durationStr) return 30;
  const s = String(durationStr).toLowerCase().trim();
  let total = 0;
  const hMatch = s.match(/(\d+)\s*(?:h|hora)/);
  if (hMatch) total += Number.parseInt(hMatch[1], 10) * 60;
  const mMatch = s.match(/(\d+)\s*(?:m|min)/);
  if (mMatch) total += Number.parseInt(mMatch[1], 10);
  if (total === 0) {
    const num = Number.parseInt(s, 10);
    if (!Number.isNaN(num) && num > 0) return num;
  }
  return total > 0 ? total : 30;
}

export function parseLocalHmMinutes(hm?: string | null): number | null {
  if (!hm?.includes(':')) return null;
  const [h, m] = hm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

export function getServiceDuration(
  serviceId?: string,
  services: AgendaService[] = agendaServices.value,
): string | undefined {
  if (!serviceId) return undefined;
  return services.find((item) => item.id === serviceId)?.duration;
}

export type LocalConflictResult =
  | { conflict: false }
  | {
      conflict: true;
      reason?: string;
      patientName?: string;
      procedure?: string;
      startStr?: string;
      endStr?: string;
    };

export function checkLocalConflict(
  dateStr: string,
  startMinutes: number,
  endMinutes: number,
  excludeId: number | null,
  professionalId: number | null,
  professionalList: ProfessionalRecord[],
  appointmentList: ClientAppointment[],
  services: AgendaService[] = agendaServices.value,
): LocalConflictResult {
  const targetProfId = professionalId ? Number(professionalId) : null;

  if (targetProfId) {
    const prof = professionalList.find((p) => Number(p.id) === targetProfId);
    if (prof) {
      if (!prof.active) {
        return {
          conflict: true,
          reason: 'O profissional ' + prof.name + ' está pausado/inativo no momento.',
        };
      }

      const [yy, mm, dd] = dateStr.split('-').map(Number);
      const dayOfWeek = new Date(Date.UTC(yy, (mm || 1) - 1, dd || 1)).getUTCDay();
      const workingDays = parseProfWorkingDays(prof.working_days);
      if (!workingDays.includes(dayOfWeek)) {
        const daysLabel = workingDays
          .map((d) => PROF_WEEKDAY_SHORT[d] || '')
          .filter(Boolean)
          .join(', ');
        return {
          conflict: true,
          reason:
            prof.name +
            ' não atende neste dia (' +
            (PROF_WEEKDAY_SHORT[dayOfWeek] || '') +
            '). Dias: ' +
            (daysLabel || 'não configurados') +
            '.',
        };
      }

      let dayStartStr = prof.start_hour;
      let dayEndStr = prof.end_hour;
      if (prof.daily_hours_json) {
        try {
          const daily = JSON.parse(prof.daily_hours_json);
          if (daily?.[dayOfWeek]?.start && daily[dayOfWeek]?.end) {
            dayStartStr = daily[dayOfWeek].start;
            dayEndStr = daily[dayOfWeek].end;
          }
        } catch {}
      }
      const shiftStart = parseLocalHmMinutes(dayStartStr);
      const shiftEnd = parseLocalHmMinutes(dayEndStr);
      if (
        shiftStart !== null &&
        shiftEnd !== null &&
        (startMinutes < shiftStart || endMinutes > shiftEnd)
      ) {
        return {
          conflict: true,
          reason:
            'Horário fora do expediente de ' +
            prof.name +
            ' (' +
            dayStartStr +
            ' às ' +
            dayEndStr +
            ').',
        };
      }

      const breakStart = parseLocalHmMinutes(prof.break_start);
      const breakEnd = parseLocalHmMinutes(prof.break_end);
      if (breakStart !== null && breakEnd !== null && breakStart < breakEnd) {
        if (startMinutes < breakEnd && endMinutes > breakStart) {
          return {
            conflict: true,
            reason:
              'Horário coincide com o intervalo de ' +
              prof.name +
              ' (' +
              prof.break_start +
              ' às ' +
              prof.break_end +
              ').',
          };
        }
      }
    }
  }

  for (const a of appointmentList) {
    if (excludeId && a.id === excludeId) continue;
    if (a.status === 'cancelado') continue;
    if (!a.scheduled_at) continue;
    if (Number(a.professional_id) !== targetProfId) continue;

    let aDate = '';
    let aTime = '09:00';
    if (a.scheduled_at.includes('T')) {
      const parts = a.scheduled_at.split('T');
      aDate = parts[0];
      aTime = (parts[1] || '09:00').slice(0, 5);
    } else if (a.scheduled_at.includes(' ')) {
      const parts = a.scheduled_at.split(' ');
      aDate = parts[0];
      aTime = (parts[1] || '09:00').slice(0, 5);
    } else {
      aDate = a.scheduled_at.slice(0, 10);
    }

    if (aDate !== dateStr) continue;

    const [ah, am] = aTime.split(':').map(Number);
    const aStart = (ah || 0) * 60 + (am || 0);
    const aDur = parseDurationMinutes(a.duration || getServiceDuration(a.service_id, services));
    const aEnd = aStart + aDur;

    if (startMinutes < aEnd && endMinutes > aStart) {
      const aEndH = String(Math.floor(aEnd / 60) % 24).padStart(2, '0');
      const aEndM = String(aEnd % 60).padStart(2, '0');
      return {
        conflict: true,
        patientName: a.patient_name || 'Paciente',
        procedure: a.procedure || 'Consulta',
        startStr: aTime,
        endStr: aEndH + ':' + aEndM,
      };
    }
  }
  return { conflict: false };
}

function professionalOf(
  a: ClientAppointment,
  professionalList: ProfessionalRecord[],
  solo: boolean,
): AgendaProfessional {
  if (solo) return null;
  const prof = a.professional_id
    ? professionalList.find((p) => Number(p.id) === Number(a.professional_id))
    : null;
  const name = prof ? prof.name : a.professional_name || '';
  if (!name) return null;
  const color = String((prof as { color?: string } | null)?.color ?? '').trim();
  return { name, color: /^#[0-9a-fA-F]{3,8}$/.test(color) ? color : '#0ea5e9' };
}

export function buildAgendaItem(
  a: ClientAppointment,
  fallback: string,
  professionalList: ProfessionalRecord[],
  solo: boolean,
): AgendaItem {
  const scheduled = String(a.scheduled_at || '');
  return {
    id: a.id,
    patient: a.patient_name,
    contact: String(a.contact_wa_id || ''),
    service: appointmentLabel(a, fallback),
    time: scheduled.includes(' ') ? scheduled.split(' ')[1] : scheduled,
    when: formatScheduleDateTime(a.scheduled_at),
    status: a.status,
    notes: String(a.notes || ''),
    createdBy: a.created_by_name || 'Não informado',
    professional: professionalOf(a, professionalList, solo),
    channel:
      a.origin_conversation_id || a.contact_wa_id
        ? a.origin_channel === 'instagram'
          ? 'instagram'
          : 'whatsapp'
        : undefined,
  };
}
