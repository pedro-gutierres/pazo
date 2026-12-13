import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import worker from '../../src/index';
import { hashPassword } from '../../src/account/auth';
import { encryptTenantTokenForEnv } from '../../src/account/auth';
import { claimChannelInbound, ensureConversation } from '../../src/channels';
import type { Env } from '../../src/shared/types';
import { MockD1Database } from '../helpers/d1-mock';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

const origin = 'https://pazo.test';

function makeEnv(db: MockD1Database): Env {
  return {
    DB: db as unknown as D1Database,
    INBOX: { send: async () => {}, sendBatch: async () => {} } as unknown as Queue<any>,
    META_APP_SECRETS: 'meta_app_secret_primary',
    META_APP_ID: '123456789012345',
    META_EMBEDDED_CONFIG_ID: '987654321098765',
    META_IG_CONFIG_ID: '500',
    META_IG_PAGE_CONFIG_ID: '600',
    META_IG_REDIRECT_URI: 'https://pazo.test/api/channels/instagram/callback',
    IG_VERIFY_TOKEN: 'verify',
    AUTH_SECRET: 'test_auth_secret_for_unit_tests_32chars',
    TOKEN_ENCRYPTION_KEY: 'test_token_aes_key_for_unit_tests_32',
    GRAPH_VERSION: 'v26.0',
    ANTHROPIC_API_KEY: 'sk-ant-test',
  } as unknown as Env;
}

async function setupWorkspace() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const hash = await hashPassword('secret123');
  db.sqlite.exec(`
    INSERT INTO tenants (id, slug, name, business_profile, preset_id, active)
    VALUES
      ('bela', 'bela', 'Bela Cursos', '{"business_name":"Bela Cursos"}', 'link_sales', 1),
      ('outra', 'outra', 'Outra Escola', '{"business_name":"Outra Escola"}', 'link_sales', 1);
  `);
  await db
    .prepare(
      `INSERT INTO users (tenant_id, email, password_hash, name, role, active)
       VALUES ('bela', 'bia@bela.test', ?1, 'Bia', 'user', 1),
              ('outra', 'outro@outra.test', ?1, 'Outro', 'user', 1)`,
    )
    .bind(hash)
    .run();
  db.sqlite.exec(`
    UPDATE tenants SET owner_user_id=(SELECT id FROM users WHERE email='bia@bela.test') WHERE id='bela';
    UPDATE tenants SET owner_user_id=(SELECT id FROM users WHERE email='outro@outra.test') WHERE id='outra';
    INSERT OR IGNORE INTO business_addons(tenant_id, addon) VALUES ('bela', 'tracking');
  `);
  const env = makeEnv(db);
  const login = await worker.fetch(
    new Request(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'bia@bela.test', password: 'secret123' }),
    }),
    env,
  );
  assert.equal(login.status, 200);
  const loginData = (await login.json()) as { user: { slug: string } };
  let cookie = `auth_session=${login.headers.get('set-cookie')!.match(/auth_session=([^;]+)/)![1]}`;
  const page = await worker.fetch(
    new Request(`${origin}/${loginData.user.slug}/bela`, {
      headers: { 'X-Requested-With': 'Pazo', cookie },
    }),
    env,
  );
  cookie = page.headers.get('set-cookie')?.split(';')[0] || cookie;
  return { db, env, cookie };
}

