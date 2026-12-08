import test from 'node:test';
import { testWorkspaceBodyFor } from '../helpers/workspace-create';
import assert from 'node:assert/strict';
import path from 'node:path';
import worker from '../../src/index';
import {
  generateUserSlug,
  generateWorkspaceSlug,
  isUserSlug,
  isWorkspaceSlug,
} from '../../src/shared/slug';
import type { Env } from '../../src/shared/types';
import { MockD1Database } from '../helpers/d1-mock';
import { getTenantById } from '../../src/app/tenant-repo';
import { createRegistrationVerification } from '../../src/account/registration-verification';
import { reservePlanUsage, planUsage } from '../../src/billing/plans';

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

async function registerTestAccount(env: Env, email: string, password = 'password123') {
  const code = await createRegistrationVerification(env.DB, email.toLowerCase(), env.AUTH_SECRET!);
  const verify = await worker.fetch(
    new Request('https://pazo.test/api/auth/register/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, code }),
    }),
    env,
  );
  assert.equal(verify.status, 200);
  const verificationToken = ((await verify.json()) as any).verificationToken;
  return worker.fetch(
    new Request('https://pazo.test/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, confirmPassword: password, verificationToken }),
    }),
    env,
  );
}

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
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), 'migrations'));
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
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), 'migrations'));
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

