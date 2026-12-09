import assert from 'node:assert/strict';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  deleteGoogleEvent,
  GOOGLE_CALENDAR_SCOPES,
  googleCalendarOAuthAdapter,
  type IntegrationRuntime,
  listGoogleBusy,
  OAuthConnectRefused,
  receiveIntegrationOAuthCallback,
  startIntegrationOAuth,
  upsertGoogleEvent,
} from '../../src/integrations';
import { MockD1Database } from '../helpers/d1-mock';
import {
  type ExpectedCall,
  fakeIntegrationFetch,
  integrationFixture,
} from '../helpers/integration-fetch';

const NOW = Date.UTC(2030, 0, 6, 12, 0, 0);
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const EVENTS = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

function runtime(t: TestContext, expected: ExpectedCall[]) {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(path.resolve('migrations'));
  const fake = fakeIntegrationFetch(expected);
  const rt: IntegrationRuntime = {
    db: db as unknown as D1Database,
    env: {
      TOKEN_ENCRYPTION_KEY: 'chave-de-teste-com-32-caracteres!!',
      APP_BASE_DOMAIN: 'pazo.test',
      GOOGLE_OAUTH_CLIENT_ID: 'cliente.apps.googleusercontent.com',
      GOOGLE_OAUTH_CLIENT_SECRET: 'segredo-de-teste',
    },
    fetch: fake.fetch,
    now: () => NOW,
    sleep: async () => {},
  };
  return { rt, fake };
}

test('só aparece com as duas variáveis do Google', () => {
  assert.equal(googleCalendarOAuthAdapter.isConfigured({} as never), false);
  assert.equal(
    googleCalendarOAuthAdapter.isConfigured({
      GOOGLE_OAUTH_CLIENT_ID: 'a',
      GOOGLE_OAUTH_CLIENT_SECRET: 'b',
    } as never),
    true,
  );
});

test('o login pede só a agenda, com acesso contínuo e PKCE', (t) => {
  const { rt } = runtime(t, []);
  const url = new URL(
    googleCalendarOAuthAdapter.authorizeUrl(rt.env, {
      state: 'estado',
      codeChallenge: 'desafio',
      redirectUri: 'https://pazo.test/integrations/google_calendar/callback',
    }),
  );
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(
    url.searchParams.get('scope'),
    'openid email https://www.googleapis.com/auth/calendar.events.owned',
  );
  assert.equal(GOOGLE_CALENDAR_SCOPES, url.searchParams.get('scope'));
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('prompt'), 'consent');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('code_challenge'), 'desafio');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('state'), 'estado');
});

test('a troca do código guarda a conta pelo id do Google e mostra o e-mail', async (t) => {
  const { rt, fake } = runtime(t, [
    {
      method: 'POST',
      url: TOKEN_URL,
      respond: (request) => {
        const form = new URLSearchParams(request.body ?? '');
        assert.equal(form.get('grant_type'), 'authorization_code');
        assert.equal(form.get('code_verifier'), 'verificador');
        assert.equal(form.get('client_secret'), 'segredo-de-teste');
        return integrationFixture('google_calendar', 'token');
      },
    },
  ]);
  const result = await googleCalendarOAuthAdapter.exchangeCode(rt, {
    code: 'codigo',
    codeVerifier: 'verificador',
    redirectUri: 'https://pazo.test/integrations/google_calendar/callback',
  });
  assert.deepEqual(result.account, {
    externalAccountId: '108123456789012345678',
    displayLabel: 'bruno.studio@gmail.com',
  });
  assert.equal(result.tokens.refreshToken, '1//renovacao-falsa');
  assert.equal(result.tokens.expiresAt, NOW + 3599 * 1000);
  fake.assertDone();
});

