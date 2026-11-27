import type { BotConfig, ProfessionalRecord } from '../shared/types';
import { createProfessional, listProfessionals, updateProfessional } from './repository';

export interface DailyShift {
  start: string;
  end: string;
}

export type DailyHoursMap = Partial<Record<number, DailyShift>>;

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const DAY_SHORT_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export class SoloTransitionError extends Error {
  readonly status = 409;
  constructor(message: string) {
    super(message);
    this.name = 'SoloTransitionError';
  }
}

export function parseDailyHours(raw?: string | null): DailyHoursMap | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const map: DailyHoursMap = {};
    let count = 0;
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const day = Number(key);
      if (!Number.isInteger(day) || day < 0 || day > 6 || !value || typeof value !== 'object') continue;
      const { start, end } = value as { start?: unknown; end?: unknown };
      if (typeof start === 'string' && typeof end === 'string' && TIME_PATTERN.test(start) && TIME_PATTERN.test(end) && start < end) {
        map[day] = { start, end };
        count++;
      }
    }
    return count > 0 ? map : null;
  } catch {
    return null;
  }
}

export function dayShiftForProfessional(professional: Pick<ProfessionalRecord, 'start_hour' | 'end_hour' | 'daily_hours_json'>, dayOfWeek: number): DailyShift {
  const daily = parseDailyHours(professional.daily_hours_json);
  if (daily?.[dayOfWeek]) return daily[dayOfWeek]!;
  return { start: professional.start_hour, end: professional.end_hour };
}

export function formatProfessionalDailySchedule(professional: Pick<ProfessionalRecord, 'working_days' | 'start_hour' | 'end_hour' | 'daily_hours_json'>): string {
  const daily = parseDailyHours(professional.daily_hours_json);
  if (daily) {
    const orderedDays = [1, 2, 3, 4, 5, 6, 0].filter(day => daily[day]);
    if (orderedDays.length > 0) {
      return orderedDays
        .map(day => `${DAY_SHORT_PT[day]} ${daily[day]!.start} às ${daily[day]!.end}`)
        .join(', ');
    }
  }
  let days: number[] = [1, 2, 3, 4, 5];
  try {
    const parsed = JSON.parse(professional.working_days);
    if (Array.isArray(parsed) && parsed.length > 0) days = parsed.map(Number);
  } catch {}
  const daysLabel = days.map(d => DAY_SHORT_PT[d] ?? '').filter(Boolean).join(', ') || 'Seg a Sex';
  return `${daysLabel} das ${professional.start_hour} às ${professional.end_hour}`;
}

export async function validateSoloTransition(db: D1Database, tenantId: string): Promise<void> {
  const [proRow, memberRow, inviteRow] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS total FROM professionals WHERE tenant_id = ?1 AND active = 1')
      .bind(tenantId).first<{ total: number }>(),
    db.prepare("SELECT COUNT(*) AS total FROM workspace_members WHERE workspace_id = ?1 AND role != 'owner'")
      .bind(tenantId).first<{ total: number }>(),
    db.prepare('SELECT COUNT(*) AS total FROM workspace_invites WHERE workspace_id = ?1')
      .bind(tenantId).first<{ total: number }>(),
  ]);

  if (Number(proRow?.total ?? 0) > 1) {
    throw new SoloTransitionError(
      'Este negócio possui mais de 1 profissional ativo na Agenda. Desative os profissionais extras em Agenda → Profissionais antes de mudar para "Trabalho sozinho".',
    );
  }
  if (Number(memberRow?.total ?? 0) > 0 || Number(inviteRow?.total ?? 0) > 0) {
    throw new SoloTransitionError(
      'Este negócio ainda possui outros usuários ou convites pendentes. Remova os acessos extras antes de mudar para "Trabalho sozinho".',
    );
  }
}

export async function syncSoloProfessional(
  db: D1Database,
  tenantId: string,
  config: BotConfig,
  isHealth: boolean,
): Promise<number> {
  await validateSoloTransition(db, tenantId);

  const name = (config.solo_profile_name || (isHealth ? config.doctor_name : '') || config.clinic_name || 'Responsável').trim();
  const croCrm = isHealth ? (config.doctor_cro?.trim() || null) : null;

  let workingDays: number[];
  let startHour: string;
  let endHour: string;
  let breakStart: string | null = null;
  let breakEnd: string | null = null;
  let dailyHoursJson: string | null = null;

  if (config.hours_mode === 'always') {
    workingDays = [0, 1, 2, 3, 4, 5, 6];
    startHour = '00:00';
    endHour = '23:59';
  } else {
    const enabledDays = Array.isArray(config.schedule_days)
      ? config.schedule_days.filter(d => d && d.enabled)
      : [];
    if (enabledDays.length > 0) {
      const dailyMap: Record<string, DailyShift> = {};
      workingDays = [];
      let minStart = '23:59';
      let maxEnd = '00:00';
      for (const day of enabledDays) {
        const start = `${day.startHour}:${day.startMinute}`;
        const end = `${day.endHour}:${day.endMinute}`;
        if (!TIME_PATTERN.test(start) || !TIME_PATTERN.test(end) || start >= end) {
          throw new Error('Revise os seus horários: o término deve ser depois do início.');
        }
        workingDays.push(day.day);
        dailyMap[String(day.day)] = { start, end };
        if (start < minStart) minStart = start;
        if (end > maxEnd) maxEnd = end;
      }
      workingDays.sort((a, b) => a - b);
      startHour = minStart;
      endHour = maxEnd;
      dailyHoursJson = JSON.stringify(dailyMap);
    } else {
      workingDays = [1, 2, 3, 4, 5];
      startHour = '08:00';
      endHour = '18:00';
    }

    if (config.solo_break_enabled && config.solo_break_start && config.solo_break_end) {
      breakStart = config.solo_break_start;
      breakEnd = config.solo_break_end;
      if (breakStart < startHour || breakEnd > endHour || breakStart >= breakEnd) {
        throw new Error('O intervalo de almoço deve ficar dentro do seu horário de atendimento.');
      }
    }
  }

  const all = await listProfessionals(db, tenantId, false);
  const active = all.filter(pro => pro.active === 1);
  if (active.length === 1) {
    await updateProfessional(db, tenantId, active[0].id, {
      name,
      croCrm,
      workingDays,
      startHour,
      endHour,
      breakStart,
      breakEnd,
      dailyHoursJson,
      catalogScope: { mode: 'all', ids: [] },
      active: true,
    });
    return active[0].id;
  }

  return createProfessional(db, tenantId, {
    name,
    croCrm,
    workingDays,
    startHour,
    endHour,
    breakStart,
    breakEnd,
    dailyHoursJson,
    catalogScope: { mode: 'all', ids: [] },
    color: '#10b981',
    active: true,
  });
}

export async function ensureSoloProfessionalId(db: D1Database, tenantId: string): Promise<number | null> {
  const active = await listProfessionals(db, tenantId, true);
  if (active.length === 1) return active[0].id;
  return active[0]?.id ?? null;
}
