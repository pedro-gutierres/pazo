import test from 'node:test';
import { testCreationBody } from '../helpers/workspace-create';
import assert from 'node:assert/strict';
import worker from '../../src/index';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { testDb } from '../helpers/fixtures';
import { createTestEnv, registerTestAccount } from '../helpers/registration-fixtures';

test('Multi-workspace creation, isolation, settings and member management', async () => {
  const db = testDb();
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
      body: JSON.stringify(testCreationBody('Odonto Matriz', 'dentist')),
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
    0,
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
      body: JSON.stringify(testCreationBody('Estética Harmonização')),
    }),
    env,
  );
  assert.equal(createWs2.status, 201);
  const ws2Data = (await createWs2.json()) as any;
  assert.ok(ws2Data.workspace.slug.startsWith('ws_'));
  const ws2Slug = ws2Data.workspace.slug;
  // A criação pelo ramo usa as ferramentas padrão; o Follow-up é ligado depois, só neste negócio.
  await env.DB.prepare("INSERT INTO business_addons(tenant_id,addon) VALUES(?1,'followup')")
    .bind(ws2Data.workspace.id)
    .run();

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
  // O dentista nasce com as ferramentas padrão do ramo (sem Funil nem Tráfego).
  assert.equal(editedWorkspace.preset_id, 'agenda_services');
  assert.deepEqual(editedWorkspace.modules, {
    agenda: true,
    crm: false,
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
  const db = testDb();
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
      body: JSON.stringify(testCreationBody('Clínica Convites')),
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
  const adminWa = connectWhatsAppFixture(db.sqlite, workspaceId, {
    phone: '5511999991111',
    aiEnabled: true,
  });
  assert.equal(
    (
      await adminRequest('/api/workspace/operational', workspaceSlug, 'POST', {
        channelAccountId: adminWa,
        enabled: false,
        expectedConnectionVersion: 0,
        expectedAiVersion: 0,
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
    testCreationBody('Negócio próprio'),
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

test('A Conta não tem menu lateral, abre as perguntas pelo endereço e o dono de um negócio só entra nele', async () => {
  const db = testDb();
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
      body: JSON.stringify(testCreationBody('Consultório Júlia')),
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
  assert.match(wsHtml, /<body class="pz-dashboard /);
  assert.doesNotMatch(wsHtml, /pz-account-level/);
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
