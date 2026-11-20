import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import worker from "../src/index";
import { generateUserSlug, generateWorkspaceSlug, isUserSlug, isWorkspaceSlug } from "../src/slug";
import type { Env } from "../src/types";
import { MockD1Database } from "./d1-mock";
import { getTenantById } from "../src/db";
import { createRegistrationVerification } from "../src/registration-verification";
import { reservePlanUsage, planUsage, PLANS } from "../src/plans";

function createTestEnv(db: MockD1Database, overrides: Partial<Env> = {}): Env {
  return {
    DB: db as unknown as D1Database,
    INBOX: {
      send: async () => {},
      sendBatch: async () => {},
    } as unknown as Queue<any>,
    META_APP_SECRETS: "meta_app_secret_primary,meta_app_secret_secondary",
    WA_VERIFY_TOKEN: "verify_token_test",
    ANTHROPIC_API_KEY: "sk-ant-test",
    WA_LAB_TOKEN: "wa_lab_fallback_token",
    AUTH_SECRET: "test_auth_secret_for_unit_tests_32chars",
    TOKEN_ENCRYPTION_KEY: "test_token_aes_key_for_unit_tests_32",
    GRAPH_VERSION: "v26.0",
    CLAUDE_MODEL: "claude-haiku-5-5",
    CLAUDE_EFFORT: "low",
    META_APP_ID: "123456789012345",
    META_EMBEDDED_CONFIG_ID: "987654321098765",
    ...overrides,
  };
}

async function registerTestAccount(env: Env, email: string, password = "password123") {
  const code = await createRegistrationVerification(env.DB, email.toLowerCase(), env.AUTH_SECRET!);
  const verify = await worker.fetch(new Request("https://pazo.test/api/auth/register/verify", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, code }),
  }), env);
  assert.equal(verify.status, 200);
  const verificationToken = ((await verify.json()) as any).verificationToken;
  return worker.fetch(new Request("https://pazo.test/api/auth/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password, confirmPassword: password, verificationToken }),
  }), env);
}

test("Slug generation format and validation", () => {
  const userSlug = generateUserSlug();
  assert.ok(userSlug.startsWith("u_"));
  assert.ok(isUserSlug(userSlug), `Expected ${userSlug} to be valid user slug`);
  assert.ok(!isWorkspaceSlug(userSlug));

  const wsSlug = generateWorkspaceSlug();
  assert.ok(wsSlug.startsWith("ws_"));
  assert.ok(isWorkspaceSlug(wsSlug), `Expected ${wsSlug} to be valid workspace slug`);
  assert.ok(!isUserSlug(wsSlug));
});

test("Email code is required once and registration starts without business data", async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), "migrations"));
  const env = createTestEnv(db, { RESEND_API_KEY: "test-key" });
  const originalFetch = globalThis.fetch;
  let sentCode = "";
  globalThis.fetch = async (_input, init) => {
    const message = JSON.parse(String(init?.body));
    sentCode = String(message.text).match(/\b\d{6}\b/)?.[0] || "";
    return new Response(JSON.stringify({ id: "email-test" }), { status: 200 });
  };
  try {
    const email = "nova@exemplo.com";
    const send = await worker.fetch(new Request("https://pazo.test/api/auth/register/code", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email }),
    }), env);
    assert.equal(send.status, 200);
    assert.match(sentCode, /^\d{6}$/);
    const noProof = await worker.fetch(new Request("https://pazo.test/api/auth/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: "password123", confirmPassword: "password123" }),
    }), env);
    assert.equal(noProof.status, 403);
    const wrong = await worker.fetch(new Request("https://pazo.test/api/auth/register/verify", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, code: "000000" }),
    }), env);
    assert.equal(wrong.status, 400);
    const verified = await worker.fetch(new Request("https://pazo.test/api/auth/register/verify", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, code: sentCode }),
    }), env);
    assert.equal(verified.status, 200);
    const verificationToken = ((await verified.json()) as any).verificationToken;
    const body = JSON.stringify({ email, password: "password123", confirmPassword: "password123", verificationToken,
      adminName: "Nome ignorado", businessKind: "clinic" });
    const created = await worker.fetch(new Request("https://pazo.test/api/auth/register", {
      method: "POST", headers: { "content-type": "application/json" }, body,
    }), env);
    assert.equal(created.status, 201);
    assert.equal((await db.prepare("SELECT count(*) AS n FROM tenants").first<{ n: number }>())?.n, 0);
    assert.equal((await db.prepare("SELECT name FROM users WHERE email = ?1").bind(email).first<{ name: string }>())?.name, "");
    assert.equal((await db.prepare("SELECT count(*) AS n FROM registration_verifications").first<{ n: number }>())?.n, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("User registration lands on /:userSlug/dashboard and /home redirects to user slug", async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), "migrations"));
  const env = createTestEnv(db);

  // Register User 1
  const regRes = await registerTestAccount(env, "dona@alpha.com", "password123");
  assert.equal(regRes.status, 201);
  const regData = (await regRes.json()) as any;
  assert.ok(regData.success);
  assert.ok(regData.userSlug);
  assert.ok(isUserSlug(regData.userSlug));
  assert.equal(regData.redirect, `/${regData.userSlug}/dashboard`);

  const cookie = regRes.headers.get("set-cookie") || "";
  const match = cookie.match(/auth_session=([^;]+)/);
  assert.ok(match, "Expected auth_session cookie");

  // Visiting /home redirects to /:userSlug/dashboard
  const homeRedirect = await worker.fetch(
    new Request("https://pazo.test/home", { headers: { cookie } }),
    env
  );
  assert.equal(homeRedirect.status, 302);
  assert.equal(homeRedirect.headers.get("location"), `https://pazo.test/${regData.userSlug}/dashboard`);

  // Visiting /:userSlug/dashboard renders the home page HTML
  const homeRes = await worker.fetch(
    new Request(`https://pazo.test/${regData.userSlug}/dashboard`, { headers: { cookie } }),
    env
  );
  assert.equal(homeRes.status, 200);
  const homeHtml = await homeRes.text();
  assert.ok(homeHtml.includes("Negócios") || homeHtml.includes("Workspaces"));
  assert.ok(!homeHtml.includes("Dona Alpha"));
  assert.equal((await db.prepare("SELECT name FROM users WHERE email = ?1").bind("dona@alpha.com").first<{ name: string }>())?.name, "");
  assert.ok(homeHtml.includes("Criar Novo Negócio") || homeHtml.includes("Criar meu primeiro workspace") || homeHtml.includes("Novo Workspace"));

  // Visiting /login while authenticated redirects to /:userSlug/dashboard
  const loginVisit = await worker.fetch(
    new Request("https://pazo.test/login", { headers: { cookie } }),
    env
  );
  assert.equal(loginVisit.status, 302);
  assert.equal(loginVisit.headers.get("location"), `https://pazo.test/${regData.userSlug}/dashboard`);
});