test('Multi-workspace creation, isolation, settings and member management', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), 'migrations'));
  const env = createTestEnv(db);

  // 1. Register Owner
  const regOwner = await registerTestAccount(env, 'owner@clinicas.com', 'password123');
  assert.equal(regOwner.status, 201);
  const ownerData = (await regOwner.json()) as any;
  const ownerCookie = regOwner.headers.get('set-cookie')!;
  const ownerSlug = ownerData.userSlug;

  // 2. Owner creates Workspace 1 (Odontologia)
  const createWs1 = await worker.fetch(
    new Request('https://pazo.test/api/workspaces', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ownerCookie,
      },
      body: JSON.stringify(
        testWorkspaceBodyFor(
          'test_auth_secret_for_unit_tests_32chars',
          'Odonto Matriz',
          undefined,
          {
            agenda: true,
            tracking: false,
            health: true,
          },
        ),
      ),
    }),
    env,
  );
  assert.equal(createWs1.status, 201);
  const ws1Data = (await createWs1.json()) as any;
  assert.ok(ws1Data.workspace.slug.startsWith('ws_'));
  const ws1Slug = ws1Data.workspace.slug;
  const ws1Id = ws1Data.workspace.id;
  const newWorkspace = (await getTenantById(env.DB, ws1Id))!;
  assert.equal(newWorkspace.agenda_ready_at, null);
  assert.deepEqual(JSON.parse(newWorkspace.business_profile), { business_name: 'Odonto Matriz' });
  assert.equal(
    (
      await db
        .prepare('SELECT count(*) AS n FROM business_people WHERE tenant_id = ?1')
        .bind(ws1Id)
        .first<{ n: number }>()
    )?.n,
    1,
  );
  assert.equal(
    (
      await db
        .prepare('SELECT count(*) AS n FROM agenda_schedules WHERE tenant_id = ?1')
        .bind(ws1Id)
        .first<{ n: number }>()
    )?.n,
    0,
  );

  await db
    .prepare(`UPDATE users SET plan_tier='pro',plan_offer_id='pro-v1',subscription_ends_at=?1
    WHERE email='owner@clinicas.com'`)
    .bind(new Date(Date.now() + 86400000).toISOString())
    .run();

  // 3. Owner creates Workspace 2 (Estética)
  const createWs2 = await worker.fetch(
    new Request('https://pazo.test/api/workspaces', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ownerCookie,
      },
      body: JSON.stringify(
        testWorkspaceBodyFor(
          'test_auth_secret_for_unit_tests_32chars',
          'Estética Harmonização',
          undefined,
          { followup: true },
        ),
      ),
    }),
    env,
  );
  assert.equal(createWs2.status, 201);
  const ws2Data = (await createWs2.json()) as any;
  assert.ok(ws2Data.workspace.slug.startsWith('ws_'));
  const ws2Slug = ws2Data.workspace.slug;

  // 4. List workspaces for Owner
  const listWs = await worker.fetch(
    new Request('https://pazo.test/api/workspaces', {
      headers: { 'X-Requested-With': 'Pazo', cookie: ownerCookie },
    }),
    env,
  );
  assert.equal(listWs.status, 200);
  const listData = (await listWs.json()) as any;
  assert.equal(listData.workspaces.length, 2);
  assert.ok(listData.workspaces.every((w: any) => w.is_owner === true));
  assert.equal(
    listData.workspaces.find((workspace: any) => workspace.slug === ws1Slug).modules.followup,
    false,
  );
  assert.equal(
    listData.workspaces.find((workspace: any) => workspace.slug === ws2Slug).modules.followup,
    true,
  );

  // 5. Access Workspace 1 via slug route: /:ownerSlug/:ws1Slug
  const ws1Access = await worker.fetch(
    new Request(`https://pazo.test/${ownerSlug}/${ws1Slug}`, {
      headers: { 'X-Requested-With': 'Pazo', cookie: ownerCookie },
    }),
    env,
  );
  assert.equal(ws1Access.status, 200);
  const ws1Cookie = ws1Access.headers.get('set-cookie') || ownerCookie;
  const ws1Html = await ws1Access.text();
  assert.ok(ws1Html.includes(`"workspaceSlug":"${ws1Slug}"`));
  assert.ok(ws1Html.includes('id="dashboardRoot"'));

  // 6. Check /api/business/profile for Workspace 1
  const profileWs1 = await worker.fetch(
    new Request('https://pazo.test/api/business/profile', {
      headers: { 'X-Requested-With': 'Pazo', cookie: ws1Cookie, 'X-Workspace-Slug': ws1Slug },
    }),
    env,
  );
  assert.equal(profileWs1.status, 200);
  const p1Data = (await profileWs1.json()) as any;
  assert.equal(p1Data.business.name, 'Odonto Matriz');
  assert.equal(p1Data.isOwner, true);
  assert.equal(p1Data.workspaceSlug, ws1Slug);

  // 7. Owner updates Workspace 1 name via settings API
  const updateWs1 = await worker.fetch(
    new Request('https://pazo.test/api/workspace/settings', {
      method: 'PATCH',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ws1Cookie,
        'X-Workspace-Slug': ws1Slug,
      },
      body: JSON.stringify({
        name: 'Odonto Matriz Prime',
        modules: { agenda: false, health: true },
        preset_id: 'consultive_leads',
      }),
    }),
    env,
  );
  assert.equal(updateWs1.status, 200);

  // 8. Owner gets Workspace 1 settings
  const getSettings = await worker.fetch(
    new Request('https://pazo.test/api/workspace/settings', {
      headers: { 'X-Requested-With': 'Pazo', cookie: ws1Cookie, 'X-Workspace-Slug': ws1Slug },
    }),
    env,
  );
  assert.equal(getSettings.status, 200);
  const editedWorkspace = ((await getSettings.clone().json()) as any).workspace;
  // O modelo fica travado: a edição renomeia, mas não desliga a Agenda nem troca o tipo.
  assert.equal(editedWorkspace.preset_id, 'agenda_services_products');
  assert.deepEqual(editedWorkspace.modules, {
    agenda: true,
    crm: true,
    followup: false,
    tracking: false,
    health: true,
  });
  assert.equal(editedWorkspace.access_token_enc, undefined);

  const settingsData = (await getSettings.json()) as any;
  assert.equal(settingsData.workspace.name, 'Odonto Matriz Prime');
  assert.equal(settingsData.workspace.is_owner, true);
  assert.equal(settingsData.members, undefined);
  assert.equal(settingsData.invites, undefined);

  // 9. Register a second user (Staff/Colleague)
  const regUser2 = await registerTestAccount(env, 'dra.carla@parceira.com', 'password456');
  assert.equal(regUser2.status, 201);
  const user2Data = (await regUser2.json()) as any;
  const user2Cookie = regUser2.headers.get('set-cookie')!;
  const user2Slug = user2Data.userSlug;

  // User 2 initially has 0 workspaces
  const user2ListBefore = await worker.fetch(
    new Request('https://pazo.test/api/workspaces', {
      headers: { 'X-Requested-With': 'Pazo', cookie: user2Cookie },
    }),
    env,
  );
  assert.equal(user2ListBefore.status, 200);
  assert.equal(((await user2ListBefore.json()) as any).workspaces.length, 0);

  // User 2 cannot access Workspace 1 yet (403)
  const user2Forbidden = await worker.fetch(
    new Request(`https://pazo.test/${user2Slug}/${ws1Slug}`, {
      headers: { 'X-Requested-With': 'Pazo', cookie: user2Cookie },
    }),
    env,
  );
  assert.equal(user2Forbidden.status, 403);

  // 10. Owner creates a team portal and invites User 2 to Workspace 1 via /api/team
  const createTeam = await worker.fetch(
    new Request('https://pazo.test/api/team', {
      method: 'PUT',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ws1Cookie,
      },
      body: JSON.stringify({ name: 'Odonto Matriz', slug: 'odonto-matriz' }),
    }),
    env,
  );
  assert.equal(createTeam.status, 201);

  const inviteRes = await worker.fetch(
    new Request('https://pazo.test/api/team/invites', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ws1Cookie,
      },
      body: JSON.stringify({
        name: 'Dra. Carla',
        email: 'dra.carla@parceira.com',
        role: 'member',
        all_workspaces: false,
        workspace_ids: [ws1Id],
      }),
    }),
    env,
  );
  assert.equal(inviteRes.status, 201);
  const invitePayload = (await inviteRes.json()) as any;
  const inviteToken = String(invitePayload.inviteUrl).split('/convite/')[1];
  assert.ok(inviteToken);

  // Rotas legadas de membros/convites por workspace foram removidas
  const legacyMembers = await worker.fetch(
    new Request('https://pazo.test/api/workspace/members', {
      headers: { 'X-Requested-With': 'Pazo', cookie: ws1Cookie, 'X-Workspace-Slug': ws1Slug },
    }),
    env,
  );
  assert.equal(legacyMembers.status, 404);

  // Antes do aceite, User 2 não consegue logar no subdomínio da equipe
  const teamOrigin = 'https://odonto-matriz.pazo.dev';
  const pendingLogin = await worker.fetch(
    new Request(`${teamOrigin}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'dra.carla@parceira.com', password: 'password456' }),
    }),
    env,
  );
  assert.equal(pendingLogin.status, 403);

  // User 2 aceita convite no subdomínio da equipe confirmando sua senha existente
  const acceptRes = await worker.fetch(
    new Request(`${teamOrigin}/api/team/invite/${inviteToken}/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'password456' }),
    }),
    env,
  );
  assert.equal(acceptRes.status, 200);
  const user2TeamCookie = acceptRes.headers.get('set-cookie')!.split(';')[0];

  // No domínio principal (pazo.dev), User 2 continua vendo apenas negócios próprios (0)
  const mainList = await worker.fetch(
    new Request('https://pazo.test/api/workspaces', {
      headers: { 'X-Requested-With': 'Pazo', cookie: user2Cookie },
    }),
    env,
  );
  assert.equal(((await mainList.json()) as any).workspaces.length, 0);

  // No subdomínio da equipe, User 2 lista e acessa Workspace 1
  const user2ListAfter = await worker.fetch(
    new Request(`${teamOrigin}/api/workspaces`, {
      headers: { 'X-Requested-With': 'Pazo', cookie: user2TeamCookie },
    }),
    env,
  );
  assert.equal(user2ListAfter.status, 200);
  const u2WsList = ((await user2ListAfter.json()) as any).workspaces;
  assert.equal(u2WsList.length, 1);
  assert.equal(u2WsList[0].slug, ws1Slug);
  assert.equal(u2WsList[0].is_owner, false);
  assert.equal(u2WsList[0].role, 'member');

  const user2Access = await worker.fetch(
    new Request(`${teamOrigin}/${user2Slug}/${ws1Slug}`, {
      headers: { 'X-Requested-With': 'Pazo', cookie: user2TeamCookie },
    }),
    env,
  );
  assert.equal(user2Access.status, 200);
  const user2ActiveCookie = user2Access.headers.get('set-cookie')?.split(';')[0] || user2TeamCookie;

  for (const route of [
    '/api/business/profile',
    '/api/channels/whatsapp/status',
    '/api/business/config',
    '/api/billing',
    '/api/workspace/settings',
    '/api/team',
  ]) {
    const response = await worker.fetch(
      new Request(teamOrigin + route, {
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: user2ActiveCookie,
          'X-Workspace-Slug': ws1Slug,
        },
      }),
      env,
    );
    assert.equal(response.status, 403, route);
  }

  // User 2 cannot access Workspace 2 (Estética) owned by Owner
  const user2Ws2Blocked = await worker.fetch(
    new Request(`${teamOrigin}/${user2Slug}/${ws2Slug}`, {
      headers: { 'X-Requested-With': 'Pazo', cookie: user2ActiveCookie },
    }),
    env,
  );
  assert.equal(user2Ws2Blocked.status, 403);

  // 11. Owner revokes User 2 in /api/team
  const teamDetailsRes = await worker.fetch(
    new Request('https://pazo.test/api/team', {
      headers: { 'X-Requested-With': 'Pazo', cookie: ws1Cookie },
    }),
    env,
  );
  assert.equal(teamDetailsRes.status, 200);
  const teamDetails = (await teamDetailsRes.json()) as any;
  const user2Member = teamDetails.members.find((m: any) => m.email === 'dra.carla@parceira.com');
  assert.ok(user2Member, 'User 2 should be in team member list');

  const revokeRes = await worker.fetch(
    new Request(`https://pazo.test/api/team/members/${user2Member.id}`, {
      method: 'DELETE',
      headers: { 'X-Requested-With': 'Pazo', cookie: ws1Cookie },
    }),
    env,
  );
  assert.equal(revokeRes.status, 200);

  // Revocation takes effect immediately on the next request
  const user2RevokedApi = await worker.fetch(
    new Request(`${teamOrigin}/api/workspaces`, {
      headers: { 'X-Requested-With': 'Pazo', cookie: user2ActiveCookie },
    }),
    env,
  );
  assert.equal(user2RevokedApi.status, 401);
});

