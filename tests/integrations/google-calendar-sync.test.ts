import assert from 'node:assert/strict';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { queueUpcomingForCalendar } from '../../src/app/integrations/integrations-calendar';
import { listWorkspaceIntegrations } from '../../src/app/integrations/integrations-connect';
import { runIntegrationWork } from '../../src/app/integrations/integrations-processing';
import { encryptSecret } from '../../src/integrations/integration-crypto';
import type { Env } from '../../src/shared/types';
import { MockD1Database } from '../helpers/d1-mock';
import { seedPersonWithSchedule } from '../helpers/people-fixtures';

const KEY = 'chave-de-teste-com-32-caracteres!!';
const EVENTS = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const NOW = Date.UTC(2030, 0, 6, 12, 0, 0);

type Call = { method: string; url: string; body: Record<string, unknown> | null };

async function setup(t: TestContext, options: { business?: boolean } = {}) {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite.prepare(`INSERT INTO tenants(id,name) VALUES('t','Studio')`).run();
  const bia = seedPersonWithSchedule(db.sqlite, 't', { name: 'Bia' });
  const bruno = seedPersonWithSchedule(db.sqlite, 't', { name: 'Bruno' });
  const env = {
    DB: db as unknown as D1Database,
    TOKEN_ENCRYPTION_KEY: KEY,
    APP_BASE_DOMAIN: 'pazo.test',
    GOOGLE_OAUTH_CLIENT_ID: 'cliente',
    GOOGLE_OAUTH_CLIENT_SECRET: 'segredo',
  } as Env;
  const token = await encryptSecret('ya29.acesso', env);
  const connect = (personId: number | null, status = 'connected') =>
    Number(
      db.sqlite
        .prepare(`INSERT INTO integration_connections(tenant_id,provider,person_id,
          external_account_id,display_label,status,access_token_enc,token_expires_at,created_at,
          updated_at) VALUES('t','google_calendar',?,?,?,?,?,?,1,1)`)
        .run(
          personId,
          `conta-${personId ?? 'geral'}`,
          `conta-${personId ?? 'geral'}`,
          status,
          token,
          NOW + 3_600_000,
        ).lastInsertRowid,
    );
  const biaConnection = connect(bia);
  const brunoConnection = connect(bruno);
  const businessConnection = options.business ? connect(null) : null;

  let respond: (call: Call) => { status?: number; body?: unknown } = () => ({ status: 503 });
  const calls: Call[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const call = {
      method: (init?.method ?? 'GET').toUpperCase(),
      url,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    };
    calls.push(call);
    const answer = respond(call);
    if (answer.status === 204) return new Response(null, { status: 204 });
    return Response.json(answer.body ?? {}, { status: answer.status ?? 200 });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const okEvents = (call: Call) =>
    call.method === 'DELETE'
      ? { status: 204, body: null }
      : { body: { id: (call.body?.id as string) ?? call.url.split('/').pop(), etag: '"1"' } };
  respond = okEvents;

  const book = (
    personId: number,
    name: string,
    at = '2030-01-07 09:00',
    end = '2030-01-07 09:30',
  ) =>
    Number(
      db.sqlite
        .prepare(`INSERT INTO appointments(tenant_id,contact_name,service_name,scheduled_at,ends_at,
          duration,professional_id,professional_name) VALUES('t','Ana','Corte',?,?,'30 min',?,?)`)
        .run(at, end, personId, name).lastInsertRowid,
    );
  const run = async () => {
    calls.length = 0;
    await runIntegrationWork(env, () => NOW);
    return [...calls];
  };
  const mapped = () =>
    db.sqlite
      .prepare('SELECT connection_id,appointment_id FROM integration_calendar_events ORDER BY 1,2')
      .all()
      .map((row) => ({ ...row }));
  return {
    db,
    env,
    bia,
    bruno,
    biaConnection,
    brunoConnection,
    businessConnection,
    book,
    run,
    mapped,
    setRespond: (fn: typeof respond) => {
      respond = fn;
    },
    okEvents,
  };
}

test('agendamento novo vai para o Google da pessoa, com título, horário local e etiqueta', async (t) => {
  const s = await setup(t);
  const id = s.book(s.bia, 'Bia');
  const calls = await s.run();
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.method, 'POST');
  assert.equal(calls[0]!.url, EVENTS);
  assert.deepEqual(calls[0]!.body, {
    id: `pa${s.biaConnection}a${id}`,
    status: 'confirmed',
    summary: 'Corte — Ana',
    description: 'Marcado pelo Pazo.',
    start: { dateTime: '2030-01-07T09:00:00', timeZone: 'America/Sao_Paulo' },
    end: { dateTime: '2030-01-07T09:30:00', timeZone: 'America/Sao_Paulo' },
    extendedProperties: { private: { pazo_appointment: String(id), pazo_tenant: 't' } },
  });
  assert.deepEqual(s.mapped(), [{ connection_id: s.biaConnection, appointment_id: id }]);
  assert.deepEqual(await s.run(), [], 'nada pendente depois');
});

test('na agenda geral do negócio, o título leva quem atende', async (t) => {
  const s = await setup(t, { business: true });
  s.book(s.bruno, 'Bruno');
  const calls = await s.run();
  const summaries = calls.map((call) => call.body?.summary).sort();
  assert.deepEqual(summaries, ['Corte — Ana', 'Corte — Ana (Bruno)']);
});

