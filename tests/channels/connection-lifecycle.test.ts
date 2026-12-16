import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../../src/index';
import { signedInStore, TEST_ORIGIN } from '../helpers/session-fixtures';

test('WhatsApp add, reconnect com conflito de identidade, disconnect e PIN por conta', async (t) => {
  const { db, call } = await signedInStore(t);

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
    const start = await call('POST', '/api/channels/whatsapp/embedded-signup/start', startBody);
    const startJson = (await start.json()) as {
      attempt_id?: string;
      attemptId?: string;
      error?: string;
    };
    assert.equal(start.status, 201, JSON.stringify(startJson));
    return call('POST', '/api/channels/whatsapp/embedded-signup', {
      attempt_id: startJson.attempt_id,
      code: `code_${phone.id}`,
      phone_number_id: phone.id,
      messaging_account_ids: [phone.waba],
      is_on_biz_app: false,
    });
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
  const ambiguousDisconnect = await call('POST', '/api/channels/whatsapp/disconnect', {});
  assert.equal(ambiguousDisconnect.status, 400);

  // Desconectar 1102 explicitamente preserva 1101 e 1103 conectados.
  const disconnect1102 = await call('POST', '/api/channels/whatsapp/disconnect', {
    channelAccountId: connected[1]!.id,
    expectedConnectionVersion: connected[1]!.connection_version,
  });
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
  const pinOk = await call('POST', '/api/channels/whatsapp/registration-pin', {
    currentPassword: 'secret123',
    channelAccountId: connected[2]!.id,
  });
  assert.equal(pinOk.status, 200);
  assert.match(String(((await pinOk.json()) as { pin?: string }).pin), /^\d{6}$/);
});

test('Instagram add, reconnect com conflito de identidade e disconnect por conta', async (t) => {
  const { db, env, cookie, call } = await signedInStore(t);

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
    const start = await call('GET', `/api/channels/instagram/connect/start?${params}`);
    assert.equal(start.status, 200, `expected 200 from connect/start, got ${start.status}`);
    const { url } = (await start.json()) as { url: string };
    const state = new URL(url).searchParams.get('state')!;
    return worker.fetch(
      new Request(
        `${TEST_ORIGIN}/api/channels/instagram/callback?code=igcode&state=${encodeURIComponent(state)}`,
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
  const ambiguous = await call('POST', '/api/channels/instagram/disconnect', {});
  assert.equal(ambiguous.status, 400);

  const discFirst = await call('POST', '/api/channels/instagram/disconnect', {
    channelAccountId: igRows[0]!.id,
    expectedConnectionVersion: igRows[0]!.connection_version,
  });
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