test("Multi-workspace creation, isolation, settings and member management", async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), "migrations"));
  const env = createTestEnv(db);

  // 1. Register Owner
  const regOwner = await registerTestAccount(env, "owner@clinicas.com", "password123");
  assert.equal(regOwner.status, 201);
  const ownerData = (await regOwner.json()) as any;
  const ownerCookie = regOwner.headers.get("set-cookie")!;
  const ownerSlug = ownerData.userSlug;

  // 2. Owner creates Workspace 1 (Odontologia)
  const createWs1 = await worker.fetch(
    new Request("https://pazo.test/api/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({
        name: "Odonto Matriz",
        modules: { agenda: true, tracking: false, health: true },
      }),
    }),
    env
  );
  assert.equal(createWs1.status, 201);
  const ws1Data = (await createWs1.json()) as any;
  assert.ok(ws1Data.workspace.slug.startsWith("ws_"));
  const ws1Slug = ws1Data.workspace.slug;
  const ws1Id = ws1Data.workspace.id;
  const newWorkspace = (await getTenantById(env.DB, ws1Id))!;
  assert.equal(newWorkspace.agenda_ready_at, null);
  assert.deepEqual(JSON.parse(newWorkspace.bot_config), { clinic_name: "Odonto Matriz" });
  assert.equal((await db.prepare("SELECT count(*) AS n FROM professionals WHERE tenant_id = ?1").bind(ws1Id).first<{ n: number }>())?.n, 0);

  await db.prepare(`UPDATE users SET plan_tier='pro',plan_offer_id='pro-v1',subscription_ends_at=?1
    WHERE email='owner@clinicas.com'`).bind(new Date(Date.now() + 86400000).toISOString()).run();

  // 3. Owner creates Workspace 2 (Estética)
  const createWs2 = await worker.fetch(
    new Request("https://pazo.test/api/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({
        name: "Estética Harmonização",
        modules: { followup: true },
      }),
    }),
    env
  );
  assert.equal(createWs2.status, 201);
  const ws2Data = (await createWs2.json()) as any;
  assert.ok(ws2Data.workspace.slug.startsWith("ws_"));
  const ws2Slug = ws2Data.workspace.slug;

  // 4. List workspaces for Owner
  const listWs = await worker.fetch(
    new Request("https://pazo.test/api/workspaces", {
      headers: { cookie: ownerCookie },
    }),
    env
  );
  assert.equal(listWs.status, 200);
  const listData = (await listWs.json()) as any;
  assert.equal(listData.workspaces.length, 2);
  assert.ok(listData.workspaces.every((w: any) => w.is_owner === true));
  assert.equal(listData.workspaces.find((workspace: any) => workspace.slug === ws1Slug).modules.followup, false);
  assert.equal(listData.workspaces.find((workspace: any) => workspace.slug === ws2Slug).modules.followup, true);

  // 5. Access Workspace 1 via slug route: /:ownerSlug/:ws1Slug
  const ws1Access = await worker.fetch(
    new Request(`https://pazo.test/${ownerSlug}/${ws1Slug}`, {
      headers: { cookie: ownerCookie },
    }),
    env
  );
  assert.equal(ws1Access.status, 200);
  const ws1Cookie = ws1Access.headers.get("set-cookie") || ownerCookie;
  const ws1Html = await ws1Access.text();
  assert.ok(ws1Html.includes('id="viewChat"'));
  assert.ok(ws1Html.includes('id="workspaceSettingsIconBtn"'));

  // 6. Check /api/clinic/profile for Workspace 1
  const profileWs1 = await worker.fetch(
    new Request("https://pazo.test/api/clinic/profile", {
      headers: { cookie: ws1Cookie, "X-Workspace-Slug": ws1Slug },
    }),
    env
  );
  assert.equal(profileWs1.status, 200);
  const p1Data = (await profileWs1.json()) as any;
  assert.equal(p1Data.clinic.name, "Odonto Matriz");
  assert.equal(p1Data.isOwner, true);
  assert.equal(p1Data.workspaceSlug, ws1Slug);

  // 7. Owner updates Workspace 1 name via settings API
  const updateWs1 = await worker.fetch(
    new Request("https://pazo.test/api/workspace/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: ws1Cookie, "X-Workspace-Slug": ws1Slug },
      body: JSON.stringify({ name: "Odonto Matriz Prime", modules: { agenda: false, health: true } }),
    }),
    env
  );
  assert.equal(updateWs1.status, 200);

  // 8. Owner gets Workspace 1 settings
  const getSettings = await worker.fetch(
    new Request("https://pazo.test/api/workspace/settings", {
      headers: { cookie: ws1Cookie, "X-Workspace-Slug": ws1Slug },
    }),
    env
  );
  assert.equal(getSettings.status, 200);
  const editedWorkspace = (await getSettings.clone().json() as any).workspace;
  assert.deepEqual(editedWorkspace.modules, { agenda: false, crm: true, followup: false, tracking: false, health: true });
  assert.equal(editedWorkspace.access_token_enc, undefined);

  const settingsData = (await getSettings.json()) as any;
  assert.equal(settingsData.workspace.name, "Odonto Matriz Prime");
  assert.equal(settingsData.workspace.is_owner, true);
  assert.equal(settingsData.members.length, 1);
  assert.equal(settingsData.members[0].role, "owner");

  // 9. Register a second user (Staff/Colleague)
  const regUser2 = await registerTestAccount(env, "dra.carla@parceira.com", "password456");
  assert.equal(regUser2.status, 201);
  const user2Data = (await regUser2.json()) as any;
  const user2Cookie = regUser2.headers.get("set-cookie")!;
  const user2Slug = user2Data.userSlug;

  // User 2 initially has 0 workspaces
  const user2ListBefore = await worker.fetch(
    new Request("https://pazo.test/api/workspaces", { headers: { cookie: user2Cookie } }),
    env
  );
  assert.equal(user2ListBefore.status, 200);
  assert.equal(((await user2ListBefore.json()) as any).workspaces.length, 0);

  // User 2 cannot access Workspace 1 yet (403)
  const user2Forbidden = await worker.fetch(
    new Request(`https://pazo.test/${user2Slug}/${ws1Slug}`, { headers: { cookie: user2Cookie } }),
    env
  );
  assert.equal(user2Forbidden.status, 403);

  // 10. Owner invites User 2 to Workspace 1
  const inviteRes = await worker.fetch(
    new Request("https://pazo.test/api/workspace/members", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: ws1Cookie, "X-Workspace-Slug": ws1Slug },
      body: JSON.stringify({ email: "dra.carla@parceira.com", role: "member" }),
    }),
    env
  );
  assert.equal(inviteRes.status, 201);

  // O convite fica pendente: não concede acesso antes do aceite.
  const pendingAccess = await worker.fetch(
    new Request(`https://pazo.test/${user2Slug}/${ws1Slug}`, { headers: { cookie: user2Cookie } }),
    env
  );
  assert.equal(pendingAccess.status, 403);
  const pendingList = await worker.fetch(
    new Request("https://pazo.test/api/workspaces", { headers: { cookie: user2Cookie } }), env
  );
  assert.equal(((await pendingList.json()) as any).workspaces.length, 0);

  const invitesRes = await worker.fetch(
    new Request("https://pazo.test/api/workspace/invites", { headers: { cookie: user2Cookie } }), env
  );
  assert.equal(invitesRes.status, 200);
  const invites = ((await invitesRes.json()) as any).invites;
  assert.equal(invites.length, 1);
  assert.equal(invites[0].workspace_name, "Odonto Matriz Prime");
  const acceptRes = await worker.fetch(
    new Request(`https://pazo.test/api/workspace/invites/${invites[0].id}/accept`, {
      method: "POST", headers: { cookie: user2Cookie },
    }), env
  );
  assert.equal(acceptRes.status, 200);

  // Depois do aceite, User 2 pode listar e acessar Workspace 1.
  const user2ListAfter = await worker.fetch(
    new Request("https://pazo.test/api/workspaces", { headers: { cookie: user2Cookie } }),
    env
  );
  assert.equal(user2ListAfter.status, 200);
  const u2WsList = ((await user2ListAfter.json()) as any).workspaces;
  assert.equal(u2WsList.length, 1);
  assert.equal(u2WsList[0].slug, ws1Slug);
  assert.equal(u2WsList[0].is_owner, false);
  assert.equal(u2WsList[0].role, "member");

  // User 2 accesses Workspace 1 via their own URL: /:user2Slug/:ws1Slug
  const user2Access = await worker.fetch(
    new Request(`https://pazo.test/${user2Slug}/${ws1Slug}`, { headers: { cookie: user2Cookie } }),
    env
  );
  assert.equal(user2Access.status, 200);
  const user2ActiveCookie = user2Access.headers.get("set-cookie") || user2Cookie;

  for (const path of ['/api/clinic/profile','/api/clinic/whatsapp/status','/api/business/config','/api/billing']) {
    const response = await worker.fetch(new Request('https://pazo.test'+path, {
      headers: { cookie: user2ActiveCookie, 'X-Workspace-Slug': ws1Slug },
    }), env);
    assert.equal(response.status, 403, path);
  }

  // User 2 is FORBIDDEN from accessing /api/workspace/settings (creator only)
  const user2SettingsBlocked = await worker.fetch(
    new Request("https://pazo.test/api/workspace/settings", {
      headers: { cookie: user2ActiveCookie, "X-Workspace-Slug": ws1Slug },
    }),
    env
  );
  assert.equal(user2SettingsBlocked.status, 403);

  // User 2 is FORBIDDEN from inviting members (creator only)
  const user2InviteBlocked = await worker.fetch(
    new Request("https://pazo.test/api/workspace/members", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: user2ActiveCookie, "X-Workspace-Slug": ws1Slug },
      body: JSON.stringify({ email: "outro@parceiro.com" }),
    }),
    env
  );
  assert.equal(user2InviteBlocked.status, 403);

  // User 2 cannot access Workspace 2 (Estética) owned by Owner
  const user2Ws2Blocked = await worker.fetch(
    new Request(`https://pazo.test/${user2Slug}/${ws2Slug}`, { headers: { cookie: user2ActiveCookie } }),
    env
  );
  assert.equal(user2Ws2Blocked.status, 403);

  // 11. Owner revokes User 2 from Workspace 1
  const membersListRes = await worker.fetch(
    new Request("https://pazo.test/api/workspace/members", {
      headers: { cookie: ws1Cookie, "X-Workspace-Slug": ws1Slug },
    }),
    env
  );
  assert.equal(membersListRes.status, 200);
  const membersData = (await membersListRes.json()) as any;
  const user2Member = membersData.members.find((m: any) => m.email === "dra.carla@parceira.com");
  assert.ok(user2Member, "User 2 should be in member list");

  const revokeRes = await worker.fetch(
    new Request(`https://pazo.test/api/workspace/members/${user2Member.user_id}`, {
      method: "DELETE",
      headers: { cookie: ws1Cookie, "X-Workspace-Slug": ws1Slug },
    }),
    env
  );
  assert.equal(revokeRes.status, 200);

  // User 2 can no longer access Workspace 1
  const user2RevokedAccess = await worker.fetch(
    new Request(`https://pazo.test/${user2Slug}/${ws1Slug}`, { headers: { cookie: user2Cookie } }),
    env
  );
  assert.equal(user2RevokedAccess.status, 403);
});

