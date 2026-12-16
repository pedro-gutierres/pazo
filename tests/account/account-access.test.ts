import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../src/index';
import {
  hashPassword,
  verifyPassword,
  decryptTenantToken,
  encryptTenantToken,
} from '../../src/account/auth';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';
import { testDb } from '../helpers/fixtures';
import { createTestEnv } from '../helpers/registration-fixtures';
import { loginAndGetCookie, seedWorkspacesAndUsers } from '../helpers/clinic-fixtures';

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
  const db = testDb();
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
  const db = testDb();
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
  const db = testDb();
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

test('Password reset flow: request code via email and reset password securely', async () => {
  const db = testDb();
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
