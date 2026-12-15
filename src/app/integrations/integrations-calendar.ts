// Google Agenda ligado à agenda do Pazo: traz o ocupado do Google para a agenda (dona do
// dado) e leva os agendamentos do Pazo para o Google.
import {
  agendaLocalMinute,
  type AppointmentRecord,
  deleteCalendarChanges,
  externalBusyFreshness,
  externalBusyToLocalDays,
  getAppointmentById,
  parseAppointmentTimeInterval,
  purgeExternalBusy,
  queueUpcomingCalendarChanges,
  saveExternalBusyDays,
  takeCalendarChanges,
} from '../../agenda';
import {
  calendarEventConnections,
  configuredOAuthAdapter,
  deleteCalendarEvent,
  deleteGoogleEvent,
  findCalendarEvent,
  getIntegrationConnection,
  type IntegrationConnectionRow,
  type IntegrationJobHandler,
  integrationAccessToken,
  integrationErrorCode,
  IntegrationReconnectError,
  integrationRuntime,
  type IntegrationRuntime,
  type IntegrationWorkOutcome,
  listGoogleBusy,
  listIntegrationConnections,
  requestIntegrationJob,
  saveCalendarEvent,
  upsertGoogleEvent,
} from '../../integrations';
import type { CalendarBusyPort, CalendarBusyRefresh } from '../../shared/calendar-busy-contract';
import { logWarn } from '../../shared/log';
import type { Env } from '../../shared/types';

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

/** Depois de uma falha, as leituras que não são para marcar esperam este tanto. */
const CALENDAR_BUSY_FAILURE_PAUSE_MS = 2 * 60_000;
/** Última falha de leitura por ligação, por banco (cada isolado do Worker tem a sua). */
const busyFailures = new WeakMap<D1Database, Map<number, number>>();

function failuresOf(db: D1Database) {
  const known = busyFailures.get(db);
  if (known) return known;
  const failures = new Map<number, number>();
  busyFailures.set(db, failures);
  return failures;
}

