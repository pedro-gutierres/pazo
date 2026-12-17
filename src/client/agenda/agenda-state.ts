import { signal } from '@preact/signals';
import type { ProfessionalsListResponse } from '../../agenda/agenda-contract';
import type { ProfessionalRecord } from '../../shared/types';
import type { ClientAppointment } from '../core/client-types';
import { viewOnly } from '../core/state';
import type { AgendaItem, AgendaProfessional } from './agenda-views';

export type AgendaService = NonNullable<ProfessionalsListResponse['services']>[number];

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

export function appointmentLabel(
  appointment: { service_name?: string | null },
  fallback = 'Atendimento',
) {
  return appointment.service_name || fallback;
}

export function parseDurationMinutes(durationStr?: string | null): number {
  if (!durationStr) return 30;
  const s = String(durationStr).toLowerCase().trim();
  let total = 0;
  const hMatch = s.match(/(\d+)\s*(?:h|hora)/);
  if (hMatch?.[1]) total += Number.parseInt(hMatch[1], 10) * 60;
  const mMatch = s.match(/(\d+)\s*(?:m|min)/);
  if (mMatch?.[1]) total += Number.parseInt(mMatch[1], 10);
  if (total === 0) {
    const num = Number.parseInt(s, 10);
    if (!Number.isNaN(num) && num > 0) return num;
  }
  return total > 0 ? total : 30;
}

export function getServiceDuration(
  serviceId?: string,
  services: AgendaService[] = agendaServices.value,
): string | undefined {
  if (!serviceId) return undefined;
  return services.find((item) => item.id === serviceId)?.duration;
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
    contactName: a.contact_name,
    contact: String(a.contact_phone || ''),
    service: appointmentLabel(a, fallback),
    time: scheduled.includes(' ') ? (scheduled.split(' ')[1] ?? scheduled) : scheduled,
    when: formatScheduleDateTime(a.scheduled_at),
    status: a.status,
    notes: String(a.notes || ''),
    createdBy: a.created_by_name || 'Não informado',
    professional: professionalOf(a, professionalList, solo),
    // Sem conversa aberta, só quem atende pode começar uma.
    channel:
      (a.origin_conversation_id || !viewOnly.value) &&
      (a.origin_channel === 'instagram' || a.origin_channel === 'whatsapp')
        ? a.origin_channel
        : undefined,
  };
}