test("Invites stay pending through registration and an accepted adm can invite others", async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), "migrations"));
  const env = createTestEnv(db);
  async function register(email: string, name: string) {
    const res = await registerTestAccount(env, email);
    assert.equal(res.status, 201);
    return res.headers.get("set-cookie")!;
  }

  const ownerCookie = await register("owner-invites@test.com", "Ana Proprietária");
  const created = await worker.fetch(new Request("https://pazo.test/api/workspaces", {
    method: "POST", headers: { "content-type": "application/json", cookie: ownerCookie },
    body: JSON.stringify({ name: "Clínica Convites" }),
  }), env);
  assert.equal(created.status, 201);
  const workspaceSlug = ((await created.json()) as any).workspace.slug;

  const sendAdm = await worker.fetch(new Request("https://pazo.test/api/workspace/members", {
    method: "POST", headers: { "content-type": "application/json", cookie: ownerCookie, "X-Workspace-Slug": workspaceSlug },
    body: JSON.stringify({ email: "admin-invites@test.com", role: "admin" }),
  }), env);
  assert.equal(sendAdm.status, 201);

  const adminCookie = await register("admin-invites@test.com", "Bruno Admin");
  const before = await worker.fetch(new Request("https://pazo.test/api/workspaces", { headers: { cookie: adminCookie } }), env);
  assert.equal(((await before.json()) as any).workspaces.length, 0, "registration must not accept pending invitations");
  const list = await worker.fetch(new Request("https://pazo.test/api/workspace/invites", { headers: { cookie: adminCookie } }), env);
  const invites = ((await list.json()) as any).invites;
  assert.equal(invites.length, 1);
  assert.equal(invites[0].role, "admin");

  const wrongRecipient = await worker.fetch(new Request(`https://pazo.test/api/workspace/invites/${invites[0].id}/accept`, {
    method: "POST", headers: { cookie: ownerCookie },
  }), env);
  assert.equal(wrongRecipient.status, 404);

  const accepted = await worker.fetch(new Request(`https://pazo.test/api/workspace/invites/${invites[0].id}/accept`, {
    method: "POST", headers: { cookie: adminCookie },
  }), env);
  assert.equal(accepted.status, 200);
  const after = await worker.fetch(new Request("https://pazo.test/api/workspaces", { headers: { cookie: adminCookie } }), env);
  assert.equal(((await after.json()) as any).workspaces[0].role, "admin");

  const adminSettings = await worker.fetch(new Request("https://pazo.test/api/workspace/settings", {
    headers: { cookie: adminCookie, "X-Workspace-Slug": workspaceSlug },
  }), env);
  assert.equal(adminSettings.status, 200);
  const adminRequest = (route: string, slug = workspaceSlug, method = 'GET', body?: object) =>
    worker.fetch(new Request('https://pazo.test'+route, {
      method, headers: { cookie: adminCookie, 'X-Workspace-Slug': slug, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }), env);
  for (const route of ['/api/billing','/api/billing/portal']) assert.equal((await adminRequest(route)).status, 403);
  const invited = (await (await adminRequest('/api/auth/me')).json() as any).user;
  assert.equal(invited.workspaceRole, 'admin');
  assert.equal(invited.canManageWorkspace, true);
  assert.equal(invited.canManageBilling, false);
  assert.equal((await adminRequest('/api/workspace/operational', workspaceSlug, 'POST', { channel: 'whatsapp', enabled: false })).status, 200);
  const own = await adminRequest('/api/workspaces', workspaceSlug, 'POST', { name: 'Negócio próprio' });
  assert.equal(own.status, 201);
  const ownSlug = (await own.json() as any).workspace.slug;
  const ownAccount = (await (await adminRequest('/api/auth/me', ownSlug)).json() as any).user;
  assert.equal(ownAccount.workspaceRole, 'owner');
  assert.equal(ownAccount.canManageBilling, true);
  assert.equal((await adminRequest('/api/billing', ownSlug)).status, 200);
  assert.equal((await adminRequest('/api/auth/me', 'ws_missing')).status, 404);

  const inviteMember = await worker.fetch(new Request("https://pazo.test/api/workspace/members", {
    method: "POST", headers: { "content-type": "application/json", cookie: adminCookie, "X-Workspace-Slug": workspaceSlug },
    body: JSON.stringify({ email: "member-invites@test.com", role: "member" }),
  }), env);
  assert.equal(inviteMember.status, 201);
  const memberCookie = await register("member-invites@test.com", "Carla Membro");
  const memberInvites = await worker.fetch(new Request("https://pazo.test/api/workspace/invites", { headers: { cookie: memberCookie } }), env);
  assert.equal(((await memberInvites.json()) as any).invites.length, 1);
});

