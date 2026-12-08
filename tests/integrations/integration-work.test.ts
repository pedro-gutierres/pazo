import assert from 'node:assert/strict';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { integrationEventHandler, runIntegrationWork } from '../../src/app/integrations-processing';
import type { Env } from '../../src/shared/types';
import {
  INTEGRATION_MAX_ATTEMPTS,
  INTEGRATION_RETRY_DELAYS_MS,
  IntegrationHttpError,
  processIntegrationEvent,
  processIntegrationJob,
  recordIntegrationEvent,
  requestIntegrationJob,
} from '../../src/integrations';
import { MockD1Database } from '../helpers/d1-mock';

const START = Date.UTC(2026, 11, 8, 12, 0, 0);

function setup(t: TestContext) {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite
    .prepare(`INSERT INTO tenants(id,name,preset_id) VALUES('t1','Pizzaria','orders_menu')`)
    .run();
  const connectionId = Number(
    db.sqlite
      .prepare(`INSERT INTO integration_connections(tenant_id,provider,external_account_id,
        created_at,updated_at) VALUES('t1','mercadopago','vendedor-1',?,?)`)
      .run(START, START).lastInsertRowid,
  );
  let now = START;
  return {
    db,
    d1: db as unknown as D1Database,
    connectionId,
    clock: () => now,
    advance: (ms: number) => {
      now += ms;
    },
    event: (id: number) =>
      db.sqlite.prepare('SELECT * FROM integration_events WHERE id=?').get(id) as Record<
        string,
        number | string | null
      >,
    job: (id: number) =>
      db.sqlite.prepare('SELECT * FROM integration_jobs WHERE id=?').get(id) as Record<
        string,
        number | string | null
      >,
  };
}

const paymentEvent = {
  provider: 'mercadopago' as const,
  externalEventId: 'aviso-1',
  kind: 'payment',
  resourceId: 'pagamento-1',
};

test('Integrações: aviso repetido é gravado uma vez só e tratado uma vez só', async (t) => {
  const ctx = setup(t);
  const first = await recordIntegrationEvent(ctx.d1, paymentEvent, ctx.clock());
  const again = await recordIntegrationEvent(ctx.d1, paymentEvent, ctx.clock());
  assert.equal(first.duplicate, false);
  assert.deepEqual(again, { id: null, duplicate: true });
  assert.equal(ctx.db.sqlite.prepare('SELECT count(*) AS n FROM integration_events').get()?.n, 1);

  let handled = 0;
  const handler = async () => {
    handled++;
    return { status: 'done' as const };
  };
  assert.equal(await processIntegrationEvent(ctx.d1, first.id!, handler, ctx.clock), 'done');
  // O cron e um `waitUntil` atrasado não tratam de novo o que já terminou.
  assert.equal(await processIntegrationEvent(ctx.d1, first.id!, handler, ctx.clock), 'busy');
  assert.deepEqual(await runIntegrationWork({ DB: ctx.d1 } as Env, ctx.clock), {
    events: 0,
    jobs: 0,
  });
  assert.equal(handled, 1);
  assert.equal(ctx.event(first.id!).status, 'done');
  assert.equal(ctx.event(first.id!).finished_at, START);
});

test('Integrações: aviso reservado por um executor não roda em outro ao mesmo tempo', async (t) => {
  const ctx = setup(t);
  const { id } = await recordIntegrationEvent(ctx.d1, paymentEvent, ctx.clock());
  let release!: () => void;
  const slow = processIntegrationEvent(
    ctx.d1,
    id!,
    () => new Promise((resolve) => (release = () => resolve({ status: 'done' }))),
    ctx.clock,
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    await processIntegrationEvent(ctx.d1, id!, async () => ({ status: 'done' }), ctx.clock),
    'busy',
  );
  release();
  assert.equal(await slow, 'done');
  assert.equal(ctx.event(id!).attempts, 1);
});

