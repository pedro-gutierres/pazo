// Ocupado de fora (Google) no relógio da agenda: converte os períodos recebidos em intervalos
// `HH:MM` por dia local e devolve, para a disponibilidade, os minutos ocupados de cada pessoa.
import { agendaLocalMinute } from './agenda-clock';
import { type LocalInterval, listExternalBusy } from './external-busy-repo';

/** Período ocupado recebido de fora: com hora (RFC3339) ou dias inteiros (fim exclusivo). */
export type ExternalBusyItem =
  | { kind: 'time'; start: string; end: string }
  | { kind: 'day'; start: string; end: string };

const minutesOf = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const hmOf = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Junta intervalos que se tocam ou se sobrepõem, em ordem. */
function merged(intervals: Array<[number, number]>): LocalInterval[] {
  const sorted = intervals.filter(([start, end]) => end > start).sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const [start, end] of sorted) {
    const last = out[out.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out.map(([start, end]) => [hmOf(start), hmOf(end)]);
}

/** Intervalos ocupados de cada dia pedido (todo dia pedido aparece, mesmo vazio). */
export function externalBusyToLocalDays(
  items: readonly ExternalBusyItem[],
  days: readonly string[],
): Map<string, LocalInterval[]> {
  const raw = new Map(days.map((day) => [day, [] as Array<[number, number]>]));
  for (const item of items) {
    if (item.kind === 'day') {
      for (const [day, list] of raw) if (day >= item.start && day < item.end) list.push([0, 1440]);
      continue;
    }
    const startMs = Date.parse(item.start);
    const endMs = Date.parse(item.end);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    const start = agendaLocalMinute(startMs);
    const end = agendaLocalMinute(endMs);
    for (const [day, list] of raw) {
      if (day < start.slice(0, 10) || day > end.slice(0, 10)) continue;
      const from = day === start.slice(0, 10) ? minutesOf(start.slice(11)) : 0;
      const to = day === end.slice(0, 10) ? minutesOf(end.slice(11)) : 1440;
      list.push([from, to]);
    }
  }
  return new Map([...raw].map(([day, list]) => [day, merged(list)]));
}

/** Intervalo em minutos desde a meia-noite do dia; `24:00` é o fim do dia. */
export function localIntervalMinutes([start, end]: LocalInterval): [number, number] {
  return [minutesOf(start), minutesOf(end)];
}

/**
 * Ocupado de fora por pessoa entre dois dias, em `{ day, start, end }` (minutos do dia). A agenda
 * geral do negócio entra para todas as pessoas.
 */
export async function externalBusyByPerson(
  db: D1Database,
  tenantId: string,
  personIds: number[],
  fromDay: string,
  toDay: string,
) {
  const rows = await listExternalBusy(db, tenantId, personIds, fromDay, toDay);
  const byPerson = new Map<number, Array<{ day: string; start: number; end: number }>>();
  for (const row of rows) {
    let intervals: LocalInterval[] = [];
    try {
      intervals = JSON.parse(row.intervals_json) as LocalInterval[];
    } catch {}
    const targets = row.person_id === null ? personIds : [row.person_id];
    for (const personId of targets) {
      const list = byPerson.get(personId) ?? [];
      for (const interval of intervals) {
        const [start, end] = localIntervalMinutes(interval);
        list.push({ day: row.day, start, end });
      }
      byPerson.set(personId, list);
    }
  }
  return byPerson;
}
