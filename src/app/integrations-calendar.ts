// Google Agenda ligado à agenda do Pazo: traz o ocupado do Google para a agenda (dona do
// dado) e leva os agendamentos do Pazo para o Google.
import { externalBusyFreshness, externalBusyToLocalDays, saveExternalBusyDays } from '../agenda';
import {
  configuredOAuthAdapter,
  type IntegrationConnectionRow,
  integrationAccessToken,
  integrationErrorCode,
  integrationRuntime,
  type IntegrationRuntime,
  listGoogleBusy,
  listIntegrationConnections,
} from '../integrations';
import type { CalendarBusyPort, CalendarBusyRefresh } from '../shared/calendar-busy-contract';
import { logWarn } from '../shared/log';
import type { Env } from '../shared/types';

/** O que foi lido há menos disso serve para mostrar horários. */
export const CALENDAR_BUSY_MAX_AGE_MS = 5 * 60_000;
/** Maior janela lida de uma vez (a próxima reunião olha 14 dias). */
export const CALENDAR_BUSY_MAX_DAYS = 15;
/** Fuso da agenda do Pazo (sem horário de verão desde 2019). */
const AGENDA_OFFSET = '-03:00';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function addDays(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year!, month! - 1, date! + days)).toISOString().slice(0, 10);
}

function dayRange(from: string, to: string): string[] {
  if (!DAY.test(from) || !DAY.test(to) || to < from) return [];
  const days: string[] = [];
  for (let day = from; day <= to && days.length < CALENDAR_BUSY_MAX_DAYS; day = addDays(day, 1))
    days.push(day);
  return days;
}

async function googleConnections(db: D1Database, tenantId: string) {
  return (await listIntegrationConnections(db, tenantId)).filter(
    (row) => row.provider === 'google_calendar' && row.status === 'connected',
  );
}

async function refreshConnection(
  runtime: IntegrationRuntime,
  connection: IntegrationConnectionRow,
  days: string[],
  live: boolean,
) {
  const tenantId = connection.tenant_id;
  if (!live) {
    const fetchedAt = await externalBusyFreshness(runtime.db, tenantId, connection.person_id, days);
    if (fetchedAt !== null && runtime.now() - fetchedAt < CALENDAR_BUSY_MAX_AGE_MS) return;
  }
  const adapter = configuredOAuthAdapter(runtime.env, 'google_calendar');
  if (!adapter) return;
  try {
    const token = await integrationAccessToken(runtime, adapter, connection);
    const items = await listGoogleBusy(runtime, token, {
      timeMin: `${days[0]}T00:00:00${AGENDA_OFFSET}`,
      timeMax: `${addDays(days[days.length - 1]!, 1)}T00:00:00${AGENDA_OFFSET}`,
    });
    await saveExternalBusyDays(
      runtime.db,
      tenantId,
      connection.person_id,
      externalBusyToLocalDays(items, days),
      runtime.now(),
    );
  } catch (error) {
    // Google fora do ar ou ligação recusada: a agenda segue com o que o Pazo já sabe.
    logWarn('GOOGLE_BUSY_FAILED', {
      tenant_id: tenantId,
      details: { connection_id: connection.id, code: integrationErrorCode(error) },
    });
  }
}

/** Atualiza o ocupado do Google de todas as agendas ligadas do negócio nos dias pedidos. */
export async function refreshCalendarBusy(
  runtime: IntegrationRuntime,
  tenantId: string,
  input: CalendarBusyRefresh,
): Promise<void> {
  const days = dayRange(input.from, input.to);
  if (!days.length) return;
  const connections = await googleConnections(runtime.db, tenantId);
  await Promise.all(
    connections.map((connection) => refreshConnection(runtime, connection, days, input.live)),
  );
}

/** A porta da IA, só quando o Google está configurado e o negócio tem agenda ligada. */
export async function resolveCalendarBusy(
  env: Env,
  tenant: { id: string },
): Promise<CalendarBusyPort | undefined> {
  if (!configuredOAuthAdapter(env, 'google_calendar')) return undefined;
  if (!(await googleConnections(env.DB, tenant.id)).length) return undefined;
  const runtime = integrationRuntime(env);
  return { refresh: (input) => refreshCalendarBusy(runtime, tenant.id, input) };
}

/**
 * Painel: antes de checar conflito (com o que foi lido há pouco) ou de gravar um agendamento
 * (ao vivo), traz o ocupado do Google do dia. Sem Google ligado, não faz nada.
 */
export async function refreshCalendarBusyForDay(
  env: Env,
  tenantId: string,
  when: string | null | undefined,
  live: boolean,
): Promise<void> {
  const day = (when ?? '').slice(0, 10);
  if (!DAY.test(day) || !configuredOAuthAdapter(env, 'google_calendar')) return;
  await refreshCalendarBusy(integrationRuntime(env), tenantId, { from: day, to: day, live });
}
