import assert from 'node:assert/strict';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { freeSlotsOnDay } from '../../src/agenda';
import {
  refreshCalendarBusy,
  resolveCalendarBusy,
} from '../../src/app/integrations/integrations-calendar';
import { runAttendanceEngine } from '../../src/attendance/engine/engine';
import { findIntegrationConnection, type IntegrationRuntime } from '../../src/integrations';
import { encryptSecret } from '../../src/integrations/integration-crypto';
import type { CalendarBusyPort } from '../../src/shared/calendar-busy-contract';
import type { CatalogItem, Env, ProfessionalRecord } from '../../src/shared/types';
import { MockD1Database } from '../helpers/d1-mock';
import {
  type ExpectedCall,
  fakeIntegrationFetch,
  integrationFixture,
} from '../helpers/integration-fetch';
import { seedPersonWithSchedule } from '../helpers/people-fixtures';
import { tenantAccessFixture } from '../helpers/tenant-access';

const NOW = Date.UTC(2030, 0, 6, 12, 0, 0);
const EVENTS = /^https:\/\/www\.googleapis\.com\/calendar\/v3\/calendars\/primary\/events\?/;
const KEY = 'chave-de-teste-com-32-caracteres!!';
const busyAtTen = {
  status: 200,
  body: {
    items: [
      {
        status: 'confirmed',
        start: { dateTime: '2030-01-07T10:00:00-03:00' },
        end: { dateTime: '2030-01-07T11:00:00-03:00' },
      },
    ],
  },
};

async function setup(t: TestContext, expected: ExpectedCall[], expiresAt = NOW + 3_600_000) {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite.prepare(`INSERT INTO tenants(id,name) VALUES('t','Studio')`).run();
  const personId = seedPersonWithSchedule(db.sqlite, 't', {
    name: 'Bia',
    startHour: '08:00',
    endHour: '12:00',
    breakStart: null,
    breakEnd: null,
  });
  const env = { TOKEN_ENCRYPTION_KEY: KEY } as Env;
  db.sqlite
    .prepare(`INSERT INTO integration_connections(tenant_id,provider,person_id,external_account_id,
      display_label,status,access_token_enc,refresh_token_enc,token_expires_at,created_at,updated_at)
      VALUES('t','google_calendar',?,'108','bia@gmail.com','connected',?,?,?,1,1)`)
    .run(
      personId,
      await encryptSecret('ya29.acesso', env),
      await encryptSecret('1//renovacao', env),
      expiresAt,
    );
  const fake = fakeIntegrationFetch(expected);
  let now = NOW;
  const runtime: IntegrationRuntime = {
    db: db as unknown as D1Database,
    env: {
      TOKEN_ENCRYPTION_KEY: KEY,
      APP_BASE_DOMAIN: 'pazo.test',
      GOOGLE_OAUTH_CLIENT_ID: 'cliente',
      GOOGLE_OAUTH_CLIENT_SECRET: 'segredo',
    },
    fetch: fake.fetch,
    now: () => now,
    sleep: async () => {},
  };
  const professional = db.sqlite
    .prepare(
      `SELECT p.id, p.tenant_id, p.name, s.working_days, s.start_hour, s.end_hour, s.break_start,
        s.break_end, s.color, p.active, p.created_at, s.catalog_scope_json, s.daily_hours_json
       FROM business_people p JOIN agenda_schedules s ON s.person_id=p.id WHERE p.id=?`,
    )
    .get(personId) as unknown as ProfessionalRecord;
  const times = async () =>
    (
      await freeSlotsOnDay(
        db as unknown as D1Database,
        't',
        [{ ...professional }],
        '30 min',
        '2030-01-07',
        '2030-01-01 00:00',
      )
    )[0]?.times;
  return { db, runtime, fake, times, personId, advance: (ms: number) => (now += ms) };
}

test('o ocupado do Google fecha o horário; dentro de 5 minutos não pergunta de novo', async (t) => {
  const s = await setup(t, [{ method: 'GET', url: EVENTS, respond: busyAtTen }]);
  await refreshCalendarBusy(s.runtime, 't', { from: '2030-01-07', to: '2030-01-07', live: false });
  assert.deepEqual(await s.times(), ['08:00', '08:30', '09:00', '09:30', '11:00', '11:30']);
  const asked = new URL(s.fake.calls[0]!.url);
  assert.equal(asked.searchParams.get('timeMin'), '2030-01-07T00:00:00-03:00');
  assert.equal(asked.searchParams.get('timeMax'), '2030-01-08T00:00:00-03:00');
  s.advance(4 * 60_000);
  await refreshCalendarBusy(s.runtime, 't', { from: '2030-01-07', to: '2030-01-07', live: false });
  assert.equal(s.fake.calls.length, 1, 'cache de 5 minutos');
  s.fake.assertDone();
});