test('Gestor accepted via team portal manages granted workspaces without billing, team management or creating workspaces', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), 'migrations'));
  const env = createTestEnv(db);
  async function register(email: string) {
    const res = await registerTestAccount(env, email);
    assert.equal(res.status, 201);
    return res.headers.get('set-cookie')!;
  }

  const ownerCookie = await register('owner-invites@test.com');
  const created = await worker.fetch(
    new Request('https://pazo.test/api/workspaces', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ownerCookie,
      },
      body: JSON.stringify(
        testWorkspaceBodyFor(
          'test_auth_secret_for_unit_tests_32chars',
          'Clínica Convites',
          undefined,
        ),
      ),
    }),
    env,
  );
  assert.equal(created.status, 201);
  const createdBody = (await created.json()) as any;
  const workspaceId = createdBody.workspace.id;
  const workspaceSlug = createdBody.workspace.slug;

  assert.equal(
    (
      await worker.fetch(
        new Request('https://pazo.test/api/team', {
          method: 'PUT',
          headers: {
            'X-Requested-With': 'Pazo',
            'content-type': 'application/json',
            cookie: ownerCookie,
          },
          body: JSON.stringify({ name: 'Clínica Convites', slug: 'clinica-convites' }),
        }),
        env,
      )
    ).status,
    201,
  );

  const sendAdm = await worker.fetch(
    new Request('https://pazo.test/api/team/invites', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ownerCookie,
      },
      body: JSON.stringify({
        name: 'Bruno Gestor',
        email: 'admin-invites@test.com',
        role: 'admin',
        all_workspaces: false,
        workspace_ids: [workspaceId],
      }),
    }),
    env,
  );
  assert.equal(sendAdm.status, 201);
  const inviteToken = String(((await sendAdm.json()) as any).inviteUrl).split('/convite/')[1];

  const adminMainCookie = await register('admin-invites@test.com');
  const before = await worker.fetch(
    new Request('https://pazo.test/api/workspaces', {
      headers: { 'X-Requested-With': 'Pazo', cookie: adminMainCookie },
    }),
    env,
  );
  assert.equal(
    ((await before.json()) as any).workspaces.length,
    0,
    'registration must not accept pending invitations',
  );

  const teamOrigin = 'https://clinica-convites.pazo.dev';
  const wrongPwd = await worker.fetch(
    new Request(`${teamOrigin}/api/team/invite/${inviteToken}/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-password' }),
    }),
    env,
  );
  assert.equal(wrongPwd.status, 401);

  const accepted = await worker.fetch(
    new Request(`${teamOrigin}/api/team/invite/${inviteToken}/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'password123' }),
    }),
    env,
  );
  assert.equal(accepted.status, 200);
  const adminTeamCookie = accepted.headers.get('set-cookie')!.split(';')[0];

  const after = await worker.fetch(
    new Request(`${teamOrigin}/api/workspaces`, {
      headers: { 'X-Requested-With': 'Pazo', cookie: adminTeamCookie },
    }),
    env,
  );
  assert.equal(((await after.json()) as any).workspaces[0].role, 'admin');

  const adminRequest = (
    route: string,
    slug = workspaceSlug,
    method = 'GET',
    body?: object,
    origin = teamOrigin,
    cookie = adminTeamCookie,
  ) =>
    worker.fetch(
      new Request(origin + route, {
        method,
        headers: {
          'X-Requested-With': 'Pazo',
          cookie,
          'X-Workspace-Slug': slug,
          'content-type': 'application/json',
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      env,
    );

  assert.equal((await adminRequest('/api/workspace/settings')).status, 200);
  for (const route of ['/api/billing', '/api/billing/portal', '/api/team']) {
    assert.equal((await adminRequest(route)).status, 403, route);
  }
  const invited = ((await (await adminRequest('/api/auth/me')).json()) as any).user;
  assert.equal(invited.workspaceRole, 'admin');
  assert.equal(invited.canManageWorkspace, true);
  assert.equal(invited.canManageBilling, false);
  assert.equal(
    (
      await adminRequest('/api/workspace/operational', workspaceSlug, 'POST', {
        channel: 'whatsapp',
        enabled: false,
      })
    ).status,
    200,
  );
  // Creating a workspace is blocked inside the team portal
  assert.equal(
    (await adminRequest('/api/workspaces', workspaceSlug, 'POST', { name: 'Tentativa' })).status,
    403,
  );
  // On their own main account (pazo.dev), they can create and manage billing for their own business
  const own = await adminRequest(
    '/api/workspaces',
    '',
    'POST',
    testWorkspaceBodyFor('test_auth_secret_for_unit_tests_32chars', 'Negócio próprio', undefined),
    'https://pazo.test',
    adminMainCookie,
  );
  assert.equal(own.status, 201);
  const ownSlug = ((await own.json()) as any).workspace.slug;
  const ownAccount = (
    (await (
      await adminRequest(
        '/api/auth/me',
        ownSlug,
        'GET',
        undefined,
        'https://pazo.test',
        adminMainCookie,
      )
    ).json()) as any
  ).user;
  assert.equal(ownAccount.workspaceRole, 'owner');
  assert.equal(ownAccount.canManageBilling, true);
  assert.equal(
    (
      await adminRequest(
        '/api/billing',
        ownSlug,
        'GET',
        undefined,
        'https://pazo.test',
        adminMainCookie,
      )
    ).status,
    200,
  );
  assert.equal((await adminRequest('/api/auth/me', 'ws_missing')).status, 404);
});

test('Subscription and plan quotas aggregate to the workspace creator', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), 'migrations'));
  const env = createTestEnv(db);

  // Register Owner
  const regOwner = await registerTestAccount(env, 'dr.pagante@clinica.com', 'password123');
  const ownerData = (await regOwner.json()) as any;
  const ownerCookie = regOwner.headers.get('set-cookie')!;
  const ownerUserId = ownerData.user?.id || 1;

  // Create Workspace A
  const createWsA = await worker.fetch(
    new Request('https://pazo.test/api/workspaces', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ownerCookie,
      },
      body: JSON.stringify(
        testWorkspaceBodyFor('test_auth_secret_for_unit_tests_32chars', 'Unidade A', undefined),
      ),
    }),
    env,
  );
  const wsAData = (await createWsA.json()) as any;
  const wsAId = wsAData.workspace.id;
  const wsASlug = wsAData.workspace.slug;

  // Upgrade Owner to 'pro' plan on users table
  const now = new Date();
  const subEnds = new Date(now.getTime() + 30 * 86400000).toISOString();
  await db
    .prepare(
      "UPDATE users SET plan_tier = 'pro', plan_offer_id = 'pro-v1', commercial_status = 'active', subscription_ends_at = ?2, quota_anchor_at = ?3 WHERE id = ?1",
    )
    .bind(ownerUserId, subEnds, now.toISOString())
    .run();

  // Create Workspace B
  const createWsB = await worker.fetch(
    new Request('https://pazo.test/api/workspaces', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ownerCookie,
      },
      body: JSON.stringify(
        testWorkspaceBodyFor('test_auth_secret_for_unit_tests_32chars', 'Unidade B', undefined),
      ),
    }),
    env,
  );
  const wsBData = (await createWsB.json()) as any;
  const wsBId = wsBData.workspace.id;

  // Invite Member via Team Portal to Workspace A
  assert.equal(
    (
      await worker.fetch(
        new Request('https://pazo.test/api/team', {
          method: 'PUT',
          headers: {
            'X-Requested-With': 'Pazo',
            'content-type': 'application/json',
            cookie: ownerCookie,
          },
          body: JSON.stringify({ name: 'Clinica Pagante', slug: 'clinica-pagante' }),
        }),
        env,
      )
    ).status,
    201,
  );

  const memberInviteRes = await worker.fetch(
    new Request('https://pazo.test/api/team/invites', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ownerCookie,
      },
      body: JSON.stringify({
        name: 'Atendente',
        email: 'atendente@clinica.com',
        role: 'member',
        all_workspaces: false,
        workspace_ids: [wsAId],
      }),
    }),
    env,
  );
  assert.equal(memberInviteRes.status, 201);
  const memberInviteToken = String(((await memberInviteRes.json()) as any).inviteUrl).split(
    '/convite/',
  )[1];
  const billingAccept = await worker.fetch(
    new Request(`https://clinica-pagante.pazo.dev/api/team/invite/${memberInviteToken}/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'password123' }),
    }),
    env,
  );
  assert.equal(billingAccept.status, 200);
  const memberCookie = billingAccept.headers.get('set-cookie')!.split(';')[0];

  // Both workspaces inherit the 'pro' plan from owner user
  const tenantA = (await getTenantById(env.DB, wsAId))!;
  const tenantB = (await getTenantById(env.DB, wsBId))!;
  assert.equal(tenantA.plan_tier, 'pro');
  assert.equal(tenantB.plan_tier, 'pro');

  // Initial quota is 3000 responses for both workspaces
  const initialUsageA = await planUsage(env, tenantA, ownerUserId);
  const initialUsageB = await planUsage(env, tenantB, ownerUserId);
  assert.equal(initialUsageA.available.responses, 3000);
  assert.equal(initialUsageB.available.responses, 3000);

  // Consume 600 responses in Workspace A
  assert.equal(await reservePlanUsage(env, tenantA, 'responses', 'req-wsa-1', 600), 'reserved');

  // Check quota usage across workspaces - both reflect the 600 consumed
  const usageAAfter600 = await planUsage(env, tenantA, ownerUserId);
  const usageBAfter600 = await planUsage(env, tenantB, ownerUserId);
  assert.equal(usageAAfter600.used.responses, 600);
  assert.equal(usageAAfter600.available.responses, 2400);
  assert.equal(usageBAfter600.used.responses, 600);
  assert.equal(usageBAfter600.available.responses, 2400);

  // Consume 2400 responses in Workspace B
  assert.equal(await reservePlanUsage(env, tenantB, 'responses', 'req-wsb-1', 2400), 'reserved');

  // Total consumed = 3000 (quota exhausted)
  const usageAFull = await planUsage(env, tenantA, ownerUserId);
  const usageBFull = await planUsage(env, tenantB, ownerUserId);
  assert.equal(usageAFull.used.responses, 3000);
  assert.equal(usageAFull.available.responses, 0);
  assert.equal(usageBFull.used.responses, 3000);
  assert.equal(usageBFull.available.responses, 0);

  // Any further reservations in EITHER workspace are blocked by the owner user quota
  assert.equal(await reservePlanUsage(env, tenantA, 'responses', 'req-wsa-overflow', 1), 'limit');
  assert.equal(await reservePlanUsage(env, tenantB, 'responses', 'req-wsb-overflow', 1), 'limit');

  const member = await worker.fetch(
    new Request('https://clinica-pagante.pazo.dev/api/billing', {
      headers: { 'X-Requested-With': 'Pazo', cookie: memberCookie, 'X-Workspace-Slug': wsASlug },
    }),
    env,
  );
  assert.equal(member.status, 403);
  const billing = await worker.fetch(
    new Request('https://pazo.test/api/billing', {
      headers: { 'X-Requested-With': 'Pazo', cookie: ownerCookie, 'X-Workspace-Slug': wsASlug },
    }),
    env,
  );
  assert.equal(billing.status, 200);
  const billingData = (await billing.json()) as any;
  assert.equal(billingData.plan, 'pro');
  assert.equal(billingData.usage.available.responses, 0);
  assert.equal(billingData.usage.used.responses, 3000);
});

test('A Conta não tem menu lateral, abre as perguntas pelo endereço e o dono de um negócio só entra nele', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), 'migrations'));
  const env = createTestEnv(db);

  // Register user
  const reg = await registerTestAccount(env, 'dra.julia@odonto.com', 'password123');
  const cookie = reg.headers.get('set-cookie')!;
  const data = (await reg.json()) as any;
  const userSlug = data.userSlug;

  // 1. Visit /:userSlug/dashboard
  const homeRes = await worker.fetch(
    new Request(`https://pazo.test/${userSlug}/dashboard`, {
      headers: { 'X-Requested-With': 'Pazo', cookie },
    }),
    env,
  );
  assert.equal(homeRes.status, 200);
  const homeHtml = await homeRes.text();

  const dashboardRoot = /<div id="dashboardRoot"[^>]*><\/div>/;
  assert.match(homeHtml, dashboardRoot);

  assert.match(homeHtml, /<title>Meus negócios \| Pazo<\/title>/);
  assert.match(homeHtml, /"workspaceSlug":""/);
  assert.match(homeHtml, /<body class="pz-dashboard pz-account-level /);
  assert.doesNotMatch(homeHtml, /<main(?:\s|>)/);
  assert.doesNotMatch(homeHtml, /id="viewWorkspaceRequired"/);

  // As perguntas de criação têm endereço próprio, servido pela mesma página da Conta.
  const creationPage = await worker.fetch(
    new Request(`https://pazo.test/${userSlug}/novo-negocio`, { headers: { cookie } }),
    env,
  );
  assert.equal(creationPage.status, 200);
  assert.match(await creationPage.text(), /"workspaceSlug":""/);
  const otherAccount = await worker.fetch(
    new Request('https://pazo.test/outra-conta/novo-negocio', { headers: { cookie } }),
    env,
  );
  assert.equal(otherAccount.headers.get('location'), `https://pazo.test/${userSlug}/novo-negocio`);
  // Sem negócio, /home leva à Conta.
  const emptyHome = await worker.fetch(
    new Request('https://pazo.test/home', { headers: { cookie } }),
    env,
  );
  assert.equal(emptyHome.headers.get('location'), `https://pazo.test/${userSlug}/dashboard`);

  // 2. Create a workspace
  const createWs = await worker.fetch(
    new Request('https://pazo.test/api/workspaces', {
      method: 'POST',
      headers: { 'X-Requested-With': 'Pazo', 'content-type': 'application/json', cookie },
      body: JSON.stringify(
        testWorkspaceBodyFor(
          'test_auth_secret_for_unit_tests_32chars',
          'Consultório Júlia',
          undefined,
        ),
      ),
    }),
    env,
  );
  assert.equal(createWs.status, 201);
  const wsData = (await createWs.json()) as any;
  const wsSlug = wsData.workspace.slug;

  // 3. Visit /:userSlug/:workspaceSlug
  const wsRes = await worker.fetch(
    new Request(`https://pazo.test/${userSlug}/${wsSlug}`, {
      headers: { 'X-Requested-With': 'Pazo', cookie },
    }),
    env,
  );
  assert.equal(wsRes.status, 200);
  const wsHtml = await wsRes.text();
  assert.match(wsHtml, /<title>Atendimento \| Pazo<\/title>/);
  assert.match(wsHtml, /<body class="pz-dashboard h-dvh/);
  assert.match(wsHtml, dashboardRoot);

  // Com um negócio só, entrar no Pazo leva direto a ele; a Conta continua no próprio endereço.
  const soleHome = await worker.fetch(
    new Request('https://pazo.test/home', { headers: { cookie } }),
    env,
  );
  assert.equal(soleHome.headers.get('location'), `https://pazo.test/${userSlug}/${wsSlug}`);
  const login = await worker.fetch(
    new Request('https://pazo.test/api/auth/login', {
      method: 'POST',
      headers: { 'X-Requested-With': 'Pazo', 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'dra.julia@odonto.com', password: 'password123' }),
    }),
    env,
  );
  assert.equal(((await login.json()) as any).redirect, `/${userSlug}/${wsSlug}`);
  assert.ok(wsHtml.includes(`"workspaceSlug":"${wsSlug}"`));
  assert.doesNotMatch(wsHtml, /<main(?:\s|>)/);

  const workspaceCookie = wsRes.headers.get('set-cookie')!;
  const accountStatus = async (slug: string) => {
    const res = await worker.fetch(
      new Request('https://pazo.test/api/auth/me', {
        headers: { 'X-Requested-With': 'Pazo', cookie: workspaceCookie, 'X-Workspace-Slug': slug },
      }),
      env,
    );
    assert.equal(res.status, 200);
    return res.json() as Promise<any>;
  };
  const initialAccess = (await accountStatus(wsSlug)).access;
  assert.equal(initialAccess.channels.whatsapp.connected, false);
  assert.equal(initialAccess.channels.instagram.connected, false);
  connectWhatsAppFixture(db.sqlite, wsData.workspace.id, {
    phone: '123456789',
    token: 'test',
    diagnosedAt: new Date().toISOString(),
    health: 'connected',
  });
  assert.equal((await accountStatus(wsSlug)).access.channels.whatsapp.connected, true);
  await db
    .prepare("UPDATE channel_accounts SET health_status='error' WHERE tenant_id=?1")
    .bind(wsData.workspace.id)
    .run();
  assert.equal((await accountStatus(wsSlug)).access.channels.whatsapp.connected, false);
  assert.equal((await accountStatus('')).access, null);
});

