import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import worker from '../../src/index';
import {
  hashPassword,
  verifyPassword,
  decryptTenantToken,
  encryptTenantToken,
} from '../../src/account/auth';
import type { Env, QueueJob } from '../../src/shared/types';
import { processWhatsAppSyncRequests, receiveWhatsAppCoexistence } from '../../src/channels';
import { ensureConversation } from '../../src/channels';
import { recordWhatsAppInbound } from '../../src/channels';
import { MockD1Database } from '../helpers/d1-mock';
import { assertNotFoundWithoutChanges } from '../helpers/tenant-access';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

function createTestEnv(db: MockD1Database, overrides: Partial<Env> = {}): Env {
  return {
    DB: db as unknown as D1Database,
    INBOX: {
      send: async () => {},
      sendBatch: async () => {},
    } as unknown as Queue<any>,
    META_APP_SECRETS: 'meta_app_secret_primary,meta_app_secret_secondary',
    WA_VERIFY_TOKEN: 'verify_token_test',
    ANTHROPIC_API_KEY: 'sk-ant-test',
    WA_LAB_TOKEN: 'wa_lab_fallback_token',
    AUTH_SECRET: 'test_auth_secret_for_unit_tests_32chars',
    TOKEN_ENCRYPTION_KEY: 'test_token_aes_key_for_unit_tests_32',
    GRAPH_VERSION: 'v26.0',
    CLAUDE_MODEL: 'claude-haiku-5-5',
    CLAUDE_EFFORT: 'low',
    META_APP_ID: '123456789012345',
    META_EMBEDDED_CONFIG_ID: '987654321098765',
    ...overrides,
  };
}

async function seedWorkspacesAndUsers(db: MockD1Database) {
  const adminHash = await hashPassword('secret123');
  const staffHash = await hashPassword('staff123');
  const otherHash = await hashPassword('other123');

  db.sqlite.exec(
    `INSERT INTO tenants (id, name, business_profile, active)
     VALUES
     ('clinica-a', 'Clínica Alpha', '{"business_name":"Clínica Alpha"}', 1),
     ('clinica-b', 'Clínica Beta', '{"business_name":"Clínica Beta"}', 1),
     ('lab', 'Clínica Teste', '{"business_name":"Clínica Teste"}', 1);
     INSERT INTO channel_accounts (tenant_id, channel, external_account_id, status)
     VALUES ('clinica-b', 'whatsapp', '999888777666', 'connected'),
     ('lab', 'whatsapp', '1459702903890342', 'connected');`,
  );

  await db
    .prepare(
      `INSERT INTO users (tenant_id, email, password_hash, name, role, active)
       VALUES
       ('clinica-a', 'admin@alpha.com', ?1, 'Dra. Alpha', 'user', 1),
       ('clinica-a', 'recepcao@alpha.com', ?2, 'Recepção Alpha', 'user', 1),
       ('clinica-b', 'admin@beta.com', ?3, 'Dr. Beta', 'user', 1)`,
    )
    .bind(adminHash, staffHash, otherHash)
    .run();
  db.sqlite.exec(`
    UPDATE tenants SET slug=id WHERE id IN ('clinica-a','clinica-b');
    UPDATE tenants SET owner_user_id=(SELECT id FROM users WHERE email='admin@alpha.com') WHERE id='clinica-a';
    UPDATE tenants SET owner_user_id=(SELECT id FROM users WHERE email='admin@beta.com') WHERE id='clinica-b';
    UPDATE users SET account_kind='team_only' WHERE email='recepcao@alpha.com';
    INSERT INTO account_teams(id,owner_user_id,name,slug)
    SELECT 'team-alpha',id,'Clínica Alpha','alpha' FROM users WHERE email='admin@alpha.com';
    INSERT INTO team_members(id,team_id,user_id,role,all_workspaces)
    SELECT 'tm-recepcao','team-alpha',id,'member',0 FROM users WHERE email='recepcao@alpha.com';
    INSERT INTO team_member_workspaces(team_member_id,workspace_id) VALUES ('tm-recepcao','clinica-a');
    INSERT INTO business_people(tenant_id,name) VALUES ('clinica-a','Equipe');
    INSERT INTO agenda_schedules(person_id,tenant_id,working_days,start_hour,end_hour)
    SELECT id,'clinica-a','[0,1,2,3,4,5,6]','08:00','18:00' FROM business_people WHERE tenant_id='clinica-a';
  `);
}