function authed(cookie: string, urlPath: string, method = 'GET', body?: unknown) {
  return new Request(`${origin}${urlPath}`, {
    method,
    headers: {
      cookie,
      origin,
      'X-Requested-With': 'Pazo',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

test('T28 · WhatsApp add, reconnect com conflito de identidade, disconnect e PIN por conta', async (t) => {
  const { db, env, cookie } = await setupWorkspace();
  t.after(() => db.sqlite.close());

  let nextPhone = { id: '110100000000001', display: '+55 11 91101-0001', waba: '888000000000001' };
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/oauth/access_token')) {
      return Response.json({ access_token: `tok_${nextPhone.id}` });
    }
    if (url.includes('/debug_token')) {
      return Response.json({
        data: {
          is_valid: true,
          app_id: '123456789012345',
          scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'],
          granular_scopes: [
            { scope: 'whatsapp_business_management', target_ids: [nextPhone.waba] },
            { scope: 'whatsapp_business_messaging', target_ids: [nextPhone.waba] },
          ],
        },
      });
    }
    if (url.includes('/subscribed_apps')) {
      return Response.json({ success: true });
    }
    if (url.includes('/register')) {
      return Response.json({ success: true });
    }
    if (url.includes('/phone_numbers')) {
      return Response.json({
        data: [
          {
            id: nextPhone.id,
            display_phone_number: nextPhone.display,
            verified_name: 'Bela Cursos',
          },
        ],
      });
    }
    if (url.includes(nextPhone.id)) {
      return Response.json({
        id: nextPhone.id,
        display_phone_number: nextPhone.display,
        verified_name: 'Bela Cursos',
      });
    }
    return Response.json({ success: true, method: init?.method });
  });

  async function runSignup(startBody: Record<string, unknown>, phone: typeof nextPhone) {
    nextPhone = phone;
    const start = await worker.fetch(
      authed(cookie, '/api/channels/whatsapp/embedded-signup/start', 'POST', startBody),
      env,
    );
    const startJson = (await start.json()) as {
      attempt_id?: string;
      attemptId?: string;
      error?: string;
    };
    assert.equal(start.status, 201, JSON.stringify(startJson));
    return worker.fetch(
      authed(cookie, '/api/channels/whatsapp/embedded-signup', 'POST', {
        attempt_id: startJson.attempt_id,
        code: `code_${phone.id}`,
        phone_number_id: phone.id,
        messaging_account_ids: [phone.waba],
        is_on_biz_app: false,
      }),
      env,
    );
  }

  // Conecta 1101, 1102 (mesma WABA) e 1103 (outra WABA) sem desconectar anteriores.
  const s1 = await runSignup(
    { intent: 'add' },
    { id: '110100000000001', display: '+55 11 91101-0001', waba: '888000000000001' },
  );
  assert.equal(s1.status, 200, await s1.clone().text());
  const s2 = await runSignup(
    { intent: 'add' },
    { id: '110200000000002', display: '+55 11 91102-0002', waba: '888000000000001' },
  );
  assert.equal(s2.status, 200, await s2.clone().text());
  const s3 = await runSignup(
    { intent: 'add' },
    { id: '110300000000003', display: '+55 11 91103-0003', waba: '888000000000002' },
  );
  assert.equal(s3.status, 200, await s3.clone().text());

  const connected = db.sqlite
    .prepare(
      `SELECT id, external_account_id, connection_version, status
       FROM channel_accounts WHERE tenant_id='bela' AND channel='whatsapp' ORDER BY id`,
    )
    .all() as Array<{
    id: number;
    external_account_id: string;
    connection_version: number;
    status: string;
  }>;
  assert.equal(connected.length, 3);
  assert.deepEqual(
    connected.map((row) => [row.external_account_id, row.status]),
    [
      ['110100000000001', 'connected'],
      ['110200000000002', 'connected'],
      ['110300000000003', 'connected'],
    ],
  );

  // Reconectar 1101 devolvendo outro número (9999...) falha com 409 IDENTITY_MISMATCH e preserva 1101.
  const mismatch = await runSignup(
    {
      intent: 'reconnect',
      channelAccountId: connected[0]!.id,
      expectedConnectionVersion: connected[0]!.connection_version,
    },
    { id: '999900000000009', display: '+55 11 99999-9999', waba: '888000000000001' },
  );
  assert.equal(mismatch.status, 409);
  assert.equal(((await mismatch.json()) as { code?: string }).code, 'IDENTITY_MISMATCH');

  // Reconectar 1101 com a mesma identidade avança só a versão de 1101.
  const reconnectOk = await runSignup(
    {
      intent: 'reconnect',
      channelAccountId: connected[0]!.id,
      expectedConnectionVersion: connected[0]!.connection_version,
    },
    { id: '110100000000001', display: '+55 11 91101-0001', waba: '888000000000001' },
  );
  assert.equal(reconnectOk.status, 200);
  const versionsAfter = db.sqlite
    .prepare(
      `SELECT external_account_id, connection_version FROM channel_accounts
       WHERE tenant_id='bela' AND channel='whatsapp' ORDER BY id`,
    )
    .all() as Array<{ external_account_id: string; connection_version: number }>;
  assert.equal(versionsAfter[0]!.connection_version, connected[0]!.connection_version + 1);
  assert.equal(versionsAfter[1]!.connection_version, connected[1]!.connection_version);
  assert.equal(versionsAfter[2]!.connection_version, connected[2]!.connection_version);

  // Desconectar sem channelAccountId quando há 3 contas conectadas falha com 400.
  const ambiguousDisconnect = await worker.fetch(
    authed(cookie, '/api/channels/whatsapp/disconnect', 'POST', {}),
    env,
  );
  assert.equal(ambiguousDisconnect.status, 400);

  // Desconectar 1102 explicitamente preserva 1101 e 1103 conectados.
  const disconnect1102 = await worker.fetch(
    authed(cookie, '/api/channels/whatsapp/disconnect', 'POST', {
      channelAccountId: connected[1]!.id,
      expectedConnectionVersion: connected[1]!.connection_version,
    }),
    env,
  );
  assert.equal(disconnect1102.status, 200);
  const statuses = db.sqlite
    .prepare(
      `SELECT external_account_id, status FROM channel_accounts
       WHERE tenant_id='bela' AND channel='whatsapp' ORDER BY id`,
    )
    .all() as Array<{ external_account_id: string; status: string }>;
  assert.deepEqual(
    statuses.map((row) => ({ external_account_id: row.external_account_id, status: row.status })),
    [
      { external_account_id: '110100000000001', status: 'connected' },
      { external_account_id: '110200000000002', status: 'disconnected' },
      { external_account_id: '110300000000003', status: 'connected' },
    ],
  );

  // PIN exige conta quando há >1 número e revela o PIN do número pedido.
  const pinOk = await worker.fetch(
    authed(cookie, '/api/channels/whatsapp/registration-pin', 'POST', {
      currentPassword: 'secret123',
      channelAccountId: connected[2]!.id,
    }),
    env,
  );
  assert.equal(pinOk.status, 200);
  assert.match(String(((await pinOk.json()) as { pin?: string }).pin), /^\d{6}$/);
});

test('T28 · Instagram add, reconnect com conflito de identidade e disconnect por conta', async (t) => {
  const { db, env, cookie } = await setupWorkspace();
  t.after(() => db.sqlite.close());

  let nextIg = { id: '17841400001', username: 'bela.formacao', name: 'Bela Formação' };
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/oauth/access_token')) {
      return Response.json({ access_token: `ig_tok_${nextIg.id}` });
    }
    if (url.pathname.endsWith('/debug_token')) {
      return Response.json({
        data: {
          granular_scopes: [
            { scope: 'instagram_manage_messages', target_ids: [nextIg.id] },
            { scope: 'pages_show_list' },
          ],
        },
      });
    }
    if (url.pathname.endsWith('/assigned_pages')) return Response.json({ data: [] });
    if (url.pathname.endsWith('/me')) return Response.json({ client_business_id: '77' });
    if (url.pathname.endsWith('/assigned_instagram_accounts')) {
      return Response.json({ data: [{ id: nextIg.id, username: nextIg.username }] });
    }
    if (url.pathname.endsWith('/subscribed_apps')) return Response.json({ success: true });
    return Response.json({ id: nextIg.id, username: nextIg.username, name: nextIg.name });
  });

  async function runIgOauth(startQuery: Record<string, string>, ig: typeof nextIg) {
    nextIg = ig;
    const params = new URLSearchParams({ login: 'facebook', ...startQuery });
    const start = await worker.fetch(
      authed(cookie, `/api/channels/instagram/connect/start?${params}`, 'GET'),
      env,
    );
    assert.equal(start.status, 200, `expected 200 from connect/start, got ${start.status}`);
    const { url } = (await start.json()) as { url: string };
    const state = new URL(url).searchParams.get('state')!;
    return worker.fetch(
      new Request(
        `${origin}/api/channels/instagram/callback?code=igcode&state=${encodeURIComponent(state)}`,
        { headers: { cookie } },
      ),
      env,
    );
  }

  const first = await runIgOauth(
    { intent: 'add' },
    { id: '17841400001', username: 'bela.formacao', name: 'Bela Formação' },
  );
  assert.equal(first.status, 303);
  assert.match(first.headers.get('location') || '', /instagram_connection=connected/);

  const second = await runIgOauth(
    { intent: 'add' },
    { id: '17841400002', username: 'bela.avancado', name: 'Bela Avançado' },
  );
  assert.equal(second.status, 303);
  assert.match(second.headers.get('location') || '', /instagram_connection=connected/);

  const igRows = db.sqlite
    .prepare(
      `SELECT id, external_account_id, connection_version, status FROM channel_accounts
       WHERE tenant_id='bela' AND channel='instagram' ORDER BY id`,
    )
    .all() as Array<{
    id: number;
    external_account_id: string;
    connection_version: number;
    status: string;
  }>;
  assert.equal(igRows.length, 2);
  assert.deepEqual(
    igRows.map((row) => [row.external_account_id, row.status]),
    [
      ['17841400001', 'connected'],
      ['17841400002', 'connected'],
    ],
  );

  // Reconectar 1o perfil devolvendo outro IG ID -> identity_mismatch sem sobrescrever.
  const mismatch = await runIgOauth(
    {
      intent: 'reconnect',
      channelAccountId: String(igRows[0]!.id),
      expectedConnectionVersion: String(igRows[0]!.connection_version),
    },
    { id: '17841499999', username: 'outro.perfil', name: 'Outro' },
  );
  assert.equal(mismatch.status, 303);
  assert.match(mismatch.headers.get('location') || '', /instagram_connection=identity_mismatch/);

  // Desconectar sem channelAccountId com 2 contas falha com 400; com ID desconecta só a 1a.
  const ambiguous = await worker.fetch(
    authed(cookie, '/api/channels/instagram/disconnect', 'POST', {}),
    env,
  );
  assert.equal(ambiguous.status, 400);

  const discFirst = await worker.fetch(
    authed(cookie, '/api/channels/instagram/disconnect', 'POST', {
      channelAccountId: igRows[0]!.id,
      expectedConnectionVersion: igRows[0]!.connection_version,
    }),
    env,
  );
  assert.equal(discFirst.status, 200);
  const after = db.sqlite
    .prepare(
      `SELECT external_account_id, status FROM channel_accounts
       WHERE tenant_id='bela' AND channel='instagram' ORDER BY id`,
    )
    .all() as Array<{ external_account_id: string; status: string }>;
  assert.deepEqual(
    after.map((row) => ({ external_account_id: row.external_account_id, status: row.status })),
    [
      { external_account_id: '17841400001', status: 'disconnected' },
      { external_account_id: '17841400002', status: 'connected' },
    ],
  );
});