test("Subscription and plan quotas aggregate to the workspace creator", async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), "migrations"));
  const env = createTestEnv(db);

  // Register Owner
  const regOwner = await registerTestAccount(env, "dr.pagante@clinica.com", "password123");
  const ownerData = (await regOwner.json()) as any;
  const ownerCookie = regOwner.headers.get("set-cookie")!;
  const ownerUserId = ownerData.user?.id || 1;

  // Create Workspace A
  const createWsA = await worker.fetch(
    new Request("https://pazo.test/api/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({ name: "Unidade A" }),
    }),
    env
  );
  const wsAData = (await createWsA.json()) as any;
  const wsAId = wsAData.workspace.id;
  const wsASlug = wsAData.workspace.slug;

  // Upgrade Owner to 'pro' plan on users table
  const now = new Date();
  const subEnds = new Date(now.getTime() + 30 * 86400000).toISOString();
  await db.prepare("UPDATE users SET plan_tier = 'pro', plan_offer_id = 'pro-v1', commercial_status = 'active', subscription_ends_at = ?2, quota_anchor_at = ?3 WHERE id = ?1")
    .bind(ownerUserId, subEnds, now.toISOString()).run();

  // Create Workspace B
  const createWsB = await worker.fetch(
    new Request("https://pazo.test/api/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({ name: "Unidade B" }),
    }),
    env
  );
  const wsBData = (await createWsB.json()) as any;
  const wsBId = wsBData.workspace.id;
  const wsBSlug = wsBData.workspace.slug;

  // Invite Member to Workspace A
  const regMember = await registerTestAccount(env, "atendente@clinica.com", "password123");
  const memberCookie = regMember.headers.get("set-cookie")!;

  await worker.fetch(
    new Request("https://pazo.test/api/workspace/members", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: ownerCookie, "X-Workspace-Slug": wsASlug },
      body: JSON.stringify({ email: "atendente@clinica.com", role: "member" }),
    }),
    env
  );

  const billingInvitesRes = await worker.fetch(
    new Request("https://pazo.test/api/workspace/invites", { headers: { cookie: memberCookie } }), env
  );
  const billingInvites = ((await billingInvitesRes.json()) as any).invites;
  assert.equal(billingInvites.length, 1);
  const billingAccept = await worker.fetch(
    new Request(`https://pazo.test/api/workspace/invites/${billingInvites[0].id}/accept`, {
      method: "POST", headers: { cookie: memberCookie },
    }), env
  );
  assert.equal(billingAccept.status, 200);

  // Both workspaces inherit the 'pro' plan from owner user
  const tenantA = (await getTenantById(env.DB, wsAId))!;
  const tenantB = (await getTenantById(env.DB, wsBId))!;
  assert.equal(tenantA.plan_tier, "pro");
  assert.equal(tenantB.plan_tier, "pro");

  // Initial quota is 3000 responses for both workspaces
  const initialUsageA = await planUsage(env, tenantA, ownerUserId);
  const initialUsageB = await planUsage(env, tenantB, ownerUserId);
  assert.equal(initialUsageA.available.responses, 3000);
  assert.equal(initialUsageB.available.responses, 3000);

  // Consume 600 responses in Workspace A
  assert.equal(await reservePlanUsage(env, tenantA, "responses", "req-wsa-1", 600), "reserved");

  // Check quota usage across workspaces - both reflect the 600 consumed
  const usageAAfter600 = await planUsage(env, tenantA, ownerUserId);
  const usageBAfter600 = await planUsage(env, tenantB, ownerUserId);
  assert.equal(usageAAfter600.used.responses, 600);
  assert.equal(usageAAfter600.available.responses, 2400);
  assert.equal(usageBAfter600.used.responses, 600);
  assert.equal(usageBAfter600.available.responses, 2400);

  // Consume 2400 responses in Workspace B
  assert.equal(await reservePlanUsage(env, tenantB, "responses", "req-wsb-1", 2400), "reserved");

  // Total consumed = 3000 (quota exhausted)
  const usageAFull = await planUsage(env, tenantA, ownerUserId);
  const usageBFull = await planUsage(env, tenantB, ownerUserId);
  assert.equal(usageAFull.used.responses, 3000);
  assert.equal(usageAFull.available.responses, 0);
  assert.equal(usageBFull.used.responses, 3000);
  assert.equal(usageBFull.available.responses, 0);

  // Any further reservations in EITHER workspace are blocked by the owner user quota
  assert.equal(await reservePlanUsage(env, tenantA, "responses", "req-wsa-overflow", 1), "limit");
  assert.equal(await reservePlanUsage(env, tenantB, "responses", "req-wsb-overflow", 1), "limit");

  const member = await worker.fetch(new Request('https://pazo.test/api/billing', {
    headers: { cookie: memberCookie, 'X-Workspace-Slug': wsASlug },
  }), env);
  assert.equal(member.status, 403);
  const billing = await worker.fetch(new Request('https://pazo.test/api/billing', {
    headers: { cookie: ownerCookie, 'X-Workspace-Slug': wsASlug },
  }), env);
  assert.equal(billing.status, 200);
  const billingData = await billing.json() as any;
  assert.equal(billingData.plan, 'pro');
  assert.equal(billingData.usage.available.responses, 0);
  assert.equal(billingData.usage.used.responses, 3000);
});