test('remarcar atualiza; cancelar e apagar tiram do Google', async (t) => {
  const s = await setup(t);
  const id = s.book(s.bia, 'Bia');
  await s.run();
  s.db.sqlite
    .prepare(`UPDATE appointments SET scheduled_at='2030-01-07 10:00',ends_at='2030-01-07 10:30'
      WHERE id=?`)
    .run(id);
  const moved = await s.run();
  assert.deepEqual(
    moved.map((call) => [call.method, call.url]),
    [['PATCH', `${EVENTS}/pa${s.biaConnection}a${id}`]],
  );
  assert.equal((moved[0]!.body!.start as { dateTime: string }).dateTime, '2030-01-07T10:00:00');
  s.db.sqlite.prepare(`UPDATE appointments SET status='canceled' WHERE id=?`).run(id);
  assert.deepEqual(
    (await s.run()).map((call) => call.method),
    ['DELETE'],
  );
  assert.deepEqual(s.mapped(), []);
  const other = s.book(s.bia, 'Bia', '2030-01-08 09:00', '2030-01-08 09:30');
  await s.run();
  s.db.sqlite.prepare('DELETE FROM appointments WHERE id=?').run(other);
  const deleted = await s.run();
  assert.deepEqual(
    deleted.map((call) => [call.method, call.url]),
    [['DELETE', `${EVENTS}/pa${s.biaConnection}a${other}`]],
  );
});

test('trocar quem atende tira da agenda antiga e põe na nova', async (t) => {
  const s = await setup(t);
  const id = s.book(s.bia, 'Bia');
  await s.run();
  s.db.sqlite
    .prepare(`UPDATE appointments SET professional_id=?,professional_name='Bruno' WHERE id=?`)
    .run(s.bruno, id);
  const calls = await s.run();
  assert.deepEqual(calls.map((call) => [call.method, call.url]).sort(), [
    ['DELETE', `${EVENTS}/pa${s.biaConnection}a${id}`],
    ['POST', EVENTS],
  ]);
  assert.deepEqual(s.mapped(), [{ connection_id: s.brunoConnection, appointment_id: id }]);
});

test('Google fora do ar: a chamada fica para depois e acontece quando ele volta', async (t) => {
  const s = await setup(t);
  s.setRespond(() => ({ status: 503 }));
  s.book(s.bia, 'Bia');
  await s.run();
  const job = s.db.sqlite
    .prepare(`SELECT status,attempts,next_attempt_at FROM integration_jobs`)
    .get() as { status: string; attempts: number; next_attempt_at: number };
  assert.equal(job.status, 'pending');
  assert.equal(job.attempts, 1);
  assert.equal(job.next_attempt_at, NOW + 60_000);
  s.setRespond(s.okEvents);
  s.db.sqlite.prepare('UPDATE integration_jobs SET next_attempt_at=0').run();
  const calls = await s.run();
  assert.equal(calls.at(-1)?.method, 'POST');
  assert.equal(s.mapped().length, 1);
});

test('ligação desligada não recebe nada; ao conectar, os próximos horários vão para lá', async (t) => {
  const s = await setup(t);
  s.db.sqlite.prepare(`UPDATE integration_connections SET status='disconnected'`).run();
  s.book(s.bia, 'Bia');
  // Passado e cancelado não vão; daqui a 70 dias também não.
  s.book(s.bia, 'Bia', '2030-01-01 09:00', '2030-01-01 09:30');
  s.book(s.bia, 'Bia', '2030-03-20 09:00', '2030-03-20 09:30');
  assert.deepEqual(await s.run(), []);
  s.db.sqlite
    .prepare(`UPDATE integration_connections SET status='connected' WHERE id=?`)
    .run(s.biaConnection);
  await queueUpcomingForCalendar(s.env.DB, 't', s.bia, NOW);
  const calls = await s.run();
  assert.deepEqual(
    calls.map((call) => (call.body!.start as { dateTime: string }).dateTime),
    ['2030-01-07T09:00:00'],
  );
});

test('o que mudou enquanto a ligação pedia novo login é acertado ao conectar de novo', async (t) => {
  const s = await setup(t);
  const id = s.book(s.bia, 'Bia');
  await s.run();
  assert.equal(s.mapped().length, 1);
  s.db.sqlite
    .prepare(`UPDATE integration_connections SET status='needs_reconnect' WHERE id=?`)
    .run(s.biaConnection);
  s.db.sqlite.prepare(`UPDATE appointments SET status='canceled' WHERE id=?`).run(id);
  await s.run();
  assert.equal(s.mapped().length, 1, 'sem acesso, o evento fica lá');
  s.db.sqlite
    .prepare(`UPDATE integration_connections SET status='connected' WHERE id=?`)
    .run(s.biaConnection);
  await queueUpcomingForCalendar(s.env.DB, 't', s.bia, NOW);
  const calls = await s.run();
  assert.deepEqual(
    calls.map((call) => call.method),
    ['DELETE'],
  );
  assert.deepEqual(s.mapped(), []);
});

test('o painel recebe, no Google, cada pessoa com agenda e a ligação dela', async (t) => {
  const s = await setup(t, { business: true });
  s.db.sqlite
    .prepare(`UPDATE integration_connections SET status='needs_reconnect' WHERE id=?`)
    .run(s.brunoConnection);
  const list = await listWorkspaceIntegrations(s.env.DB, s.env, 't');
  const google = list.find((item) => item.provider === 'google_calendar');
  assert.equal(google?.status, 'connected');
  assert.equal(google?.account, 'conta-geral');
  assert.deepEqual(google?.people, [
    { person_id: s.bia, name: 'Bia', status: 'connected', account: 'conta-' + s.bia },
    { person_id: s.bruno, name: 'Bruno', status: 'needs_reconnect', account: 'conta-' + s.bruno },
  ]);
  assert.equal(
    list.find((item) => item.provider === 'mercadopago'),
    undefined,
  );
});