async function loginAndGetCookie(
  env: Env,
  email: string,
  password: string,
  origin = 'https://pazo.test',
): Promise<string> {
  const res = await worker.fetch(
    new Request(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    }),
    env,
  );
  assert.equal(res.status, 200);
  const setCookie = res.headers.get('set-cookie') || '';
  const match = setCookie.match(/auth_session=([^;]+)/);
  assert.ok(match, 'Expected auth_session cookie');
  const cookie = `auth_session=${match[1]}`;
  const data = (await res.json()) as any;
  const list = await worker.fetch(
    new Request(`${origin}/api/workspaces`, { headers: { 'X-Requested-With': 'Pazo', cookie } }),
    env,
  );
  const { workspaces } = (await list.json()) as any;
  if (!workspaces?.length) return cookie;
  const page = await worker.fetch(
    new Request(`${origin}/${data.user.slug}/${workspaces[0].slug}`, {
      headers: { 'X-Requested-With': 'Pazo', cookie },
    }),
    env,
  );
  return page.headers.get('set-cookie')?.split(';')[0] || cookie;
}

test('Envio de análise da Meta exige o workspace e o titular configurados', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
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

test('Auth crypto: PBKDF2 password hashing and AES-256-GCM token encryption', async () => {
  const hash = await hashPassword('MinhaSenhaForte!');
  assert.ok(hash.startsWith('pbkdf2_v1:'));
  assert.equal(await verifyPassword('MinhaSenhaForte!', hash), true);
  assert.equal(await verifyPassword('SenhaErrada', hash), false);

  const enc = await encryptTenantToken('EAAG_TOKEN_SECRETO_123', 'master_key_123');
  assert.ok(enc.startsWith('enc:v1:'));
  assert.notEqual(enc, 'EAAG_TOKEN_SECRETO_123');
  assert.equal(await decryptTenantToken(enc, 'master_key_123'), 'EAAG_TOKEN_SECRETO_123');
  assert.equal(await decryptTenantToken(enc, 'wrong_master_key'), null);
});

test('Clinic profile & own password update (PBKDF2) + business_profile sync', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  await seedWorkspacesAndUsers(db);
  const env = createTestEnv(db);

  const adminCookie = await loginAndGetCookie(env, 'admin@alpha.com', 'secret123');
  const staffOrigin = 'https://alpha.pazo.dev';
  const staffCookie = await loginAndGetCookie(env, 'recepcao@alpha.com', 'staff123', staffOrigin);

  // GET /api/business/profile
  const getRes = await worker.fetch(
    new Request('https://pazo.test/api/business/profile', {
      headers: { 'X-Requested-With': 'Pazo', cookie: adminCookie },
    }),
    env,
  );
  assert.equal(getRes.status, 200);
  const getData = (await getRes.json()) as any;
  assert.equal(getData.business.id, 'clinica-a');
  assert.equal(getData.whatsapp.configured, false);
  assert.equal(getData.whatsapp.phone_number_id, null);
  assert.equal(getData.canManageWorkspace, true);

  // Staff cannot mutate clinic profile
  const staffPatchRes = await worker.fetch(
    new Request(`${staffOrigin}/api/business/profile`, {
      method: 'PATCH',
      headers: {
        'X-Requested-With': 'Pazo',
        cookie: staffCookie,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'Tentativa Indevida' }),
    }),
    env,
  );
  assert.equal(staffPatchRes.status, 403);

  // Admin updates clinic profile and syncs business_profile.business_name
  const patchRes = await worker.fetch(
    new Request('https://pazo.test/api/business/profile', {
      method: 'PATCH',
      headers: {
        'X-Requested-With': 'Pazo',
        cookie: adminCookie,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Clínica Alpha Premium',
        legal_name: 'Alpha Odontologia LTDA',
        cnpj: '12.345.678/0001-99',
        responsible_name: 'Dra. Alpha',
        admin_phone: '(11) 99999-0000',
        contact_email: 'contato@alpha.com',
      }),
    }),
    env,
  );
  assert.equal(patchRes.status, 200);
  const patchData = (await patchRes.json()) as any;
  assert.equal(patchData.business.name, 'Clínica Alpha Premium');
  assert.equal(patchData.business.cnpj, '12.345.678/0001-99');

  const tenantRow = await db
    .prepare("SELECT name, business_profile FROM tenants WHERE id = 'clinica-a'")
    .first<any>();
  assert.equal(tenantRow.name, 'Clínica Alpha Premium');
  assert.equal(JSON.parse(tenantRow.business_profile).business_name, 'Clínica Alpha Premium');

  // Staff CAN change their own password on the team portal
  const badPwdRes = await worker.fetch(
    new Request(`${staffOrigin}/api/account/password`, {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        cookie: staffCookie,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ currentPassword: 'wrong', newPassword: 'newpassword123' }),
    }),
    env,
  );
  assert.equal(badPwdRes.status, 400);

  const okPwdRes = await worker.fetch(
    new Request(`${staffOrigin}/api/account/password`, {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        cookie: staffCookie,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ currentPassword: 'staff123', newPassword: 'newpassword123' }),
    }),
    env,
  );
  assert.equal(okPwdRes.status, 200);

  // Verify new PBKDF2 hash stored and login works with new password
  const staffUser = await db
    .prepare("SELECT password_hash FROM users WHERE email = 'recepcao@alpha.com'")
    .first<any>();
  assert.ok(staffUser.password_hash.startsWith('pbkdf2_v1:'));
  await loginAndGetCookie(env, 'recepcao@alpha.com', 'newpassword123', staffOrigin);
});

