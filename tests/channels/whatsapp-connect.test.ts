import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../src/index';
import { decryptTenantToken } from '../../src/account/auth';
import { testDb } from '../helpers/fixtures';
import { createTestEnv } from '../helpers/registration-fixtures';
import { loginAndGetCookie, seedWorkspacesAndUsers } from '../helpers/clinic-fixtures';

test('Envio de análise da Meta exige o workspace e o titular configurados', async () => {
  const db = testDb();
  await seedWorkspacesAndUsers(db);
  const env = createTestEnv(db, {
    WA_REVIEW_DEMO: JSON.stringify({
      tenantId: 'clinica-a',
      phoneNumberId: '1459702903890342',
      recipient: '15555550123',
      token: 'demo-secret',
    }),
  });
  const owner = await loginAndGetCookie(env, 'admin@alpha.com', 'secret123');
  const otherOwner = await loginAndGetCookie(env, 'admin@beta.com', 'other123');
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    calls++;
    assert.equal(String(input), 'https://graph.facebook.com/v26.0/1459702903890342/messages');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer demo-secret');
    assert.equal(JSON.parse(String(init?.body)).to, '15555550123');
    return Response.json({ messages: [{ id: 'wamid.demo' }] });
  };
  try {
    const request = (cookie: string, action: string, method = 'GET') =>
      worker.fetch(
        new Request('https://pazo.test/api/channels/whatsapp/' + action, {
          method,
          headers: { cookie, 'X-Requested-With': 'Pazo' },
          body: method === 'POST' ? JSON.stringify({ to: '15555550199' }) : undefined,
        }),
        env,
      );
    const status = await request(owner, 'status');
    const metadata = (await status.json()) as { reviewDemo: unknown };
    assert.deepEqual(metadata.reviewDemo, { recipientEnd: '0123' });
    assert.equal((await request(otherOwner, 'review-demo', 'POST')).status, 404);
    const response = await request(owner, 'review-demo', 'POST');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { messageId: 'wamid.demo' });
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('WhatsApp v5 registers new numbers, recovers failures, and protects the generated PIN', async () => {
  const db = testDb();
  await seedWorkspacesAndUsers(db);
  const env = createTestEnv(db);
  const cookie = await loginAndGetCookie(env, 'admin@alpha.com', 'secret123');
  const other = await loginAndGetCookie(env, 'admin@beta.com', 'other123');
  const call = (action: string, body?: unknown, session = cookie) =>
    worker.fetch(
      new Request('https://pazo.test/api/channels/whatsapp/' + action, {
        method: action === 'status' ? 'GET' : 'POST',
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: session,
          'content-type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
    );
  const start = async () => {
    const response = await call('embedded-signup/start');
    assert.equal(response.status, 201);
    return ((await response.json()) as { attempt_id: string }).attempt_id;
  };

  const phone = '555666777888',
    waba = '111222333444';
  const options = {
    code: 'meta_oauth_code',
    phone_number_id: phone,
    messaging_account_ids: [waba],
    is_on_biz_app: false,
  };
  let registered = false;
  let registrationCalls = 0;
  let exchangeCalls = 0;
  let failSubscribe = false;
  const pins: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/oauth/access_token')) {
      exchangeCalls++;
      return Response.json({ access_token: 'meta-business-token' });
    }
    if (url.pathname.endsWith('/debug_token'))
      return Response.json({
        data: {
          app_id: env.META_APP_ID,
          is_valid: true,
          scopes: ['whatsapp_business_messaging'],
          granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: [waba] }],
        },
      });
    if (url.pathname.endsWith('/phone_numbers'))
      return Response.json({
        data: [{ id: phone }, { id: '999888777666' }, { id: '444555666777' }],
      });
    if (url.pathname.endsWith('/subscribed_apps'))
      return Response.json({ success: !failSubscribe });
    if (url.pathname.endsWith('/register')) {
      registrationCalls++;
      pins.push(JSON.parse(String(init?.body)).pin);
      if (registrationCalls === 1) return Response.json({ error: {} }, { status: 503 });
      registered = true;
      return Response.json({ success: true });
    }
    const id = url.pathname.split('/').pop();
    return Response.json({
      id,
      display_phone_number: '+55 11 98765-4321',
      verified_name: 'Clínica Alpha Odonto',
      status: registered && id === phone ? 'CONNECTED' : 'PENDING',
      platform_type: 'CLOUD_API',
      is_on_biz_app: false,
    });
  }) as typeof fetch;

  try {
    const before = (await (await call('status')).json()) as any;
    assert.equal(before.whatsapp.configured, false);
    const id = await start();
    assert.equal(
      (await call('embedded-signup', { ...options, attempt_id: id }, other)).status,
      409,
    );
    const failure = await call('embedded-signup', { ...options, attempt_id: id });
    assert.equal(failure.status, 503);
    assert.deepEqual(((await failure.json()) as any).pending_signup_id, id);
    assert.equal(((await (await call('status')).json()) as any).whatsapp.configured, false);
    assert.match(pins[0], /^\d{6}$/);
    const stagedPin = await db
      .prepare('SELECT pin_enc FROM whatsapp_registration_pins WHERE tenant_id=?1')
      .bind('clinica-a')
      .first<string>('pin_enc');
    assert.match(stagedPin!, /^enc:v1:/);

    const connected = await call('embedded-signup', { attempt_id: id });
    assert.equal(connected.status, 200);
    const value = ((await connected.json()) as any).whatsapp;
    assert.equal(value.phone_number_id, phone);
    assert.equal(value.waba_id, waba);
    assert.equal(value.health_status, 'connected');
    assert.equal(value.connection_mode, 'cloud');
    assert.equal(value.token_source, 'custom_encrypted');
    assert.equal(value.can_reveal_pin, true);
    assert.equal(exchangeCalls, 1);
    assert.equal(pins[1], pins[0]);
    const tenant = await db
      .prepare('SELECT access_token_enc,diagnosed_at FROM whatsapp_accounts WHERE tenant_id=?1')
      .bind('clinica-a')
      .first<any>();
    assert.ok(tenant.diagnosed_at);
    assert.equal(
      await decryptTenantToken(tenant.access_token_enc, env.TOKEN_ENCRYPTION_KEY!),
      'meta-business-token',
    );
    assert.equal((await call('registration-pin', { currentPassword: 'wrong' })).status, 403);
    const pin = await call('registration-pin', { currentPassword: 'secret123' });
    assert.equal(pin.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await pin.json(), { pin: pins[0] });
    for (let index = 0; index < 3; index++)
      assert.equal((await call('registration-pin', { currentPassword: 'wrong' })).status, 403);
    assert.equal((await call('registration-pin', { currentPassword: 'secret123' })).status, 429);

    const reconnect = await call('embedded-signup', { ...options, attempt_id: await start() });
    assert.equal(reconnect.status, 200);
    assert.equal(registrationCalls, 2);
    const outside = await call('embedded-signup', {
      ...options,
      phone_number_id: '1234',
      attempt_id: await start(),
    });
    assert.equal(outside.status, 422);
    assert.equal(((await outside.json()) as any).code, 'NUMBER_ACCOUNT_MISMATCH');
    const conflict = await call('embedded-signup', {
      ...options,
      phone_number_id: '999888777666',
      attempt_id: await start(),
    });
    assert.equal(conflict.status, 409);

    failSubscribe = true;
    const switching = await call('embedded-signup', {
      ...options,
      phone_number_id: '444555666777',
      attempt_id: await start(),
    });
    assert.equal(switching.status, 503);
    assert.equal(((await (await call('status')).json()) as any).whatsapp.phone_number_id, phone);
    const disconnected = await call('disconnect');
    const final = ((await disconnected.json()) as any).whatsapp;
    assert.equal(final.configured, false);
    assert.equal(final.has_registration_pin, false);
    assert.equal(final.pending_signup_id, null);
    for (const legacy of ['manual', 'diagnose', 'subscribe'])
      assert.equal((await call(legacy, {})).status, 404);
  } finally {
    globalThis.fetch = realFetch;
  }

  const inbox = await worker.fetch(
    new Request('https://pazo.test/inbox', { headers: { 'X-Requested-With': 'Pazo', cookie } }),
    env,
  );
  const target = inbox.headers.get('location');
  assert.ok(target);
  const html = await (
    await worker.fetch(
      new Request(new URL(target, 'https://pazo.test'), {
        headers: { 'X-Requested-With': 'Pazo', cookie },
      }),
      env,
    )
  ).text();
  assert.ok(html.includes('id="dashboardRoot"'));
  assert.match(
    html,
    /<script type="module" src="\/js\/inbox\/dashboard-[A-Z0-9]{8}\.js"><\/script>/,
  );
});