test('sem a permissão da agenda marcada, a conexão é recusada com aviso próprio', async (t) => {
  const { rt } = runtime(t, [
    {
      method: 'POST',
      url: TOKEN_URL,
      respond: integrationFixture('google_calendar', 'token-no-calendar'),
    },
  ]);
  await assert.rejects(
    googleCalendarOAuthAdapter.exchangeCode(rt, {
      code: 'codigo',
      codeVerifier: 'verificador',
      redirectUri: 'https://pazo.test/integrations/google_calendar/callback',
    }),
    (error) => error instanceof OAuthConnectRefused && error.result === 'missing_permission',
  );
});

test('renovação sem refresh token novo e recusa definitiva', async (t) => {
  const { rt } = runtime(t, [
    {
      method: 'POST',
      url: TOKEN_URL,
      respond: integrationFixture('google_calendar', 'token-refreshed'),
    },
    {
      method: 'POST',
      url: TOKEN_URL,
      respond: integrationFixture('google_calendar', 'invalid-grant'),
    },
  ]);
  const renewed = await googleCalendarOAuthAdapter.refreshTokens(rt, '1//renovacao-falsa');
  assert.equal(renewed.kind, 'renewed');
  if (renewed.kind === 'renewed') {
    assert.equal(renewed.tokens.accessToken, 'ya29.acesso-novo');
    assert.equal(renewed.tokens.refreshToken, null);
  }
  assert.deepEqual(await googleCalendarOAuthAdapter.refreshTokens(rt, 'x'), { kind: 'revoked' });
});

test('desconectar revoga no Google', async (t) => {
  const { rt, fake } = runtime(t, [
    { method: 'POST', url: 'https://oauth2.googleapis.com/revoke', respond: { status: 200 } },
  ]);
  await googleCalendarOAuthAdapter.revokeToken?.(rt, '1//renovacao-falsa');
  fake.assertDone();
  assert.equal(new URLSearchParams(fake.calls[0]!.body ?? '').get('token'), '1//renovacao-falsa');
});

test('o ocupado vem só com horários: nada de título, e sem os eventos do Pazo deste negócio', async (t) => {
  const { rt, fake } = runtime(t, [
    {
      method: 'GET',
      url: /\/events\?(?!.*pageToken)/,
      respond: integrationFixture('google_calendar', 'events-page-1'),
    },
    {
      method: 'GET',
      url: /pageToken=pagina-2/,
      respond: integrationFixture('google_calendar', 'events-page-2'),
    },
  ]);
  const busy = await listGoogleBusy(rt, 'ya29.acesso', {
    timeMin: '2030-01-07T00:00:00-03:00',
    timeMax: '2030-01-10T00:00:00-03:00',
    tenantId: 't1',
  });
  assert.deepEqual(busy, [
    { kind: 'time', start: '2030-01-07T10:00:00-03:00', end: '2030-01-07T11:00:00-03:00' },
    // Horário marcado pelo Pazo de outro negócio na mesma conta ocupa como qualquer outro.
    { kind: 'time', start: '2030-01-09T15:00:00-03:00', end: '2030-01-09T16:00:00-03:00' },
    { kind: 'day', start: '2030-01-08', end: '2030-01-09' },
    { kind: 'time', start: '2030-01-07T20:00:00Z', end: '2030-01-07T21:00:00Z' },
  ]);
  const first = new URL(fake.calls[0]!.url);
  assert.equal(first.origin + first.pathname, EVENTS);
  assert.equal(
    first.searchParams.get('fields'),
    'items(id,status,transparency,start,end,extendedProperties/private),nextPageToken',
  );
  assert.equal(first.searchParams.get('singleEvents'), 'true');
  assert.equal(first.searchParams.get('timeMin'), '2030-01-07T00:00:00-03:00');
  assert.equal(fake.calls[0]!.headers.authorization, 'Bearer ya29.acesso');
  fake.assertDone();
});

const EVENT = {
  appointmentId: 41,
  connectionId: 3,
  tenantId: 't1',
  summary: 'Corte — Ana',
  startLocal: '2030-01-07 09:00',
  endLocal: '2030-01-07 09:30',
  timeZone: 'America/Sao_Paulo',
};

