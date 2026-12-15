import assert from 'node:assert/strict';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  disconnectIntegration,
  finishIntegrationConnect,
  startIntegrationConnect,
} from '../../src/app/integrations/integrations-connect';
import {
  disconnectIntegrationConnection,
  findIntegrationConnection,
  integrationAccessToken,
  IntegrationReconnectError,
  type IntegrationRuntime,
  OAUTH_STATE_TTL_MS,
  receiveIntegrationOAuthCallback,
  verifyHmacSha256Hex,
  hmacSha256Hex,
} from '../../src/integrations';
import { MockD1Database } from '../helpers/d1-mock';
import {
  type ExpectedCall,
  fakeIntegrationFetch,
  integrationFixture,
} from '../helpers/integration-fetch';
import { TEST_AUTH, testOAuthAdapter } from '../helpers/integration-test-adapter';

const MAIN = 'https://pazo.test';
const TEAM = 'https://equipe.pazo.test';
const START = Date.UTC(2026, 11, 8, 12, 0, 0);
const TEAM_PORTAL = {
  kind: 'team' as const,
  baseDomain: 'pazo.test',
  team: {
    id: 'team-1',
    owner_user_id: 1,
    name: 'Equipe',
    slug: 'equipe',
    created_at: '',
    updated_at: '',
  },
};

function setup(t: TestContext, expected: ExpectedCall[] = []) {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite
    .prepare(`INSERT INTO tenants(id,name,preset_id) VALUES('t1','Salão','agenda_services')`)
    .run();
  const user = (email: string) =>
    Number(
      db.sqlite
        .prepare(
          `INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES('t1',?,'h',?,'user')`,
        )
        .run(email, email).lastInsertRowid,
    );
  const ownerId = user('dono@pazo.test');
  const memberId = user('ana@pazo.test');
  db.sqlite.prepare('UPDATE tenants SET owner_user_id=? WHERE id=?').run(ownerId, 't1');
  db.sqlite.exec(`
    INSERT INTO account_teams(id,owner_user_id,name,slug) VALUES ('team-1',${ownerId},'Equipe','equipe');
    INSERT INTO team_members(id,team_id,user_id,role,all_workspaces) VALUES ('tm-1','team-1',${memberId},'member',0);
    INSERT INTO team_member_workspaces(team_member_id,workspace_id) VALUES ('tm-1','t1');`);
  const personId = Number(
    db.sqlite
      .prepare(`INSERT INTO business_people(tenant_id,name,user_id) VALUES('t1','Ana',?)`)
      .run(memberId).lastInsertRowid,
  );
  const fake = fakeIntegrationFetch(expected);
  let now = START;
  const runtime: IntegrationRuntime = {
    db: db as unknown as D1Database,
    env: { TOKEN_ENCRYPTION_KEY: 'chave-de-teste-com-32-caracteres!!' },
    fetch: fake.fetch,
    now: () => now,
    sleep: async () => {},
  };
  return {
    db,
    runtime,
    fake,
    ownerId,
    memberId,
    personId,
    advance: (ms: number) => {
      now += ms;
    },
    manager: { tenant: { id: 't1' }, canManageWorkspace: true },
    member: { tenant: { id: 't1' }, canManageWorkspace: false },
  };
}

const tokenCall = (fixture: string, times?: number): ExpectedCall => ({
  method: 'POST',
  url: `${TEST_AUTH}/token`,
  respond: integrationFixture('test-provider', fixture),
  times,
});

function allText(db: MockD1Database) {
  const rows = [
    ...db.sqlite.prepare('SELECT * FROM oauth_states').all(),
    ...db.sqlite.prepare('SELECT * FROM integration_connections').all(),
  ];
  return JSON.stringify(rows);
}

async function startAsMember(ctx: ReturnType<typeof setup>, personId: number | null) {
  const loginUrl = await startIntegrationConnect(ctx.runtime, testOAuthAdapter, {
    workspace: personId === null ? ctx.manager : ctx.member,
    userId: personId === null ? ctx.ownerId : ctx.memberId,
    personId,
    mainOrigin: MAIN,
    finishOrigin: TEAM,
    returnTo: '/ana/salao#conexoes',
  });
  return new URL(loginUrl);
}