async function refreshConnection(
  runtime: IntegrationRuntime,
  connection: IntegrationConnectionRow,
  days: string[],
  live: boolean,
) {
  const tenantId = connection.tenant_id;
  const failures = failuresOf(runtime.db);
  if (!live) {
    const failedAt = failures.get(connection.id);
    if (failedAt !== undefined && runtime.now() - failedAt < CALENDAR_BUSY_FAILURE_PAUSE_MS) return;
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
      tenantId,
    });
    await saveExternalBusyDays(
      runtime.db,
      tenantId,
      connection.person_id,
      externalBusyToLocalDays(items, days),
      runtime.now(),
    );
    failures.delete(connection.id);
  } catch (error) {
    failures.set(connection.id, runtime.now());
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

/** Tipo da chamada de saída que leva um agendamento ao Google de uma ligação. */
export const GOOGLE_SYNC_JOB = 'google_calendar.sync_appointment';
const AGENDA_TIME_ZONE = 'America/Sao_Paulo';
/** Ao conectar, vão para o Google os horários dos próximos dias. */
export const CALENDAR_BACKFILL_DAYS = 60;

/** A ligação deve ter o evento: agendamento de pé e da pessoa dela (ou agenda geral). */
function wantsEvent(connection: IntegrationConnectionRow, appointment: AppointmentRecord | null) {
  return Boolean(
    appointment &&
      appointment.status !== 'canceled' &&
      (connection.person_id === null || connection.person_id === appointment.professional_id),
  );
}

/**
 * Cron de minuto: cada agendamento anotado pelos gatilhos vira uma chamada por ligação
 * envolvida (as que já têm o evento e as que devem ter).
 */
export async function drainCalendarChanges(db: D1Database, now: number) {
  const changes = await takeCalendarChanges(db);
  const connectionsByTenant = new Map<string, IntegrationConnectionRow[]>();
  for (const change of changes) {
    let connections = connectionsByTenant.get(change.tenant_id);
    if (!connections) {
      connections = await googleConnections(db, change.tenant_id);
      connectionsByTenant.set(change.tenant_id, connections);
    }
    const appointment = await getAppointmentById(db, change.tenant_id, change.appointment_id);
    const targets = new Set(
      connections.filter((row) => wantsEvent(row, appointment)).map((row) => row.id),
    );
    for (const id of await calendarEventConnections(db, change.tenant_id, change.appointment_id))
      targets.add(id);
    for (const connectionId of targets)
      await requestIntegrationJob(
        db,
        {
          tenantId: change.tenant_id,
          connectionId,
          kind: GOOGLE_SYNC_JOB,
          subjectRef: String(change.appointment_id),
          dedupeKey: `gcal:${connectionId}:${change.appointment_id}`,
        },
        now,
      );
  }
  await deleteCalendarChanges(
    db,
    changes.map((change) => change.id),
  );
  return changes.length;
}

function eventTimes(appointment: AppointmentRecord) {
  const interval = parseAppointmentTimeInterval(appointment.scheduled_at, appointment.duration);
  const start = appointment.scheduled_at.slice(0, 16);
  if (appointment.ends_at) return { start, end: appointment.ends_at.slice(0, 16) };
  if (!interval) return null;
  const hm = `${String(Math.floor(interval.endMin / 60)).padStart(2, '0')}:${String(interval.endMin % 60).padStart(2, '0')}`;
  return { start, end: `${interval.date} ${hm}` };
}

function eventSummary(connection: IntegrationConnectionRow, appointment: AppointmentRecord) {
  const title = `${appointment.service_name?.trim() || 'Horário'} — ${appointment.contact_name}`;
  return connection.person_id === null && appointment.professional_name
    ? `${title} (${appointment.professional_name})`
    : title;
}

async function syncAppointment(
  runtime: IntegrationRuntime,
  job: Parameters<IntegrationJobHandler>[0],
): Promise<IntegrationWorkOutcome> {
  const adapter = configuredOAuthAdapter(runtime.env, 'google_calendar');
  if (!adapter) return { status: 'ignored', code: 'NOT_CONFIGURED' };
  const connection = await getIntegrationConnection(runtime.db, job.tenant_id, job.connection_id);
  if (connection?.status !== 'connected') return { status: 'ignored', code: 'NOT_CONNECTED' };
  const appointmentId = Number(job.subject_ref);
  const appointment = await getAppointmentById(runtime.db, job.tenant_id, appointmentId);
  const mapped = await findCalendarEvent(runtime.db, connection.id, appointmentId);
  const times = appointment && eventTimes(appointment);
  try {
    if (!appointment || !times || !wantsEvent(connection, appointment)) {
      if (!mapped) return { status: 'done' };
      const token = await integrationAccessToken(runtime, adapter, connection);
      await deleteGoogleEvent(runtime, token, mapped.external_event_id);
      await deleteCalendarEvent(runtime.db, connection.id, appointmentId);
      return { status: 'done' };
    }
    const token = await integrationAccessToken(runtime, adapter, connection);
    const saved = await upsertGoogleEvent(
      runtime,
      token,
      {
        appointmentId,
        connectionId: connection.id,
        tenantId: connection.tenant_id,
        summary: eventSummary(connection, appointment),
        startLocal: times.start,
        endLocal: times.end,
        timeZone: AGENDA_TIME_ZONE,
      },
      mapped ? { eventId: mapped.external_event_id } : null,
    );
    await saveCalendarEvent(
      runtime.db,
      { connectionId: connection.id, appointmentId, eventId: saved.eventId, etag: saved.etag },
      runtime.now(),
    );
    return { status: 'done' };
  } catch (error) {
    // Ligação que pede novo login: ao conectar de novo, os próximos horários voltam a ir.
    if (error instanceof IntegrationReconnectError)
      return { status: 'ignored', code: 'NEEDS_RECONNECT' };
    throw error;
  }
}

export function googleCalendarSyncHandler(env: Env): IntegrationJobHandler {
  const runtime = integrationRuntime(env);
  return (job) => syncAppointment(runtime, job);
}

/** Ao conectar: os horários dos próximos 60 dias da pessoa (ou de todos) vão para o Google. */
export async function queueUpcomingForCalendar(
  db: D1Database,
  tenantId: string,
  personId: number | null,
  now: number,
) {
  const from = agendaLocalMinute(now);
  const to = agendaLocalMinute(now + CALENDAR_BACKFILL_DAYS * 24 * 60 * 60_000);
  await queueUpcomingCalendarChanges(db, tenantId, personId, from, to);
}

/** Cron de hora: o ocupado de dias que já passaram não serve mais. */
export async function purgeCalendarBusy(db: D1Database, now: number) {
  await purgeExternalBusy(db, addDays(agendaLocalMinute(now).slice(0, 10), -1));
}