test('Account email update validates identity and preserves tenant isolation', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  await seedWorkspacesAndUsers(db);
  const env = createTestEnv(db);
  const admin = await loginAndGetCookie(env, 'admin@alpha.com', 'secret123');
  const staffOrigin = 'https://alpha.pazo.dev';
  const staff = await loginAndGetCookie(env, 'recepcao@alpha.com', 'staff123', staffOrigin);
  const update = (cookie: string, email: string, origin = 'https://pazo.test') =>
    worker.fetch(
      new Request(`${origin}/api/account/email`, {
        method: 'PATCH',
        headers: { 'X-Requested-With': 'Pazo', cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ email }),
      }),
      env,
    );
  assert.equal((await update(staff, 'staff-new@example.com', staffOrigin)).status, 403);
  assert.equal((await update(admin, 'bad-email')).status, 400);
  assert.equal((await update(admin, 'admin@beta.com')).status, 409);
  assert.equal((await update(admin, ' New@Example.com ')).status, 200);
  await loginAndGetCookie(env, 'new@example.com', 'secret123');
  assert.equal(
    (await db.prepare("SELECT email FROM users WHERE tenant_id='clinica-b'").first<any>())?.email,
    'admin@beta.com',
  );
});

test('Staff access is restricted and appointments retain their creator', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  await seedWorkspacesAndUsers(db);
  const env = createTestEnv(db);
  const staffOrigin = 'https://alpha.pazo.dev';
  const staff = await loginAndGetCookie(env, 'recepcao@alpha.com', 'staff123', staffOrigin);
  const admin = await loginAndGetCookie(env, 'admin@alpha.com', 'secret123');
  for (const url of [
    '/api/business/config',
    '/api/channels/whatsapp/status',
    '/api/business/profile',
    '/api/billing',
  ]) {
    assert.equal(
      (
        await worker.fetch(
          new Request(staffOrigin + url, {
            headers: { 'X-Requested-With': 'Pazo', cookie: staff },
          }),
          env,
        )
      ).status,
      403,
    );
  }
  const professionalId = await db
    .prepare("SELECT id FROM business_people WHERE tenant_id='clinica-a'")
    .first('id');
  seedCatalogFixture(db.sqlite, 'clinica-a', [
    {
      id: 'consulta',
      kind: 'service',
      modality: 'presencial',
      name: 'Consulta',
      duration: '30 min',
    },
  ]);
  const choices = await worker.fetch(
    new Request(`${staffOrigin}/api/professionals`, {
      headers: { 'X-Requested-With': 'Pazo', cookie: staff },
    }),
    env,
  );
  assert.deepEqual(((await choices.json()) as any).services, [
    { id: 'consulta', name: 'Consulta', duration: '30 min', professionalIds: [professionalId] },
  ]);
  const created = await worker.fetch(
    new Request(`${staffOrigin}/api/appointments`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'Pazo', cookie: staff, 'content-type': 'application/json' },
      body: JSON.stringify({
        contactName: 'Pessoa',
        serviceId: 'consulta',
        scheduledAt: '2031-05-20 10:00',
        contactPhone: '55119999',
        professionalId,
      }),
    }),
    env,
  );
  assert.equal(created.status, 200);
  const data = (await (
    await worker.fetch(
      new Request('https://pazo.test/api/appointments?from=2031-05-01&to=2031-06-01', {
        headers: { 'X-Requested-With': 'Pazo', cookie: admin },
      }),
      env,
    )
  ).json()) as any;
  assert.equal(data.appointments[0].created_by_name, 'Recepção Alpha');
});