test('Integrações: login em duas pernas grava a ligação só com a mesma pessoa e tokens criptografados', async (t) => {
  const ctx = setup(t, [tokenCall('token')]);
  const login = await startAsMember(ctx, ctx.personId);
  const state = login.searchParams.get('state')!;
  assert.equal(
    login.searchParams.get('redirect_uri'),
    `${MAIN}/integrations/google_calendar/callback`,
  );
  assert.equal(login.searchParams.get('code_challenge_method'), 'S256');
  assert.match(login.searchParams.get('code_challenge')!, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(!allText(ctx.db).includes(state), 'o state em si nunca vai para o banco');

  const back = await receiveIntegrationOAuthCallback(ctx.runtime, testOAuthAdapter, {
    mainOrigin: MAIN,
    state,
    code: 'codigo-1',
    error: null,
  });
  assert.equal(back.kind, 'redirect');
  const finish = new URL((back as { url: string }).url);
  assert.equal(finish.origin, TEAM);
  assert.equal(finish.pathname, '/integrations/google_calendar/finish');
  const exchange = new URLSearchParams(ctx.fake.calls[0]!.body!);
  assert.match(exchange.get('code_verifier')!, /^[A-Za-z0-9_-]{64}$/);
  assert.ok(!allText(ctx.db).includes('test-access-1'), 'token pendente só criptografado');

  // A segunda chegada do mesmo retorno não troca o código de novo.
  const replay = await receiveIntegrationOAuthCallback(ctx.runtime, testOAuthAdapter, {
    mainOrigin: MAIN,
    state,
    code: 'codigo-1',
    error: null,
  });
  assert.deepEqual(replay, { kind: 'invalid' });

  // Outra pessoa com o link de finish não grava nada.
  assert.equal(
    await finishIntegrationConnect(ctx.runtime, 'google_calendar', {
      state,
      userId: ctx.ownerId,
      portal: { kind: 'main', baseDomain: 'pazo.test' },
    }),
    null,
  );

  // Um horário já marcado com a Ana antes de ela conectar.
  const upcoming = Number(
    ctx.db.sqlite
      .prepare(`INSERT INTO appointments(tenant_id,contact_name,scheduled_at,ends_at,professional_id)
        VALUES('t1','Bea','2026-12-10 09:00','2026-12-10 09:30',?)`)
      .run(ctx.personId).lastInsertRowid,
  );
  const done = await finishIntegrationConnect(ctx.runtime, 'google_calendar', {
    state,
    userId: ctx.memberId,
    portal: TEAM_PORTAL,
  });
  const doneUrl = new URL(done!);
  assert.deepEqual(
    ctx.db.sqlite
      .prepare('SELECT appointment_id FROM agenda_calendar_changes')
      .all()
      .map((row) => row.appointment_id),
    [upcoming],
    'ao conectar o Google, os próximos horários da pessoa vão para lá',
  );
  assert.equal(doneUrl.origin + doneUrl.pathname + doneUrl.hash, `${TEAM}/ana/salao#conexoes`);
  assert.equal(doneUrl.searchParams.get('integration_result'), 'connected');

  const connection = await findIntegrationConnection(
    ctx.runtime.db,
    't1',
    'google_calendar',
    ctx.personId,
  );
  assert.equal(connection?.status, 'connected');
  assert.equal(connection?.external_account_id, 'conta-teste-1');
  assert.equal(connection?.connected_by, ctx.memberId);
  assert.match(connection!.access_token_enc!, /^enc:v1:/);
  assert.match(connection!.refresh_token_enc!, /^enc:v1:/);
  assert.equal(connection?.token_expires_at, START + 3_600_000);
  assert.ok(!allText(ctx.db).includes('test-refresh-1'));
  const stateRow = ctx.db.sqlite.prepare('SELECT * FROM oauth_states').get() as Record<
    string,
    unknown
  >;
  assert.equal(stateRow.pending_tokens_enc, null, 'token pendente apagado depois de virar ligação');
  assert.ok(stateRow.consumed_at);

  // O mesmo state não serve duas vezes.
  assert.equal(
    await finishIntegrationConnect(ctx.runtime, 'google_calendar', {
      state,
      userId: ctx.memberId,
      portal: { kind: 'main', baseDomain: 'pazo.test' },
    }),
    null,
  );
  ctx.fake.assertDone();
});

test('Integrações: recusa no serviço, state vencido e state inválido não gravam ligação', async (t) => {
  const ctx = setup(t);
  const canceled = await startAsMember(ctx, null);
  const result = await receiveIntegrationOAuthCallback(ctx.runtime, testOAuthAdapter, {
    mainOrigin: MAIN,
    state: canceled.searchParams.get('state')!,
    code: null,
    error: 'access_denied',
  });
  assert.equal(result.kind, 'redirect');
  assert.equal(
    new URL((result as { url: string }).url).searchParams.get('integration_result'),
    'canceled',
  );

  const expired = await startAsMember(ctx, null);
  ctx.advance(OAUTH_STATE_TTL_MS + 1);
  assert.deepEqual(
    await receiveIntegrationOAuthCallback(ctx.runtime, testOAuthAdapter, {
      mainOrigin: MAIN,
      state: expired.searchParams.get('state')!,
      code: 'codigo',
      error: null,
    }),
    { kind: 'invalid' },
  );
  for (const state of ['', 'curto', '../../etc', 'x'.repeat(200)]) {
    assert.deepEqual(
      await receiveIntegrationOAuthCallback(ctx.runtime, testOAuthAdapter, {
        mainOrigin: MAIN,
        state,
        code: 'codigo',
        error: null,
      }),
      { kind: 'invalid' },
    );
  }
  assert.equal(
    ctx.db.sqlite.prepare('SELECT count(*) AS n FROM integration_connections').get()?.n,
    0,
  );
  ctx.fake.assertDone();
});

test('Integrações: troca do código que falha volta ao painel com erro e queima o state', async (t) => {
  const ctx = setup(t, [
    {
      method: 'POST',
      url: `${TEST_AUTH}/token`,
      respond: { status: 400, body: { error: 'invalid_grant' } },
    },
  ]);
  const login = await startAsMember(ctx, null);
  const result = await receiveIntegrationOAuthCallback(ctx.runtime, testOAuthAdapter, {
    mainOrigin: MAIN,
    state: login.searchParams.get('state')!,
    code: 'codigo',
    error: null,
  });
  assert.equal(
    new URL((result as { url: string }).url).searchParams.get('integration_result'),
    'failed',
  );
  const row = ctx.db.sqlite.prepare('SELECT consumed_at FROM oauth_states').get();
  assert.ok(row?.consumed_at);
  ctx.fake.assertDone();
});

test('Integrações: só quem cuida do negócio liga o negócio; a pessoa liga a própria agenda', async (t) => {
  const ctx = setup(t);
  const params = { mainOrigin: MAIN, finishOrigin: TEAM, returnTo: '/' };
  await assert.rejects(
    startIntegrationConnect(ctx.runtime, testOAuthAdapter, {
      ...params,
      workspace: ctx.member,
      userId: ctx.memberId,
      personId: null,
    }),
    { code: 'ACCESS_DENIED' },
  );
  const other = Number(
    ctx.db.sqlite.prepare(`INSERT INTO business_people(tenant_id,name) VALUES('t1','Bia')`).run()
      .lastInsertRowid,
  );
  await assert.rejects(
    startIntegrationConnect(ctx.runtime, testOAuthAdapter, {
      ...params,
      workspace: ctx.member,
      userId: ctx.memberId,
      personId: other,
    }),
    { code: 'ACCESS_DENIED' },
  );
  await assert.rejects(
    startIntegrationConnect(ctx.runtime, testOAuthAdapter, {
      ...params,
      workspace: ctx.manager,
      userId: ctx.ownerId,
      personId: 9999,
    }),
    { code: 'PERSON_NOT_FOUND' },
  );
  await assert.rejects(
    startIntegrationConnect(
      ctx.runtime,
      { ...testOAuthAdapter, provider: 'mercadopago' },
      { ...params, workspace: ctx.manager, userId: ctx.ownerId, personId: ctx.personId },
    ),
    { code: 'PERSON_NOT_ALLOWED' },
  );
  // Quem cuida do negócio liga a agenda de qualquer pessoa; a própria pessoa liga a dela.
  await startIntegrationConnect(ctx.runtime, testOAuthAdapter, {
    ...params,
    workspace: ctx.manager,
    userId: ctx.ownerId,
    personId: other,
  });
  await startIntegrationConnect(ctx.runtime, testOAuthAdapter, {
    ...params,
    workspace: ctx.member,
    userId: ctx.memberId,
    personId: ctx.personId,
  });
  // Endereço de volta nunca sai do Pazo.
  const login = await startIntegrationConnect(ctx.runtime, testOAuthAdapter, {
    ...params,
    returnTo: '//evil.test/x',
    workspace: ctx.manager,
    userId: ctx.ownerId,
    personId: null,
  });
  const row = ctx.db.sqlite
    .prepare('SELECT return_to FROM oauth_states WHERE person_id IS NULL')
    .get();
  assert.equal(row?.return_to, '/');
  assert.ok(new URL(login).searchParams.get('state'));
});

async function connected(ctx: ReturnType<typeof setup>) {
  const login = await startAsMember(ctx, null);
  const state = login.searchParams.get('state')!;
  await receiveIntegrationOAuthCallback(ctx.runtime, testOAuthAdapter, {
    mainOrigin: MAIN,
    state,
    code: 'codigo',
    error: null,
  });
  await finishIntegrationConnect(ctx.runtime, 'google_calendar', {
    state,
    userId: ctx.ownerId,
    portal: { kind: 'main', baseDomain: 'pazo.test' },
  });
  return (await findIntegrationConnection(ctx.runtime.db, 't1', 'google_calendar', null))!;
}

test('Integrações: token perto de vencer é renovado e trocado sem corrida', async (t) => {
  const ctx = setup(t, [tokenCall('token'), tokenCall('token-refreshed')]);
  const first = await connected(ctx);
  assert.equal(await integrationAccessToken(ctx.runtime, testOAuthAdapter, first), 'test-access-1');
  assert.equal(ctx.fake.calls.length, 1, 'token válido não renova');

  ctx.advance(3_600_000 - 60_000);
  const stale = (await findIntegrationConnection(ctx.runtime.db, 't1', 'google_calendar', null))!;
  assert.equal(await integrationAccessToken(ctx.runtime, testOAuthAdapter, stale), 'test-access-2');
  const renewed = (await findIntegrationConnection(ctx.runtime.db, 't1', 'google_calendar', null))!;
  assert.equal(renewed.token_version, stale.token_version + 1);
  assert.equal(renewed.token_expires_at, START + 3_600_000 - 60_000 + 3_600_000);

  // Outro executor ainda com a leitura antiga: o serviço recusa o refresh token já trocado,
  // e ele usa o token renovado em vez de pedir um novo login.
  ctx.fake.calls.length = 0;
  const loser = fakeIntegrationFetch([tokenCall('invalid-grant')]);
  const loserRuntime = { ...ctx.runtime, fetch: loser.fetch };
  assert.equal(
    await integrationAccessToken(loserRuntime, testOAuthAdapter, stale),
    'test-access-2',
  );
  const after = (await findIntegrationConnection(ctx.runtime.db, 't1', 'google_calendar', null))!;
  assert.equal(after.status, 'connected');
  assert.equal(after.token_version, renewed.token_version);
  loser.assertDone();
  ctx.fake.assertDone();
});

test('Integrações: refresh token recusado pede um novo login e apaga os tokens', async (t) => {
  const ctx = setup(t, [tokenCall('token'), tokenCall('invalid-grant')]);
  const connection = await connected(ctx);
  ctx.advance(3_600_000);
  await assert.rejects(
    integrationAccessToken(ctx.runtime, testOAuthAdapter, connection),
    (error) => error instanceof IntegrationReconnectError,
  );
  const after = (await findIntegrationConnection(ctx.runtime.db, 't1', 'google_calendar', null))!;
  assert.equal(after.status, 'needs_reconnect');
  assert.equal(after.last_error_code, 'TOKEN_REVOKED');
  assert.equal(after.access_token_enc, null);
  assert.equal(after.refresh_token_enc, null);
  await assert.rejects(
    integrationAccessToken(ctx.runtime, testOAuthAdapter, after),
    (error) => error instanceof IntegrationReconnectError,
  );
  ctx.fake.assertDone();
});

test('Integrações: desconectar revoga no serviço, apaga os tokens e aguenta o serviço fora', async (t) => {
  const ctx = setup(t, [
    tokenCall('token', 2),
    { method: 'POST', url: `${TEST_AUTH}/revoke`, respond: { status: 200, body: {} } },
    { method: 'POST', url: `${TEST_AUTH}/revoke`, respond: { status: 400, body: {} } },
  ]);
  const connection = await connected(ctx);
  await disconnectIntegration(ctx.runtime, testOAuthAdapter, 'google_calendar', {
    workspace: ctx.manager,
    userId: ctx.ownerId,
    personId: null,
  });
  const revoke = ctx.fake.calls.find((call) => call.url.endsWith('/revoke'));
  assert.equal(new URLSearchParams(revoke!.body!).get('token'), 'test-refresh-1');
  let after = (await findIntegrationConnection(ctx.runtime.db, 't1', 'google_calendar', null))!;
  assert.equal(after.status, 'disconnected');
  assert.equal(after.access_token_enc, null);
  assert.equal(after.refresh_token_enc, null);
  await assert.rejects(
    integrationAccessToken(ctx.runtime, testOAuthAdapter, after),
    (error) => error instanceof IntegrationReconnectError,
  );

  // Liga de novo na mesma linha (uma ligação por dono) e desliga com a revogação falhando.
  const again = await connected(ctx);
  assert.equal(again.id, connection.id);
  assert.equal(again.status, 'connected');
  await disconnectIntegrationConnection(ctx.runtime, testOAuthAdapter, again);
  after = (await findIntegrationConnection(ctx.runtime.db, 't1', 'google_calendar', null))!;
  assert.equal(after.status, 'disconnected');
  ctx.fake.assertDone();
});

test('Integrações: assinatura HMAC confere em tempo constante e recusa formato errado', async () => {
  const signature = await hmacSha256Hex('segredo', 'id:1;request-id:abc;ts:1;');
  assert.equal(await verifyHmacSha256Hex('segredo', 'id:1;request-id:abc;ts:1;', signature), true);
  assert.equal(
    await verifyHmacSha256Hex('segredo', 'id:1;request-id:abc;ts:1;', signature.toUpperCase()),
    true,
  );
  assert.equal(await verifyHmacSha256Hex('outro', 'id:1;request-id:abc;ts:1;', signature), false);
  assert.equal(await verifyHmacSha256Hex('segredo', 'id:2;request-id:abc;ts:1;', signature), false);
  assert.equal(await verifyHmacSha256Hex('segredo', 'x', 'nao-hex'), false);
  assert.equal(await verifyHmacSha256Hex('', 'x', signature), false);
});

test('Integrações: falha guarda só o código curto que o serviço devolve', async () => {
  const { providerErrorCode } = await import('../../src/integrations/integration-http');
  assert.equal(
    providerErrorCode({ errors: [{ code: 'invalid_payer', message: 'x@y.com' }] }),
    'invalid_payer',
  );
  assert.equal(providerErrorCode({ error: 'bad_request', message: 'oi' }), 'bad_request');
  assert.equal(
    providerErrorCode({
      status: 'failed',
      transactions: { payments: [{ status_detail: 'rejected_by_collector' }] },
    }),
    'rejected_by_collector',
  );
  assert.equal(providerErrorCode({ errors: [{ code: 'tem espaço e @' }] }), null);
  assert.equal(providerErrorCode('texto'), null);
});

test('Integrações: falha guarda a mensagem curta sem e-mail nem números longos', async () => {
  const { providerErrorMessage } = await import('../../src/integrations/integration-http');
  assert.equal(
    providerErrorMessage({ errors: [{ code: 'failed', message: 'Invalid users involved' }] }),
    'Invalid_users_involved',
  );
  assert.equal(
    providerErrorMessage({ errors: [{ message: 'payer ana@b.com', details: ['payer rejected'] }] }),
    'payer_rejected',
  );
  assert.equal(providerErrorMessage({ message: 'conta 123456789 recusada' }), null);
  assert.equal(providerErrorMessage(null), null);
});