test('Integrações: falha tenta de novo com espera crescente e desiste no máximo', async (t) => {
  const ctx = setup(t);
  const { id } = await recordIntegrationEvent(ctx.d1, paymentEvent, ctx.clock());
  const failing = async () => {
    throw new IntegrationHttpError('SERVER_ERROR', 503);
  };
  for (let attempt = 1; attempt < INTEGRATION_MAX_ATTEMPTS; attempt++) {
    assert.equal(await processIntegrationEvent(ctx.d1, id!, failing, ctx.clock), 'retry');
    const row = ctx.event(id!);
    assert.equal(row.status, 'pending');
    assert.equal(row.attempts, attempt);
    assert.equal(row.last_error_code, 'HTTP_SERVER_ERROR');
    const delay = INTEGRATION_RETRY_DELAYS_MS[attempt - 1]!;
    assert.equal(row.next_attempt_at, ctx.clock() + delay);
    // Antes da hora, nem o cron nem outro executor pegam o aviso.
    assert.equal(await processIntegrationEvent(ctx.d1, id!, failing, ctx.clock), 'busy');
    ctx.advance(delay);
  }
  assert.equal(await processIntegrationEvent(ctx.d1, id!, failing, ctx.clock), 'failed');
  assert.equal(ctx.event(id!).status, 'failed');
  assert.equal(ctx.event(id!).attempts, INTEGRATION_MAX_ATTEMPTS);
});

test('Integrações: aviso de tipo desconhecido encerra como ignorado sem nova tentativa', async (t) => {
  const ctx = setup(t);
  const { id } = await recordIntegrationEvent(
    ctx.d1,
    { ...paymentEvent, kind: 'merchant_order' },
    ctx.clock(),
  );
  assert.equal(
    await processIntegrationEvent(
      ctx.d1,
      id!,
      integrationEventHandler({ DB: ctx.d1 } as Env),
      ctx.clock,
    ),
    'ignored',
  );
  assert.equal(ctx.event(id!).status, 'ignored');
  assert.equal(ctx.event(id!).last_error_code, 'UNKNOWN_KIND');
});

test('Integrações: cron retoma os avisos vencidos', async (t) => {
  const ctx = setup(t);
  const { id } = await recordIntegrationEvent(ctx.d1, paymentEvent, ctx.clock());
  assert.equal(
    await processIntegrationEvent(
      ctx.d1,
      id!,
      async () => {
        throw new Error('fora do ar');
      },
      ctx.clock,
    ),
    'retry',
  );
  assert.deepEqual(await runIntegrationWork({ DB: ctx.d1 } as Env, ctx.clock), {
    events: 0,
    jobs: 0,
  });
  ctx.advance(INTEGRATION_RETRY_DELAYS_MS[0]);
  assert.deepEqual(await runIntegrationWork({ DB: ctx.d1 } as Env, ctx.clock), {
    events: 1,
    jobs: 0,
  });
  // O pagamento chega sem ligação ao Mercado Pago: o cron encerra como ignorado.
  assert.equal(ctx.event(id!).status, 'ignored');
  assert.equal(ctx.event(id!).last_error_code, 'NO_CONNECTION');
});

test('Integrações: chamada de saída repetida não empilha e roda de novo se pedida durante a execução', async (t) => {
  const ctx = setup(t);
  const job = {
    tenantId: 't1',
    connectionId: ctx.connectionId,
    kind: 'google_calendar.upsert_event',
    subjectRef: 'agendamento-1',
    dedupeKey: 'google_calendar.upsert_event:agendamento-1',
  };
  const id = await requestIntegrationJob(ctx.d1, job, ctx.clock());
  assert.equal(await requestIntegrationJob(ctx.d1, job, ctx.clock()), id);
  assert.equal(ctx.db.sqlite.prepare('SELECT count(*) AS n FROM integration_jobs').get()?.n, 1);

  let runs = 0;
  const outcome = await processIntegrationJob(
    ctx.d1,
    id!,
    async () => {
      runs++;
      // O agendamento mudou enquanto a chamada corria.
      await requestIntegrationJob(ctx.d1, job, ctx.clock());
      return { status: 'done' };
    },
    ctx.clock,
  );
  assert.equal(outcome, 'done');
  assert.equal(ctx.job(id!).status, 'pending', 'volta para a fila para levar a mudança');
  assert.equal(
    await processIntegrationJob(ctx.d1, id!, async () => ({ status: 'done' }), ctx.clock),
    'done',
  );
  assert.equal(ctx.job(id!).status, 'done');
  assert.equal(runs, 1);

  // Depois de terminada, um pedido novo vira outra chamada.
  const next = await requestIntegrationJob(ctx.d1, job, ctx.clock());
  assert.notEqual(next, id);
});
