import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../src/index';
import {
  generateUserSlug,
  generateWorkspaceSlug,
  isUserSlug,
  isWorkspaceSlug,
} from '../../src/shared/slug';
import { MockD1Database } from '../helpers/d1-mock';
import {
  createSessionToken,
  decryptEncryptedTenantTokenForEnv,
  encryptTenantTokenForEnv,
  makeSessionCookie,
  verifySessionToken,
} from '../../src/account/auth';
import { testDb } from '../helpers/fixtures';
import { createTestEnv, registerTestAccount } from '../helpers/registration-fixtures';

test('Slug generation format and validation', () => {
  const userSlug = generateUserSlug();
  assert.ok(userSlug.startsWith('u_'));
  assert.ok(isUserSlug(userSlug), `Expected ${userSlug} to be valid user slug`);
  assert.ok(!isWorkspaceSlug(userSlug));

  const wsSlug = generateWorkspaceSlug();
  assert.ok(wsSlug.startsWith('ws_'));
  assert.ok(isWorkspaceSlug(wsSlug), `Expected ${wsSlug} to be valid workspace slug`);
  assert.ok(!isUserSlug(wsSlug));
});

test('Email code is required once and registration starts without business data', async () => {
  const db = testDb();
  const env = createTestEnv(db, { RESEND_API_KEY: 'test-key' });
  const originalFetch = globalThis.fetch;
  let sentCode = '';
  globalThis.fetch = async (_input, init) => {
    const message = JSON.parse(String(init?.body));
    sentCode = String(message.text).match(/\b\d{6}\b/)?.[0] || '';
    return new Response(JSON.stringify({ id: 'email-test' }), { status: 200 });
  };
  try {
    const email = 'nova@exemplo.com';
    const send = await worker.fetch(
      new Request('https://pazo.test/api/auth/register/code', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email }),
      }),
      env,
    );
    assert.equal(send.status, 200);
    assert.match(sentCode, /^\d{6}$/);
    const noProof = await worker.fetch(
      new Request('https://pazo.test/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password: 'password123', confirmPassword: 'password123' }),
      }),
      env,
    );
    assert.equal(noProof.status, 403);
    const wrong = await worker.fetch(
      new Request('https://pazo.test/api/auth/register/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, code: '000000' }),
      }),
      env,
    );
    assert.equal(wrong.status, 400);
    const verified = await worker.fetch(
      new Request('https://pazo.test/api/auth/register/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, code: sentCode }),
      }),
      env,
    );
    assert.equal(verified.status, 200);
    const verificationToken = ((await verified.json()) as any).verificationToken;
    const body = JSON.stringify({
      email,
      password: 'password123',
      confirmPassword: 'password123',
      verificationToken,
      adminName: 'Nome ignorado',
      businessKind: 'clinic',
    });
    const created = await worker.fetch(
      new Request('https://pazo.test/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      }),
      env,
    );
    assert.equal(created.status, 201);
    assert.equal(
      (await db.prepare('SELECT count(*) AS n FROM tenants').first<{ n: number }>())?.n,
      0,
    );
    assert.equal(
      (
        await db
          .prepare('SELECT name FROM users WHERE email = ?1')
          .bind(email)
          .first<{ name: string }>()
      )?.name,
      '',
    );
    assert.equal(
      (
        await db
          .prepare('SELECT count(*) AS n FROM registration_verifications')
          .first<{ n: number }>()
      )?.n,
      0,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('User registration lands on /:userSlug/dashboard and /home redirects to user slug', async () => {
  const db = testDb();
  const env = createTestEnv(db);

  // Register User 1
  const regRes = await registerTestAccount(env, 'dona@alpha.com', 'password123');
  assert.equal(regRes.status, 201);
  const regData = (await regRes.json()) as any;
  assert.ok(regData.success);
  assert.ok(regData.userSlug);
  assert.ok(isUserSlug(regData.userSlug));
  assert.equal(regData.redirect, `/${regData.userSlug}/dashboard`);

  const cookie = regRes.headers.get('set-cookie') || '';
  const match = cookie.match(/auth_session=([^;]+)/);
  assert.ok(match, 'Expected auth_session cookie');

  // Visiting /home redirects to /:userSlug/dashboard
  const homeRedirect = await worker.fetch(
    new Request('https://pazo.test/home', { headers: { 'X-Requested-With': 'Pazo', cookie } }),
    env,
  );
  assert.equal(homeRedirect.status, 302);
  assert.equal(
    homeRedirect.headers.get('location'),
    `https://pazo.test/${regData.userSlug}/dashboard`,
  );

  // Visiting /:userSlug/dashboard renders the home page HTML
  const homeRes = await worker.fetch(
    new Request(`https://pazo.test/${regData.userSlug}/dashboard`, {
      headers: { 'X-Requested-With': 'Pazo', cookie },
    }),
    env,
  );
  assert.equal(homeRes.status, 200);
  const homeHtml = await homeRes.text();
  assert.match(homeHtml, /<title>Meus negócios \| Pazo<\/title>/);
  assert.ok(!homeHtml.includes('Dona Alpha'));
  assert.equal(
    (
      await db
        .prepare('SELECT name FROM users WHERE email = ?1')
        .bind('dona@alpha.com')
        .first<{ name: string }>()
    )?.name,
    '',
  );
  assert.match(homeHtml, /"workspaceSlug":""/);

  // Visiting /login while authenticated redirects to /:userSlug/dashboard
  const loginVisit = await worker.fetch(
    new Request('https://pazo.test/login', { headers: { 'X-Requested-With': 'Pazo', cookie } }),
    env,
  );
  assert.equal(loginVisit.status, 302);
  assert.equal(
    loginVisit.headers.get('location'),
    `https://pazo.test/${regData.userSlug}/dashboard`,
  );
});

test('Auth fails closed when AUTH_SECRET is missing or blank (no hardcoded fallback)', async () => {
  const sampleUser = {
    userId: 1,
    userSlug: 'u_test',
    tenantId: 't1',
    activeWorkspaceSlug: 'ws1',
    email: 'a@b.com',
    name: 'User',
    role: 'user',
  };

  await assert.rejects(() => createSessionToken(sampleUser, undefined), /AUTH_SECRET_MISSING/);
  await assert.rejects(() => createSessionToken(sampleUser, '   '), /AUTH_SECRET_MISSING/);

  // Forged token signed with the former public fallback secret must never validate
  const legacyForged = await createSessionToken(
    sampleUser,
    'odonto_ai_secret_jwt_hmac_2026_super_key',
  );
  assert.equal(await verifySessionToken(legacyForged, undefined), null);
  assert.equal(await verifySessionToken(legacyForged, '   '), null);

  const db = new MockD1Database();
  const envWithoutSecret = {
    ...createTestEnv(db),
    AUTH_SECRET: undefined,
    TOKEN_ENCRYPTION_KEY: undefined,
  };
  const loginRes = await worker.fetch(
    new Request('https://pazo.test/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'a@b.com', password: 'password123' }),
    }),
    envWithoutSecret,
  );
  assert.equal(loginRes.status, 503);

  const meRes = await worker.fetch(
    new Request('https://pazo.test/api/auth/me', {
      headers: { 'X-Requested-With': 'Pazo', cookie: makeSessionCookie(legacyForged, false) },
    }),
    envWithoutSecret,
  );
  assert.equal(meRes.status, 401);

  await assert.rejects(
    () => encryptTenantTokenForEnv('meta_token', envWithoutSecret),
    /TOKEN_ENCRYPTION_KEY_MISSING/,
  );
  const encrypted = await encryptTenantTokenForEnv('meta_token', createTestEnv(db));
  assert.equal(await decryptEncryptedTenantTokenForEnv(encrypted, envWithoutSecret), null);
});