test('WhatsApp v5 registers new numbers, recovers failures, and protects the generated PIN', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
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

test('WhatsApp Coexistence imports contacts and chronological history, and mirrors mobile replies once', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  await seedWorkspacesAndUsers(db);
  const objects = new Map<string, string>();
  const queue: { objectKey: string }[] = [];
  const env = createTestEnv(db, {
    META_APP_SECRET: 'coexistence-app-secret',
    META_APP_SECRETS: '',
    WA_IMPORT: {
      send: async (value: { objectKey: string }) => {
        queue.push(value);
      },
    } as unknown as Env['WA_IMPORT'],
    MEDIA_BUCKET: {
      put: async (key: string, value: string) => {
        objects.set(key, value);
      },
      head: async (key: string) => (objects.has(key) ? {} : null),
      get: async (key: string) =>
        objects.has(key) ? { json: async () => JSON.parse(objects.get(key)!) } : null,
      delete: async (key: string | string[]) => {
        for (const item of [key].flat()) objects.delete(item);
      },
    } as unknown as R2Bucket,
  });
  const cookie = await loginAndGetCookie(env, 'admin@alpha.com', 'secret123');
  const beta = await loginAndGetCookie(env, 'admin@beta.com', 'other123');
  const customer = '5511999991234',
    owner = '5511987654321',
    phoneId = '123456',
    waba = '543210';
  // Anotado logo depois da conexão, mais abaixo.
  let timestamp = 0;
  const api = (path: string, body?: unknown, session = cookie) =>
    worker.fetch(
      new Request('https://pazo.test' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: session,
          'content-type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
    );
  const secret = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env.META_APP_SECRET!),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const deliver = async (field: string, value: unknown, time = timestamp, id = waba) => {
    const raw = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id, time, changes: [{ field, value }] }],
    });
    const signature = Buffer.from(
      await crypto.subtle.sign('HMAC', secret, new TextEncoder().encode(raw)),
    ).toString('hex');
    const result = await worker.fetch(
      new Request('https://pazo.test/webhook', {
        method: 'POST',
        headers: { 'x-hub-signature-256': 'sha256=' + signature },
        body: raw,
      }),
      env,
    );
    assert.equal(result.status, 200);
  };
  const drain = async () => {
    let count = 0;
    while (queue.length) {
      assert.ok(++count < 40);
      await worker.queue(
        {
          queue: 'pazo-whatsapp-import',
          messages: [
            {
              body: queue.shift(),
              attempts: 1,
              ack() {},
              retry() {
                assert.fail('Import unexpectedly retried');
              },
            },
          ],
        } as unknown as MessageBatch<QueueJob>,
        env,
      );
    }
  };
  const requestKinds: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    if (url.includes('/oauth/access_token'))
      return Response.json({ access_token: 'coexistence-token' });
    if (url.includes('/debug_token'))
      return Response.json({
        data: {
          app_id: env.META_APP_ID,
          is_valid: true,
          scopes: ['whatsapp_business_messaging', 'whatsapp_business_management'],
        },
      });
    if (url.includes('/phone_numbers?')) return Response.json({ data: [{ id: phoneId }] });
    if (url.includes('/subscribed_apps')) return Response.json({ success: true });
    if (url.includes('/register')) assert.fail('Coexistence must not register or rotate PIN');
    if (url.endsWith('/987654'))
      return Response.json({
        url: 'https://lookaside.fbsbx.com/coexistence-photo',
        mime_type: 'image/jpeg',
      });
    if (url.endsWith('/coexistence-photo'))
      return new Response(new Uint8Array([255, 216, 255]), {
        headers: { 'content-type': 'image/jpeg' },
      });
    if (url.includes('/smb_app_data')) {
      const kind = JSON.parse(String(init?.body)).sync_type;
      requestKinds.push(kind);
      return Response.json({ request_id: 'req-' + kind });
    }
    return Response.json({
      id: phoneId,
      platform_type: 'CLOUD_API',
      status: 'CONNECTED',
      display_phone_number: '+' + owner,
      is_on_biz_app: true,
    });
  }) as typeof fetch;

  try {
    const path = '/api/channels/whatsapp/embedded-signup';
    const { attempt_id } = (await (await api(path + '/start', {})).json()) as any;
    const response = await api(path, {
      attempt_id,
      code: 'sample',
      phone_number_id: phoneId,
      is_on_biz_app: true,
      messaging_account_ids: [waba],
    });
    assert.equal(response.status, 200);
    assert.equal(((await response.json()) as any).whatsapp.connection_mode, 'coexistence');
    await processWhatsAppSyncRequests(env);
    assert.deepEqual(requestKinds, ['smb_app_state_sync', 'history']);
    await processWhatsAppSyncRequests(env);
    assert.equal(requestKinds.length, 2);
    // A Meta só entrega eventos depois da conexão, então o horário deles é anotado agora.
    // Anotado antes, uma virada de segundo durante a conexão fazia o webhook descartar os
    // eventos como anteriores a ela, e o teste falhava de vez em quando.
    timestamp = Math.floor(Date.now() / 1000);
    const metadata = { phone_number_id: phoneId, display_phone_number: '+55 11 98765-4321' };
    await deliver('smb_app_state_sync', {
      metadata,
      state_sync: [
        {
          type: 'contact',
          action: 'add',
          metadata: { timestamp },
          contact: { phone_number: customer, full_name: 'Maria Oliveira' },
        },
      ],
    });
    const conversation = await ensureConversation(
      env.DB,
      'clinica-a',
      'whatsapp',
      phoneId,
      customer,
    );
    const newer = await db
      .prepare(`INSERT INTO messages(tenant_id,channel,channel_account_id,conversation_id,direction,
      body,status,created_at,provider_received_at) VALUES('clinica-a','whatsapp',?1,?2,'in','Atual','received',?3,?3) RETURNING id`)
      .bind(
        conversation.channel_account_id,
        conversation.id,
        new Date((timestamp - 5) * 1000).toISOString(),
      )
      .first<number>('id');
    await db
      .prepare('UPDATE conversations SET last_inbound_msg_id=?2,reply_scheduled_for=?3 WHERE id=?1')
      .bind(conversation.id, newer, Date.now() + 30_000)
      .run();

    const echo = (id: string, time: number) => ({
      metadata,
      message_echoes: [
        {
          id,
          from: owner,
          to: customer,
          timestamp: time,
          type: 'text',
          text: { body: 'Respondi pelo celular' },
        },
      ],
    });
    await deliver('smb_message_echoes', echo('wamid-older', timestamp - 10));
    assert.ok(
      await db
        .prepare('SELECT reply_scheduled_for FROM conversations WHERE id=?1')
        .bind(conversation.id)
        .first('reply_scheduled_for'),
    );
    await deliver('smb_message_echoes', echo('wamid-human', timestamp));
    await deliver('smb_message_echoes', echo('wamid-human', timestamp));
    const state = await db
      .prepare('SELECT reply_scheduled_for,reply_epoch,ai_paused FROM conversations WHERE id=?1')
      .bind(conversation.id)
      .first<any>();
    assert.deepEqual({ ...state }, { reply_scheduled_for: null, reply_epoch: 1, ai_paused: 0 });

    const chunk = (first: number, total: number, progress: number) => ({
      metadata,
      history: [
        {
          metadata: { phase: 1, chunk_order: first, progress },
          threads: [
            {
              id: customer,
              messages: Array.from({ length: total }, (_, index) => ({
                id: 'wamid-history-' + (first + index),
                from: customer,
                timestamp: timestamp - 1000 + first + index,
                type: 'text',
                text: { body: 'Antiga ' + (first + index) },
              })),
            },
          ],
        },
      ],
    });
    await deliver('history', chunk(100, 5, 100));
    await deliver('history', chunk(0, 100, 90));
    await deliver('history', chunk(0, 100, 90));
    await drain();
    assert.equal(objects.size, 0);
    await processWhatsAppSyncRequests(env);
    const status = ((await (await api('/api/channels/whatsapp/status')).json()) as any).whatsapp;
    assert.equal(status.sync.find((s: any) => s.kind === 'history').status, 'complete');
    const after = await db
      .prepare('SELECT count(*) AS count FROM messages WHERE message_origin=?1')
      .bind('history')
      .first<number>('count');
    assert.equal(after, 105);
    assert.equal(
      await db
        .prepare("SELECT count(*) AS count FROM messages WHERE message_origin='business_app'")
        .first<number>('count'),
      2,
    );
    assert.equal(
      await db.prepare('SELECT count(*) AS count FROM tracking_events').first<number>('count'),
      0,
    );

    const messages = '/api/channels/whatsapp/conversations/' + conversation.id + '/messages';
    const newest = (await (await api(messages)).json()) as any;
    assert.equal(newest.messages.length, 100);
    assert.equal(newest.messages.at(-1).body, 'Respondi pelo celular');
    assert.ok(newest.before);
    const older = (await (await api(messages + '?before=' + newest.before)).json()) as any;
    assert.equal(older.messages.length, 8);
    assert.equal(older.messages[0].body, 'Antiga 0');
    const contacts = '/api/channels/whatsapp/conversations/contacts?q=Maria';
    assert.equal(((await (await api(contacts)).json()) as any).contacts[0].contact_id, customer);
    assert.deepEqual(((await (await api(contacts, undefined, beta)).json()) as any).contacts, []);
    const openContact = '/api/channels/whatsapp/conversations/contacts';
    const selected = { contact_id: customer };
    await assertNotFoundWithoutChanges(
      db,
      () => api(openContact, selected, beta),
      'POST ' + openContact,
    );
    assert.deepEqual(await (await api(openContact, selected)).json(), {
      conversation_id: conversation.id,
    });

    const imageId = 'wamid-imported-image';
    await deliver('history', {
      metadata,
      messages: [{ id: imageId, type: 'image', image: { id: '987654', caption: 'Foto antiga' } }],
    });
    await drain();
    await deliver('history', {
      metadata,
      history: [
        {
          threads: [
            {
              id: customer,
              messages: [
                {
                  id: imageId,
                  from: customer,
                  timestamp: timestamp - 90,
                  type: 'media_placeholder',
                },
              ],
            },
          ],
        },
      ],
    });
    await drain();
    const attachment = await db
      .prepare('SELECT media_type,media_key,body FROM messages WHERE external_message_id=?1')
      .bind(imageId)
      .first<any>();
    assert.equal(attachment.media_type, 'image');
    assert.equal(attachment.body, 'Foto antiga');
    assert.ok(objects.has(attachment.media_key));

    await db.prepare("UPDATE whatsapp_sync SET status='syncing' WHERE kind='history'").run();
    await deliver('history', { metadata, history: [{ errors: [{ code: 2593109 }] }] });
    await drain();
    const declined = ((await (await api('/api/channels/whatsapp/status')).json()) as any).whatsapp;
    assert.equal(declined.sync.find((s: any) => s.kind === 'history').status, 'declined');
    assert.equal(declined.health_status, 'connected');
    await deliver('history', chunk(110, 5, 100));
    assert.equal(queue.length, 0, 'A recusa deve bloquear qualquer lote de histórico posterior.');

    await deliver(
      'account_update',
      { event: 'PARTNER_REMOVED', waba_info: { waba_id: waba } },
      timestamp + 5,
      '999999',
    );
    const offboarded = ((await (await api('/api/channels/whatsapp/status')).json()) as any)
      .whatsapp;
    assert.equal(offboarded.health_status, 'disconnected');
    assert.equal(offboarded.has_custom_token, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('mobile replies preserve an unreferenced new turn with the same timestamp regardless of delivery order', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const env = createTestEnv(db);
  const phone = '123456',
    waba = '543210',
    contact = '5511999991234';
  const bsuid = 'BR.123456a';
  const second = Math.floor(Date.now() / 1000) - 10;
  const connectedAt = new Date((second - 60) * 1000).toISOString();
  await db.prepare(`INSERT INTO tenants(id,name) VALUES('demo','Demo')`).run();
  connectWhatsAppFixture(db.sqlite, 'demo', {
    phone,
    waba,
    mode: 'coexistence',
    health: 'connected',
    connectedAt,
    token: 'token',
    aiEnabled: true,
  });
  const conversation = await ensureConversation(env.DB, 'demo', 'whatsapp', phone, contact);
  const due = Date.now() + 60_000;
  const inbound = (id: string, timestamp: number) =>
    recordWhatsAppInbound(
      env.DB,
      conversation,
      {
        phoneNumberId: phone,
        from: contact,
        channel: 'whatsapp' as const,
        waMessageId: id,
        type: 'text',
        text: id,
        timestamp,
      },
      id,
      due,
      true,
      0,
    );
  const echo = (id: string, timestamp: number, replyTo?: string, knownPhone?: string) =>
    receiveWhatsAppCoexistence(env, {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: waba,
          time: second,
          changes: [
            {
              field: 'smb_message_echoes',
              value: {
                metadata: { phone_number_id: phone },
                message_echoes: [
                  {
                    id,
                    to: knownPhone,
                    to_user_id: bsuid,
                    timestamp,
                    type: 'text',
                    text: { body: 'Resposta pelo celular' },
                    ...(replyTo ? { context: { id: replyTo } } : {}),
                  },
                ],
              },
            },
          ],
        },
      ],
    });
  const state = () =>
    db
      .prepare(
        'SELECT last_inbound_msg_id,reply_scheduled_for,reply_epoch FROM conversations WHERE id=?1',
      )
      .bind(conversation.id)
      .first();
  const status = (id: string) =>
    db.prepare('SELECT status FROM messages WHERE external_message_id=?1').bind(id).first('status');

  await inbound('pergunta-anterior', second - 3);
  const next = await inbound('nova-pergunta', second - 2);
  await echo('resposta-anterior', second - 2, undefined, contact);
  await echo('resposta-anterior', second - 2);
  await echo('resposta-com-citacao-anterior', second - 1, 'pergunta-anterior');
  assert.equal(await status('pergunta-anterior'), 'answered');
  assert.equal(await status('nova-pergunta'), 'received');
  assert.deepEqual(
    { ...(await state()) },
    { last_inbound_msg_id: next?.id, reply_scheduled_for: due, reply_epoch: 0 },
  );

  await echo('resposta-citando-nova', second - 2, 'nova-pergunta');
  await echo('resposta-citando-nova', second - 2, 'nova-pergunta');
  assert.equal(await status('nova-pergunta'), 'answered');
  assert.deepEqual(
    { ...(await state()) },
    { last_inbound_msg_id: next?.id, reply_scheduled_for: null, reply_epoch: 1 },
  );

  await echo('resposta-primeiro', second);
  assert.equal((await inbound('webhook-depois-empate', second))?.status, 'received');
  assert.equal((await inbound('webhook-depois-antiga', second - 1))?.status, 'answered');
  await echo('resposta-com-citacao-primeiro', second, 'webhook-depois-citada');
  assert.equal((await inbound('webhook-depois-citada', second))?.status, 'answered');
  assert.equal(await status('webhook-depois-empate'), 'received');
  assert.equal(
    await db
      .prepare('SELECT count(*) AS n FROM conversations WHERE tenant_id=?1')
      .bind('demo')
      .first('n'),
    1,
  );
});