test('O limite conta apenas negócios próprios ativos e protege a última vaga', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const env = createTestEnv(db);
  const register = async (email: string) => {
    const response = await registerTestAccount(env, email, 'password123');
    assert.equal(response.status, 201);
    return response.headers.get('set-cookie')!;
  };
  const owner = await register('limits@pazo.test');
  const guest = await register('guest-limits@pazo.test');
  const create = (cookie: string, name: string) =>
    worker.fetch(
      new Request('https://pazo.test/api/workspaces', {
        method: 'POST',
        headers: { 'X-Requested-With': 'Pazo', cookie, 'content-type': 'application/json' },
        body: JSON.stringify(
          testWorkspaceBodyFor('test_auth_secret_for_unit_tests_32chars', name, undefined),
        ),
      }),
      env,
    );
  const guestWorkspace = (await (await create(guest, 'Negócio de outro titular')).json()) as any;
  const guestOwnerId = await db
    .prepare("SELECT id FROM users WHERE email='guest-limits@pazo.test'")
    .first<number>('id');
  const limitUserId = await db
    .prepare("SELECT id FROM users WHERE email='limits@pazo.test'")
    .first<number>('id');
  await db
    .prepare(
      "INSERT INTO account_teams(id,owner_user_id,name,slug) VALUES('team-guest',?1,'Equipe Guest','equipe-guest')",
    )
    .bind(guestOwnerId)
    .run();
  await db
    .prepare(
      "INSERT INTO team_members(id,team_id,user_id,role,all_workspaces) VALUES('tm-guest','team-guest',?1,'admin',0)",
    )
    .bind(limitUserId)
    .run();
  await db
    .prepare(
      "INSERT INTO team_member_workspaces(team_member_id,workspace_id) VALUES('tm-guest',?1)",
    )
    .bind(guestWorkspace.workspace.id)
    .run();

  const results = await Promise.all([
    create(owner, 'Primeiro negócio'),
    create(owner, 'Segundo negócio'),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), [201, 403]);
  const blocked = (await results.find((result) => result.status === 403)!.json()) as any;
  assert.equal(blocked.code, 'WORKSPACE_LIMIT_REACHED');
  assert.match(blocked.error, /Free.*1 negócio ativo/);

  const id = await db.prepare("SELECT id FROM users WHERE email='limits@pazo.test'").first('id');
  await db.prepare('UPDATE tenants SET active=0 WHERE owner_user_id=?1').bind(id).run();
  assert.equal((await create(owner, 'Substituto')).status, 201);

  const end = new Date(Date.now() + 86400000).toISOString();
  for (const [tier, existing, max] of [
    ['pro', 1, 3],
    ['ultra', 3, 10],
  ] as const) {
    await db
      .prepare('UPDATE users SET plan_tier=?1,plan_offer_id=?2,subscription_ends_at=?3 WHERE id=?4')
      .bind(tier, tier + '-v1', end, id)
      .run();
    for (let i = existing; i < max; i++) {
      assert.equal((await create(owner, 'Negócio ' + i)).status, 201);
    }
    const response = await create(owner, 'Negócio adicional');
    assert.equal(response.status, 403);
    assert.match(((await response.json()) as any).error, new RegExp(String(max)));
  }
  await db.prepare("UPDATE plan_offers SET workspaces=NULL WHERE id='ultra-v1'").run();
  assert.equal((await create(owner, 'Negócio ilimitado')).status, 201);
  await db
    .prepare('UPDATE users SET subscription_ends_at=?1 WHERE id=?2')
    .bind('2020-01-01', id)
    .run();
  const downgraded = await create(owner, 'Negócio após o vencimento');
  assert.equal(downgraded.status, 403);
  assert.match(((await downgraded.json()) as any).error, /Free.*1 negócio ativo/);
});