test('ao vivo pergunta de novo mesmo com o cache fresco', async (t) => {
  const s = await setup(t, [{ method: 'GET', url: EVENTS, respond: busyAtTen, times: 2 }]);
  await refreshCalendarBusy(s.runtime, 't', { from: '2030-01-07', to: '2030-01-07', live: false });
  await refreshCalendarBusy(s.runtime, 't', { from: '2030-01-07', to: '2030-01-07', live: true });
  assert.equal(s.fake.calls.length, 2);
});

test('janela maior que 15 dias é cortada', async (t) => {
  const s = await setup(t, [{ method: 'GET', url: EVENTS, respond: { status: 200, body: {} } }]);
  await refreshCalendarBusy(s.runtime, 't', { from: '2030-01-07', to: '2030-03-01', live: true });
  assert.equal(
    new URL(s.fake.calls[0]!.url).searchParams.get('timeMax'),
    '2030-01-22T00:00:00-03:00',
  );
});

test('Google fora do ar: os horários saem só com o que o Pazo sabe', async (t) => {
  const s = await setup(t, [{ method: 'GET', url: EVENTS, respond: { status: 503, body: {} } }]);
  await refreshCalendarBusy(s.runtime, 't', { from: '2030-01-07', to: '2030-01-07', live: true });
  assert.equal((await s.times())?.length, 8);
  assert.equal(s.fake.calls.length, 1, 'sem novas tentativas: quem espera é o cliente');
  s.advance(60_000);
  await refreshCalendarBusy(s.runtime, 't', { from: '2030-01-07', to: '2030-01-07', live: false });
  assert.equal(s.fake.calls.length, 1, 'logo depois de falhar, não pergunta de novo');
  s.fake.assertDone();
});

test('ligação sem acesso ou desconectada deixa de fechar horários com o que estava guardado', async (t) => {
  const s = await setup(t, [{ method: 'GET', url: EVENTS, respond: busyAtTen }]);
  await refreshCalendarBusy(s.runtime, 't', { from: '2030-01-07', to: '2030-01-07', live: false });
  assert.equal((await s.times())?.length, 6);
  for (const status of ['needs_reconnect', 'disconnected']) {
    s.db.sqlite.prepare('UPDATE integration_connections SET status=?').run(status);
    assert.equal((await s.times())?.length, 8, status);
  }
});

test('acesso recusado pelo Google: a ligação pede novo login e a agenda segue', async (t) => {
  const s = await setup(
    t,
    [
      {
        method: 'POST',
        url: 'https://oauth2.googleapis.com/token',
        respond: integrationFixture('google_calendar', 'invalid-grant'),
      },
    ],
    NOW - 1,
  );
  await refreshCalendarBusy(s.runtime, 't', { from: '2030-01-07', to: '2030-01-07', live: true });
  const connection = await findIntegrationConnection(
    s.runtime.db,
    't',
    'google_calendar',
    s.personId,
  );
  assert.equal(connection?.status, 'needs_reconnect');
  assert.equal((await s.times())?.length, 8);
  s.fake.assertDone();
});

test('sem Google configurado ou sem ligação, a IA não recebe a porta', async (t) => {
  const s = await setup(t, []);
  const env = { DB: s.runtime.db, TOKEN_ENCRYPTION_KEY: KEY } as Env;
  assert.equal(await resolveCalendarBusy(env, { id: 't' }), undefined);
  const configured = { ...env, GOOGLE_OAUTH_CLIENT_ID: 'c', GOOGLE_OAUTH_CLIENT_SECRET: 's' };
  assert.ok(await resolveCalendarBusy(configured, { id: 't' }));
  s.db.sqlite.prepare(`UPDATE integration_connections SET status='disconnected'`).run();
  assert.equal(await resolveCalendarBusy(configured, { id: 't' }), undefined);
});