test("Visão geral sem negócios, seletor lateral e tela de escolha", async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), "migrations"));
  const env = createTestEnv(db);

  // Register user
  const reg = await registerTestAccount(env, "dra.julia@odonto.com", "password123");
  const cookie = reg.headers.get("set-cookie")!;
  const data = (await reg.json()) as any;
  const userSlug = data.userSlug;

  // 1. Visit /:userSlug/dashboard
  const homeRes = await worker.fetch(
    new Request(`https://pazo.test/${userSlug}/dashboard`, { headers: { cookie } }),
    env
  );
  assert.equal(homeRes.status, 200);
  const homeHtml = await homeRes.text();

  // Sidebar workspace selector exists
  assert.ok(homeHtml.includes('id="sidebarWorkspaceBtn"'));
  assert.ok(homeHtml.includes('id="sidebarWorkspaceDropdown"'));
  assert.ok(homeHtml.includes('id="sidebarWorkspacesList"'));
  assert.ok(homeHtml.includes('id="sidebarBtnCreateWorkspace"'));

  // Floating create workspace modal exists
  assert.ok(homeHtml.includes('id="modalCreateWorkspace"'));
  assert.ok(homeHtml.includes('id="newWorkspaceName"'));
  assert.ok(homeHtml.includes('id="btnSubmitCreateWorkspace"'));

  assert.match(homeHtml, /<h1 id="dashboardPageHeader">Visão geral<\/h1>/);
  assert.match(homeHtml, /<main id="viewOverview" class="flex-1 /);
  assert.match(homeHtml, /<main id="viewOnboarding" class="hidden /);
  assert.ok(homeHtml.includes('id="overviewEmptyState"'));
  assert.ok(homeHtml.includes('Criar primeiro negócio'));
  assert.equal((homeHtml.match(/id="viewWorkspaceRequired"/g) ?? []).length, 1);
  assert.ok(homeHtml.includes('id="workspaceRequiredSearch"'));
  assert.ok(homeHtml.includes('id="workspaceRequiredList"'));

  // 2. Create a workspace
  const createWs = await worker.fetch(
    new Request("https://pazo.test/api/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        name: "Consultório Júlia",
      }),
    }),
    env
  );
  assert.equal(createWs.status, 201);
  const wsData = (await createWs.json()) as any;
  const wsSlug = wsData.workspace.slug;

  // 3. Visit /:userSlug/:workspaceSlug
  const wsRes = await worker.fetch(
    new Request(`https://pazo.test/${userSlug}/${wsSlug}`, { headers: { cookie } }),
    env
  );
  assert.equal(wsRes.status, 200);
  const wsHtml = await wsRes.text();
  assert.match(wsHtml, /<title>Atendimento IA \| Pazo<\/title>/);
  assert.match(wsHtml, /<h1 id="dashboardPageHeader">Atendimento IA<\/h1>/);
  assert.match(wsHtml, /<main id="viewOnboarding" class="flex-1 /);
  assert.match(wsHtml, /<main id="viewOverview" class="hidden /);
  assert.ok(wsHtml.includes('id="homeWorkspaceActiveContainer"'));
  assert.ok(wsHtml.includes('id="workspaceSettingsIconBtn"'));

  const workspaceCookie = wsRes.headers.get('set-cookie')!;
  const accountStatus = async (slug: string) => {
    const res = await worker.fetch(new Request('https://pazo.test/api/auth/me', {
      headers: { cookie: workspaceCookie, 'X-Workspace-Slug': slug },
    }), env);
    assert.equal(res.status, 200);
    return res.json() as Promise<any>;
  };
  const initialAccess = (await accountStatus(wsSlug)).access;
  assert.equal(initialAccess.channels.whatsapp.connected, false);
  assert.equal(initialAccess.channels.instagram.connected, false);
  await db.prepare(`UPDATE tenants SET phone_number_id='123456789',access_token_enc='test',
    whatsapp_diagnosed_at=datetime('now'),wa_health_status='connected' WHERE id=?1`).bind(wsData.workspace.id).run();
  assert.equal((await accountStatus(wsSlug)).access.channels.whatsapp.connected, true);
  await db.prepare("UPDATE tenants SET wa_health_status='error' WHERE id=?1").bind(wsData.workspace.id).run();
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
  const create = (cookie: string, name: string) => worker.fetch(new Request('https://pazo.test/api/workspaces', {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ name }),
  }), env);
  const guestWorkspace = await (await create(guest, 'Negócio de outro titular')).json() as any;
  await db.prepare(`INSERT INTO workspace_members(workspace_id,user_id,role)
    SELECT ?1,id,'admin' FROM users WHERE email='limits@pazo.test'`).bind(guestWorkspace.workspace.id).run();

  const results = await Promise.all([create(owner, 'Primeiro negócio'), create(owner, 'Segundo negócio')]);
  assert.deepEqual(results.map(result => result.status).sort(), [201, 403]);
  const blocked = await results.find(result => result.status === 403)!.json() as any;
  assert.equal(blocked.code, 'WORKSPACE_LIMIT_REACHED');
  assert.match(blocked.error, /Free.*1 negócio ativo/);

  const id = await db.prepare("SELECT id FROM users WHERE email='limits@pazo.test'").first('id');
  await db.prepare('UPDATE tenants SET active=0 WHERE owner_user_id=?1').bind(id).run();
  assert.equal((await create(owner, 'Substituto')).status, 201);

  const end = new Date(Date.now() + 86400000).toISOString();
  for (const [tier, existing, max] of [['pro',1,3],['ultra',3,10]] as const) {
    await db.prepare('UPDATE users SET plan_tier=?1,plan_offer_id=?2,subscription_ends_at=?3 WHERE id=?4')
      .bind(tier, tier+'-v1', end, id).run();
    for (let i = existing; i < max; i++) {
      assert.equal((await create(owner, 'Negócio '+i)).status, 201);
    }
    const response = await create(owner, 'Negócio adicional');
    assert.equal(response.status, 403);
    assert.match((await response.json() as any).error, new RegExp(String(max)));
  }
  await db.prepare("UPDATE plan_offers SET workspaces=NULL WHERE id='ultra-v1'").run();
  assert.equal((await create(owner, 'Negócio ilimitado')).status, 201);
  await db.prepare('UPDATE users SET subscription_ends_at=?1 WHERE id=?2').bind('2020-01-01',id).run();
  const downgraded = await create(owner, 'Negócio após o vencimento');
  assert.equal(downgraded.status, 403);
  assert.match((await downgraded.json() as any).error, /Free.*1 negócio ativo/);
});

