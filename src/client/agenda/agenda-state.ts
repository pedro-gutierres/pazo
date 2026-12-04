import { signal } from '@preact/signals';
import type { ProfessionalRecord } from '../../shared/types';

export type AgendaService = {
  id: string;
  name: string;
  duration: string;
  professionalIds: number[];
};

export const agendaServices = signal<AgendaService[]>([]);

export const PROF_WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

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