import {
  createSessionToken,
  decryptEncryptedTenantTokenForEnv,
  encryptTenantTokenForEnv,
  makeSessionCookie,
  verifySessionToken,
} from '../../src/account/auth';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

test('Global error boundary catches unhandled worker exceptions and returns friendly 500', async () => {
  const db = new MockD1Database();
  const env = createTestEnv(db);
  const brokenDbEnv = {
    ...env,
    DB: {
      prepare: () => {
        throw new Error('Simulated D1 connection error');
      },
    } as any,
  };

  // Page request to "/" throws in publishedOffers(env.DB) -> returns 500 HTML
  const pageRes = await worker.fetch(new Request('https://pazo.test/'), brokenDbEnv);
  assert.equal(pageRes.status, 500);
  assert.equal(pageRes.headers.get('content-type'), 'text/html; charset=utf-8');
  const pageHtml = await pageRes.text();
  assert.ok(pageHtml.includes('Instabilidade temporária'));

  // Authenticated API request throws when accessing DB -> returns 500 JSON
  const token = await createSessionToken(
    {
      userId: 1,
      userSlug: 'u_test',
      tenantId: 't1',
      activeWorkspaceSlug: 'ws1',
      email: 'a@b.com',
      name: 'User',
      role: 'user',
    },
    env.AUTH_SECRET,
  );
  const apiRes = await worker.fetch(
    new Request('https://pazo.test/api/business/config', {
      headers: {
        'X-Requested-With': 'Pazo',
        cookie: makeSessionCookie(token, false),
        'X-Workspace-Slug': 'ws1',
      },
    }),
    brokenDbEnv,
  );
  assert.equal(apiRes.status, 500);
  assert.equal(apiRes.headers.get('content-type'), 'application/json; charset=utf-8');
  const apiJson = (await apiRes.json()) as any;
  assert.equal(apiJson.code, 'INTERNAL_ERROR');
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