test("Templates copiam o playbook, limpam a voz de cada canal e pertencem à conta criadora", async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), "migrations"));
  const env = createTestEnv(db);
  const ownerEmail = "agencia-templates@example.com";
  const registration = await registerTestAccount(env, ownerEmail);
  const otherRegistration = await registerTestAccount(env, "outra-agencia@example.com");
  const cookie = (response: Response) => response.headers.get("set-cookie")!.split(";")[0];

  function request(pathname: string, method = "GET", body?: unknown, slug?: string, session = cookie(registration)) {
    return worker.fetch(new Request("https://pazo.test" + pathname, {
      method, headers: { cookie: session, "content-type": "application/json", ...(slug ? { "X-Workspace-Slug": slug } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }), env);
  }

  const sourceResponse = await request("/api/workspaces", "POST", { name: "Negócio da fonte",
      modules: { agenda: false, crm: true, followup: true, tracking: false, health: true } });
  assert.equal(sourceResponse.status, 201);
  const { workspace: source } = await sourceResponse.json() as any;
  assert.equal((await request("/api/business/config", "PATCH", {
    address: "Endereço fonte", hours: "Horário fonte", emergency_contact: "Contato fonte",
    qualification_questions: ["Qual sua meta?"],
    procedure_items: [{ name: "Curso principal", checked: true }],
    objections: [{ trigger: "Demora?", response: "Acesso imediato." }],
    faq_items: [{ question: "Tem suporte?", answer: "De segunda a fonte." }],
  }, source.slug)).status, 200);
  assert.equal((await request("/api/channels/whatsapp/config", "PATCH", {
    voice_replies: true, voice_id: "voz-whatsapp-fonte", objective: "sell_link", conversion_url: "https://cliente-fonte.example/checkout",
    response_delay_seconds: 30, split_messages: true,
  }, source.slug)).status, 200);
  assert.equal((await request("/api/channels/instagram/config", "PATCH", {
    voice_replies: false, voice_id: "voz-instagram-fonte", advanced_prompt: "Use {{nome_negocio}}.",
  }, source.slug)).status, 200);

  const copied = await request("/api/templates", "POST", { name: "Venda de cursos", description: "Playbook para cursos", sourceWorkspaceSlug: source.slug });
  assert.equal(copied.status, 201);
  const { template } = await copied.json() as any;
  assert.equal(template.name, "Venda de cursos");
  assert.equal(template.modules.health, true);
  assert.equal(template.modules.agenda, false);
  const saved = await db.prepare("SELECT bot_config_json FROM workspace_templates WHERE id=?1").bind(template.id).first<string>("bot_config_json");
  const snapshot = JSON.parse(saved!);
  for (const field of ["clinic_name", "address", "hours", "emergency_contact"]) assert.equal(snapshot[field], undefined);
  assert.deepEqual(snapshot.qualification_questions, ["Qual sua meta?"]);
  assert.equal(snapshot.procedure_items[0].name, "Curso principal");
  assert.ok(snapshot.objections.length && snapshot.faq_items.length);
  assert.deepEqual(snapshot.channels.whatsapp, { voice_replies: true, objective: "sell_link", response_delay_seconds: 30, split_messages: true });
  assert.deepEqual(snapshot.channels.instagram, { voice_replies: false, advanced_prompt: "Use {{nome_negocio}}." });
  const ownList = await (await request("/api/templates")).json() as any;
  assert.deepEqual(ownList.templates, [template]);

  const other = cookie(otherRegistration);
  assert.deepEqual((await (await request("/api/templates", "GET", undefined, undefined, other)).json() as any).templates, []);
  assert.equal((await request("/api/templates/" + template.id, "DELETE", undefined, undefined, other)).status, 404);
  assert.equal((await request("/api/workspaces", "POST", { name: "Template alheio", templateId: template.id }, undefined, other)).status, 404);
  const foreignWorkspace = await request("/api/workspaces", "POST", { name: "Negócio de outra agência" }, undefined, other);
  assert.equal(foreignWorkspace.status, 201);
  const foreignSlug = (await foreignWorkspace.json() as any).workspace.slug;
  assert.equal((await request("/api/workspace/apply-template", "POST", { templateId: template.id }, foreignSlug, other)).status, 404);
  assert.equal((await request("/api/templates", "POST", { name: "Workspace alheio", sourceWorkspaceSlug: source.slug }, undefined, other)).status, 403);

  const restricted = await request("/api/workspaces", "POST", { name: "Segundo negócio", templateId: template.id });
  assert.equal(restricted.status, 403);
  assert.equal((await restricted.json() as any).code, "WORKSPACE_LIMIT_REACHED");
  await db.prepare("UPDATE users SET plan_tier='pro',plan_offer_id='pro-v1',subscription_ends_at=?1 WHERE email=?2")
    .bind(new Date(Date.now() + 86_400_000).toISOString(), ownerEmail).run();
  const cloned = await request("/api/workspaces", "POST", { name: "Negócio da cópia", templateId: template.id });
  assert.equal(cloned.status, 201);
  const { workspace: destination } = await cloned.json() as any;
  const clone = (await getTenantById(env.DB, destination.id))!;
  assert.equal(clone.whatsapp_ai_enabled, 0);
  assert.deepEqual(JSON.parse(clone.modules_json!), template.modules);
  assert.deepEqual(JSON.parse(clone.bot_config), { ...snapshot, clinic_name: "Negócio da cópia" });

  await request("/api/business/config", "PATCH", { address: "Endereço destino", hours: "Horário destino", emergency_contact: "Contato destino",
    qualification_questions: ["Pergunta que será substituída"] }, destination.slug);
  await request("/api/channels/whatsapp/config", "PATCH", { conversion_url: "https://cliente-destino.example/", voice_id: "voz-destino" }, destination.slug);
  await db.prepare("UPDATE tenants SET phone_number_id='destino-wa',wa_display_phone='9999',agenda_ready_at='2026-01-01' WHERE id=?1").bind(destination.id).run();
  await db.prepare('UPDATE tenants SET whatsapp_ai_enabled=1 WHERE id=?1').bind(destination.id).run();
  await db.prepare("INSERT INTO channel_accounts(tenant_id,channel,external_account_id) VALUES (?1,'whatsapp','destino-wa')").bind(destination.id).run();
  await db.prepare(`INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,last_inbound_msg_id,reply_scheduled_for)
    SELECT 'historico',tenant_id,channel,id,'contato',99,9999999999999 FROM channel_accounts WHERE tenant_id=?1`).bind(destination.id).run();
  await db.prepare(`INSERT INTO messages(id,tenant_id,channel,channel_account_id,conversation_id,external_contact_id,contact_wa_id,direction,body,status)
    SELECT 99,tenant_id,channel,channel_account_id,id,'contato','contato','in','Histórico local','received' FROM conversations WHERE id='historico'`).run();

  const applied = await request("/api/workspace/apply-template", "POST", { templateId: template.id }, destination.slug);
  assert.equal(applied.status, 200);
  const updated = (await getTenantById(env.DB, destination.id))!;
  const updatedConfig = JSON.parse(updated.bot_config);
  assert.equal(updated.name, "Negócio da cópia");
  assert.equal(updated.phone_number_id, "destino-wa");
  assert.equal(updated.wa_display_phone, "9999");
  assert.equal(updated.whatsapp_ai_enabled, 0);
  assert.equal(updated.agenda_ready_at, null);
  assert.equal(updatedConfig.address, "Endereço destino");
  assert.equal(updatedConfig.hours, "Horário destino");
  assert.equal(updatedConfig.emergency_contact, "Contato destino");
  assert.deepEqual(updatedConfig.qualification_questions, snapshot.qualification_questions);
  assert.deepEqual(updatedConfig.channels.whatsapp, { ...snapshot.channels.whatsapp, voice_id: "voz-destino", conversion_url: "https://cliente-destino.example/" });
  assert.equal(await db.prepare("SELECT body FROM messages WHERE id=99").first("body"), "Histórico local");
  assert.equal(await db.prepare("SELECT status FROM messages WHERE id=99").first("status"), "answered");
  assert.equal(await db.prepare("SELECT reply_scheduled_for FROM conversations WHERE id='historico'").first("reply_scheduled_for"), null);
  assert.equal((await request("/api/templates/" + template.id, "DELETE")).status, 200);
  assert.deepEqual((await (await request("/api/templates")).json() as any).templates, []);
});