test('a IA confere o Google antes de mostrar horários e, ao vivo, antes de marcar', async (t) => {
  const s = await setup(t, []);
  const order: string[] = [];
  const port: CalendarBusyPort = {
    refresh: async (input) => {
      order.push(`refresh ${input.from}..${input.to} ${input.live ? 'ao vivo' : 'cache'}`);
    },
  };
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    if (calls === 1)
      return Response.json({
        stop_reason: 'tool_use',
        content: [
          {
            type: 'tool_use',
            id: 'c1',
            name: 'consultar_horarios',
            input: { date: '2030-01-07', service_id: 'corte' },
          },
        ],
      });
    if (calls === 2)
      return Response.json({
        stop_reason: 'tool_use',
        content: [
          {
            type: 'tool_use',
            id: 'c2',
            name: 'agendar_horario',
            input: {
              service_id: 'corte',
              scheduled_at: '2030-01-07 08:00',
              customer_name: 'Ana',
              professional_id: s.personId,
            },
          },
        ],
      });
    return Response.json({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'Marcado!' }],
    });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const catalog = [
    {
      id: 'corte',
      name: 'Corte',
      kind: 'service',
      vertical: 'agenda',
      duration: '30 min',
      available: true,
      checked: true,
      pricing: 'paid',
      price_cents: 5000,
      currency: 'BRL',
      price: 'R$ 50,00',
      modality: 'presencial',
    },
  ] as unknown as CatalogItem[];
  await runAttendanceEngine({
    env: {
      ANTHROPIC_API_KEY: 'test-key',
      CLAUDE_MODEL: 'mock',
      DB: s.runtime.db,
    } as Env,
    tenantId: 't',
    conversationId: 'conv-1',
    mode: 'production',
    channel: 'whatsapp',
    config: { business_name: 'Studio' },
    catalog,
    rule: null,
    modules: { agenda: true, crm: false, followup: false, tracking: false, health: false },
    allowCatalogActions: true,
    canBookCatalog: true,
    calendarBusy: port,
    history: [{ role: 'user', content: 'Tem horário segunda?' }],
    runtime: {
      proposeMeeting: async () => ({ ok: false, message: '' }),
      bookAppointment: async () => {
        order.push('agendar');
        return { ok: true, scheduledAt: '2030-01-07 08:00', message: 'ok' };
      },
      confirmAppointment: async () => ({ ok: false, message: '' }),
      recordProductRequest: async () => {},
    },
  });
  assert.deepEqual(order, [
    'refresh 2030-01-07..2030-01-07 cache',
    'refresh 2030-01-07..2030-01-07 ao vivo',
    'agendar',
  ]);
});

test('no painel, marcar em cima de um compromisso do Google é recusado na hora', async (t) => {
  const { db, env, owner } = await tenantAccessFixture(t);
  Object.assign(env, {
    TOKEN_ENCRYPTION_KEY: KEY,
    GOOGLE_OAUTH_CLIENT_ID: 'cliente',
    GOOGLE_OAUTH_CLIENT_SECRET: 'segredo',
  });
  db.sqlite
    .prepare(`INSERT INTO integration_connections(tenant_id,provider,person_id,external_account_id,
      status,access_token_enc,token_expires_at,created_at,updated_at)
      VALUES(?,'google_calendar',?,'108','connected',?,?,1,1)`)
    .run(
      owner.id,
      owner.professionalId,
      await encryptSecret('ya29.acesso', env),
      Date.now() + 3_600_000,
    );
  const original = globalThis.fetch;
  const asked: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    asked.push(url);
    return Response.json({
      items: [
        {
          status: 'confirmed',
          start: { dateTime: '2030-01-07T09:00:00-03:00' },
          end: { dateTime: '2030-01-07T10:00:00-03:00' },
        },
      ],
    });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const conflict = await owner.call(
    'GET',
    `/api/appointments/conflict?date=2030-01-07&time=09:30&serviceId=${owner.serviceId}&professionalId=${owner.professionalId}`,
  );
  assert.deepEqual(await conflict.json(), {
    conflict: true,
    reason: 'Horário ocupado na agenda do Google.',
  });
  const created = await owner.call('POST', '/api/appointments', {
    contactName: 'Pessoa',
    serviceId: owner.serviceId,
    scheduledAt: '2030-01-07 09:00',
    professionalId: owner.professionalId,
  });
  assert.equal(created.status, 409);
  assert.equal(
    ((await created.json()) as { error: string }).error,
    'Horário ocupado na agenda do Google.',
  );
  assert.equal(asked.length, 2, 'a checagem usa o que leu; marcar lê de novo, ao vivo');
  assert.ok(asked.every((url) => url.startsWith('https://www.googleapis.com/calendar/v3/')));
});
