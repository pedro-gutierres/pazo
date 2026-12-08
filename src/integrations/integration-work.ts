// Tratamento dos avisos recebidos e das chamadas de saída: um executor por vez (reserva com
// prazo), nova tentativa com espera crescente e, no fim, `failed` com log de erro.
import { AppError } from '../shared/errors';
import { logError, logWarn } from '../shared/log';
import {
  claimIntegrationEvent,
  dueIntegrationEventIds,
  finishIntegrationEvent,
  type IntegrationEventRow,
  insertIntegrationEvent,
  type NewIntegrationEvent,
  retryIntegrationEventLater,
} from './integration-events-repo';
import { IntegrationHttpError } from './integration-http';
import {
  claimIntegrationJob,
  dueIntegrationJobIds,
  enqueueIntegrationJob,
  finishIntegrationJob,
  type IntegrationJobRow,
  type NewIntegrationJob,
  retryIntegrationJobLater,
} from './integration-jobs-repo';

/** Esperas entre tentativas (1, 5, 15 e 60 minutos, depois 3 h e 12 h). */
export const INTEGRATION_RETRY_DELAYS_MS = [
  60_000,
  5 * 60_000,
  15 * 60_000,
  60 * 60_000,
  3 * 60 * 60_000,
  12 * 60 * 60_000,
] as const;
/** Tentativas antes de desistir: a primeira mais uma por espera. */
export const INTEGRATION_MAX_ATTEMPTS = INTEGRATION_RETRY_DELAYS_MS.length + 1;
const LEASE_MS = 2 * 60_000;

/** Resultado de um tratamento. `ignored` encerra sem nova tentativa (aviso que não é conosco). */
export type IntegrationWorkOutcome = { status: 'done' } | { status: 'ignored'; code: string };

export type IntegrationEventHandler = (
  event: IntegrationEventRow,
) => Promise<IntegrationWorkOutcome>;
export type IntegrationJobHandler = (job: IntegrationJobRow) => Promise<IntegrationWorkOutcome>;

/** Código curto do erro para o banco e o log (nunca a mensagem, que pode ter dado pessoal). */
export function integrationErrorCode(error: unknown): string {
  if (error instanceof IntegrationHttpError) return `HTTP_${error.code}`;
  if (error instanceof AppError && error.code) return error.code;
  return 'UNEXPECTED_ERROR';
}

function nextAttemptAt(attempts: number, now: number): number | null {
  const delay = INTEGRATION_RETRY_DELAYS_MS[attempts - 1];
  return attempts < INTEGRATION_MAX_ATTEMPTS && delay !== undefined ? now + delay : null;
}

/** Grava o aviso antes de tratar. `duplicate` quando ele já tinha chegado. */
export async function recordIntegrationEvent(
  db: D1Database,
  event: NewIntegrationEvent,
  now: number,
): Promise<{ id: number; duplicate: false } | { id: null; duplicate: true }> {
  const id = await insertIntegrationEvent(db, event, now);
  return id === null ? { id: null, duplicate: true } : { id, duplicate: false };
}

type ClaimResult = 'done' | 'ignored' | 'retry' | 'failed' | 'busy';

async function runClaimed<Row extends { id: number; attempts: number }>(
  row: Row,
  handler: (row: Row) => Promise<IntegrationWorkOutcome>,
  clock: () => number,
  store: {
    finish: (status: 'done' | 'ignored' | 'failed', code: string | null) => Promise<void>;
    retry: (code: string, at: number) => Promise<void>;
  },
  log: Record<string, string | number | null>,
): Promise<ClaimResult> {
  try {
    const outcome = await handler(row);
    if (outcome.status === 'done') {
      await store.finish('done', null);
      return 'done';
    }
    await store.finish('ignored', outcome.code);
    logWarn('INTEGRATION_WORK_IGNORED', { details: { ...log, code: outcome.code } });
    return 'ignored';
  } catch (error) {
    const code = integrationErrorCode(error);
    const at = nextAttemptAt(row.attempts, clock());
    if (at !== null) {
      await store.retry(code, at);
      logWarn('INTEGRATION_WORK_RETRY', {
        attempt: row.attempts,
        details: { ...log, code },
      });
      return 'retry';
    }
    await store.finish('failed', code);
    logError('INTEGRATION_WORK_FAILED', {
      attempt: row.attempts,
      error,
      details: { ...log, code },
    });
    return 'failed';
  }
}

/** Trata um aviso agora (em `waitUntil`). Se outro executor já o reservou, não faz nada. */
export async function processIntegrationEvent(
  db: D1Database,
  id: number,
  handler: IntegrationEventHandler,
  clock: () => number = Date.now,
): Promise<ClaimResult> {
  const now = clock();
  const event = await claimIntegrationEvent(db, id, now, now + LEASE_MS);
  if (!event) return 'busy';
  return runClaimed(
    event,
    handler,
    clock,
    {
      finish: (status, code) => finishIntegrationEvent(db, event.id, status, code, clock()),
      retry: (code, at) => retryIntegrationEventLater(db, event.id, code, at),
    },
    { work: 'event', provider: event.provider, kind: event.kind, event_id: event.id },
  );
}

export async function processDueIntegrationEvents(
  db: D1Database,
  handler: IntegrationEventHandler,
  clock: () => number = Date.now,
) {
  const results: ClaimResult[] = [];
  for (const id of await dueIntegrationEventIds(db, clock())) {
    results.push(await processIntegrationEvent(db, id, handler, clock));
  }
  return results;
}

/** Pede uma chamada de saída. Pedidos repetidos para o mesmo assunto não se acumulam. */
export async function requestIntegrationJob(
  db: D1Database,
  job: NewIntegrationJob,
  now: number,
): Promise<number | null> {
  return (await enqueueIntegrationJob(db, job, now))?.id ?? null;
}

export async function processIntegrationJob(
  db: D1Database,
  id: number,
  handler: IntegrationJobHandler,
  clock: () => number = Date.now,
): Promise<ClaimResult> {
  const now = clock();
  const job = await claimIntegrationJob(db, id, now, now + LEASE_MS);
  if (!job) return 'busy';
  return runClaimed(
    job,
    handler,
    clock,
    {
      finish: (status, code) =>
        finishIntegrationJob(db, job.id, status === 'failed' ? 'failed' : 'done', code, clock()),
      retry: (code, at) => retryIntegrationJobLater(db, job.id, code, at),
    },
    { work: 'job', kind: job.kind, job_id: job.id },
  );
}

export async function processDueIntegrationJobs(
  db: D1Database,
  handler: IntegrationJobHandler,
  clock: () => number = Date.now,
) {
  const results: ClaimResult[] = [];
  for (const id of await dueIntegrationJobIds(db, clock())) {
    results.push(await processIntegrationJob(db, id, handler, clock));
  }
  return results;
}