test('T27 · Tráfego por conexão deduplica WABA e Conversas filtra por channelAccountId com account_label', async (t) => {
  const { db, env, cookie } = await setupWorkspace();
  t.after(() => db.sqlite.close());

  const tok = await encryptTenantTokenForEnv('wa_token_shared', env);
  const acc1 = connectWhatsAppFixture(db.sqlite, 'bela', {
    phone: '1101',
    waba: 'waba_shared',
    displayPhone: '+55 11 91101-1101',
    token: tok,
  });
  const acc2 = connectWhatsAppFixture(db.sqlite, 'bela', {
    phone: '1102',
    waba: 'waba_shared',
    displayPhone: '+55 11 91102-1102',
    token: tok,
  });

  let datasetRequests = 0;
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/debug_token')) {
      return Response.json({
        data: {
          is_valid: true,
          app_id: '123456789012345',
          scopes: ['whatsapp_business_manage_events'],
        },
      });
    }
    if (url.includes('/dataset')) {
      datasetRequests++;
      return Response.json({ id: '987654321' });
    }
    return Response.json({ events_received: 1 });
  });

  // GET /api/workspace/tracking consulta dataset uma vez para a WABA compartilhada e devolve as 2 conexões.
  const trGet = await worker.fetch(authed(cookie, '/api/workspace/tracking'), env);
  assert.equal(trGet.status, 200);
  const trData = (await trGet.json()) as {
    connections: Array<{
      channel_account_id: number;
      label: string;
      enabled: boolean;
      status: string;
    }>;
  };
  assert.equal(datasetRequests, 1);
  assert.equal(trData.connections.length, 2);
  assert.deepEqual(
    trData.connections.map((c) => [c.channel_account_id, c.label, c.enabled, c.status]),
    [
      [acc1, '+55 11 91101-1101', true, 'ready'],
      [acc2, '+55 11 91102-1102', true, 'ready'],
    ],
  );

  // PATCH /api/workspace/tracking desliga só acc2 sem tocar em acc1.
  const trPatch = await worker.fetch(
    authed(cookie, '/api/workspace/tracking', 'PATCH', {
      connections: [{ channel_account_id: acc2, enabled: false }],
    }),
    env,
  );
  assert.equal(trPatch.status, 200);
  const trAfter = (await trPatch.json()) as typeof trData;
  assert.deepEqual(
    trAfter.connections.map((c) => [c.channel_account_id, c.enabled, c.status]),
    [
      [acc1, true, 'ready'],
      [acc2, false, 'off'],
    ],
  );

  // Conversas com filtro ?channelAccountId= e account_label visível.
  const conv1 = await ensureConversation(
    env.DB,
    'bela',
    'whatsapp',
    '1101',
    '5511988881111',
    'Ana',
  );
  const conv2 = await ensureConversation(
    env.DB,
    'bela',
    'whatsapp',
    '1102',
    '5511988881111',
    'Ana',
  );
  await claimChannelInbound(env.DB, conv1, 'wamid.1101', 'Oi na 1101', 'Ana');
  await claimChannelInbound(env.DB, conv2, 'wamid.1102', 'Oi na 1102', 'Ana');

  const filtered = await worker.fetch(
    authed(cookie, `/api/channels/whatsapp/conversations?channelAccountId=${acc2}`),
    env,
  );
  assert.equal(filtered.status, 200);
  const filteredJson = (await filtered.json()) as {
    conversations: Array<{ id: string; channel_account_id: number; account_label: string }>;
  };
  assert.equal(filteredJson.conversations.length, 1);
  assert.equal(filteredJson.conversations[0]!.id, conv2.id);
  assert.equal(filteredJson.conversations[0]!.channel_account_id, acc2);
  assert.equal(filteredJson.conversations[0]!.account_label, '+55 11 91102-1102');

  // CAPI test rejeita conversa que não pertence ao channel_account_id informado.
  const wrongAccountTest = await worker.fetch(
    authed(cookie, '/api/workspace/tracking/capi-test', 'POST', {
      channel: 'whatsapp',
      channel_account_id: acc1,
      conversation_id: conv2.id,
      test_code: 'TEST1234',
    }),
    env,
  );
  assert.equal(wrongAccountTest.status, 404);
});
