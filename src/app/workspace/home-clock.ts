import { agendaLocalMinute } from '../../agenda';

/** Agora em milissegundos, o dia e o minuto de Brasília. */
export type HomeClock = { now: number; today: string; minute: string };

export function homeClock(now: number): HomeClock {
  const minute = agendaLocalMinute(now);
  return { now, today: minute.slice(0, 10), minute };
}

/** Data do banco (UTC, com ou sem `T` e `Z`) em ISO. */
export function isoFromDb(value: string | null): string | undefined {
  if (!value) return undefined;
  const time = Date.parse(value.includes('T') ? value : value.replace(' ', 'T') + 'Z');
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}
