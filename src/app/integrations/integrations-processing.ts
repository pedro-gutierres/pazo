// Liga os avisos recebidos e as chamadas de saída das integrações aos domínios donos dos dados.
// Cada serviço registra aqui, na sua etapa, quem trata cada tipo de aviso e de chamada.
import {
  type IntegrationEventHandler,
  type IntegrationJobHandler,
  type IntegrationWorkOutcome,
  processDueIntegrationEvents,
  processDueIntegrationJobs,
  purgeExpiredOAuthStates,
  purgeFinishedIntegrationEvents,
  purgeFinishedIntegrationJobs,
} from '../../integrations';
import type { Env } from '../../shared/types';
import {
  drainCalendarChanges,
  GOOGLE_SYNC_JOB,
  googleCalendarSyncHandler,
  purgeCalendarBusy,
} from './integrations-calendar';
import { mercadoPagoOrderHandler } from './online-payments';

const EVENT_RETENTION_MS = 30 * 24 * 60 * 60_000;
const JOB_RETENTION_MS = 7 * 24 * 60 * 60_000;

/** Avisos por `<serviço>:<tipo>` (ex.: `mercadopago:order`). */
const EVENT_HANDLERS: Record<string, (env: Env) => IntegrationEventHandler> = {
  'mercadopago:order': mercadoPagoOrderHandler,
};
/** Chamadas de saída pelo tipo, já com o serviço no nome (ex.: `google_calendar.upsert_event`). */
const JOB_HANDLERS: Record<string, (env: Env) => IntegrationJobHandler> = {
  [GOOGLE_SYNC_JOB]: googleCalendarSyncHandler,
};

const unknownKind = (): Promise<IntegrationWorkOutcome> =>
  Promise.resolve({ status: 'ignored', code: 'UNKNOWN_KIND' });

/** Quem trata o aviso; tipo desconhecido encerra como `ignored`, sem nova tentativa. */
export function integrationEventHandler(env: Env): IntegrationEventHandler {
  return (event) =>
    (EVENT_HANDLERS[`${event.provider}:${event.kind}`]?.(env) ?? unknownKind)(event);
}

export function integrationJobHandler(env: Env): IntegrationJobHandler {
  return (job) => (JOB_HANDLERS[job.kind]?.(env) ?? unknownKind)(job);
}

/** Cron de minuto: anota as mudanças da agenda para o Google e retoma avisos e chamadas. */
export async function runIntegrationWork(env: Env, clock: () => number = Date.now) {
  await drainCalendarChanges(env.DB, clock());
  const events = await processDueIntegrationEvents(env.DB, integrationEventHandler(env), clock);
  const jobs = await processDueIntegrationJobs(env.DB, integrationJobHandler(env), clock);
  return { events: events.length, jobs: jobs.length };
}

/** Cron de hora: limpa logins vencidos e o histórico antigo de avisos e chamadas. */
export async function purgeIntegrationWork(db: D1Database, now: number) {
  await purgeExpiredOAuthStates(db, now);
  await purgeFinishedIntegrationEvents(db, now - EVENT_RETENTION_MS);
  await purgeFinishedIntegrationJobs(db, now - JOB_RETENTION_MS);
  await purgeCalendarBusy(db, now);
}