test('evento novo nasce com id fixo, horário local e a etiqueta do Pazo', async (t) => {
  const { rt, fake } = runtime(t, [
    { method: 'POST', url: EVENTS, respond: integrationFixture('google_calendar', 'event-saved') },
  ]);
  const saved = await upsertGoogleEvent(rt, 'ya29.acesso', EVENT, null);
  assert.deepEqual(saved, { eventId: 'pa3a41', etag: '"3181161784712000"' });
  assert.deepEqual(JSON.parse(fake.calls[0]!.body ?? '{}'), {
    id: 'pa3a41',
    status: 'confirmed',
    summary: 'Corte — Ana',
    description: 'Marcado pelo Pazo.',
    start: { dateTime: '2030-01-07T09:00:00', timeZone: 'America/Sao_Paulo' },
    end: { dateTime: '2030-01-07T09:30:00', timeZone: 'America/Sao_Paulo' },
    extendedProperties: { private: { pazo_appointment: '41', pazo_tenant: 't1' } },
  });
});

test('evento que já existe é atualizado; se sumiu do Google, nasce de novo', async (t) => {
  const { rt, fake } = runtime(t, [
    { method: 'PATCH', url: `${EVENTS}/pa3a41`, respond: { status: 404, body: {} } },
    { method: 'POST', url: EVENTS, respond: { status: 409, body: {} } },
    {
      method: 'PATCH',
      url: `${EVENTS}/pa3a41`,
      respond: integrationFixture('google_calendar', 'event-saved'),
    },
  ]);
  const saved = await upsertGoogleEvent(rt, 'ya29.acesso', EVENT, { eventId: 'pa3a41' });
  assert.equal(saved.eventId, 'pa3a41');
  assert.deepEqual(
    fake.calls.map((call) => call.method),
    ['PATCH', 'POST', 'PATCH'],
  );
  fake.assertDone();
});

test('apagar evento que já não existe conta como feito', async (t) => {
  const { rt, fake } = runtime(t, [
    { method: 'DELETE', url: `${EVENTS}/pa3a41`, respond: { status: 410, body: {} } },
  ]);
  await deleteGoogleEvent(rt, 'ya29.acesso', 'pa3a41');
  fake.assertDone();
});

test('sem a permissão da agenda, o login volta ao painel com o aviso próprio', async (t) => {
  const { rt } = runtime(t, [
    {
      method: 'POST',
      url: TOKEN_URL,
      respond: integrationFixture('google_calendar', 'token-no-calendar'),
    },
  ]);
  const db = rt.db as unknown as MockD1Database;
  db.sqlite.prepare(`INSERT INTO tenants(id,name) VALUES('t1','Studio')`).run();
  db.sqlite
    .prepare(
      `INSERT INTO users(id,tenant_id,email,password_hash,name,role) VALUES(1,'t1','dono@pazo.test','h','Dono','user')`,
    )
    .run();
  const login = new URL(
    await startIntegrationOAuth(rt, googleCalendarOAuthAdapter, {
      tenantId: 't1',
      userId: 1,
      personId: null,
      mainOrigin: 'https://pazo.test',
      finishOrigin: 'https://equipe.pazo.test',
      returnTo: '/dono/dashboard#conexoes',
    }),
  );
  const back = await receiveIntegrationOAuthCallback(rt, googleCalendarOAuthAdapter, {
    mainOrigin: 'https://pazo.test',
    state: login.searchParams.get('state')!,
    code: 'codigo',
    error: null,
  });
  assert.equal(back.kind, 'redirect');
  const url = new URL((back as { url: string }).url);
  assert.equal(url.origin, 'https://equipe.pazo.test');
  assert.equal(url.searchParams.get('integration_result'), 'missing_permission');
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM integration_connections').get()?.n, 0);
});