test('Password reset flow: request code via email and reset password securely', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), 'migrations'));
  await seedWorkspacesAndUsers(db);

  let sentEmail: any = null;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any) => {
    if (String(input) === 'https://api.resend.com/emails') {
      sentEmail = JSON.parse(String(init.body));
      return Response.json({ id: 'resend_msg_123' });
    }
    return originalFetch(input, init);
  }) as any;

  try {
    const env = createTestEnv(db, { RESEND_API_KEY: 'resend_test_key' });

    // 1. Request password reset for valid user
    const forgotRes = await worker.fetch(
      new Request('https://pazo.test/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'admin@alpha.com' }),
      }),
      env,
    );
    assert.equal(forgotRes.status, 200);
    const forgotData = (await forgotRes.json()) as any;
    assert.equal(forgotData.success, true);
    assert.ok(sentEmail);
    assert.equal(sentEmail.to[0], 'admin@alpha.com');

    // Extract the 6-digit code from email subject or body
    const codeMatch = sentEmail.subject.match(/\d{6}/);
    assert.ok(codeMatch);
    const code = codeMatch[0];

    // 2. Reject reset with invalid code
    const invalidResetRes = await worker.fetch(
      new Request('https://pazo.test/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@alpha.com',
          code: '000000',
          newPassword: 'nova_senha_super_segura_123',
        }),
      }),
      env,
    );
    assert.equal(invalidResetRes.status, 400);

    // 3. Reject reset with short password
    const shortPassRes = await worker.fetch(
      new Request('https://pazo.test/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@alpha.com',
          code,
          newPassword: 'short',
        }),
      }),
      env,
    );
    assert.equal(shortPassRes.status, 400);

    // 4. Successful reset with valid code and password
    const validResetRes = await worker.fetch(
      new Request('https://pazo.test/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@alpha.com',
          code,
          newPassword: 'nova_senha_super_segura_123',
        }),
      }),
      env,
    );
    assert.equal(validResetRes.status, 200);
    const resetData = (await validResetRes.json()) as any;
    assert.equal(resetData.success, true);

    // 5. Code cannot be reused
    const reuseRes = await worker.fetch(
      new Request('https://pazo.test/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@alpha.com',
          code,
          newPassword: 'outra_senha_qualquer_123',
        }),
      }),
      env,
    );
    assert.equal(reuseRes.status, 400);

    // 6. Login with new password works
    const loginRes = await worker.fetch(
      new Request('https://pazo.test/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@alpha.com',
          password: 'nova_senha_super_segura_123',
        }),
      }),
      env,
    );
    assert.equal(loginRes.status, 200);
    const loginData = (await loginRes.json()) as any;
    assert.equal(loginData.success, true);
    assert.equal(loginData.user.email, 'admin@alpha.com');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
