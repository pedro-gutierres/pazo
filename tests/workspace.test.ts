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
      adminName: "Nome ignorado", businessKind: "clinic", businessSector: "dentistry" });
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

test("User registration lands on /:userSlug/home and /home redirects to user slug", async () => {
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
  assert.equal(regData.redirect, `/${regData.userSlug}/home`);

  const cookie = regRes.headers.get("set-cookie") || "";
  const match = cookie.match(/auth_session=([^;]+)/);
  assert.ok(match, "Expected auth_session cookie");

  // Visiting /home redirects to /:userSlug/home
  const homeRedirect = await worker.fetch(
    new Request("https://pazo.test/home", { headers: { cookie } }),
    env
  );
  assert.equal(homeRedirect.status, 302);
  assert.equal(homeRedirect.headers.get("location"), `https://pazo.test/${regData.userSlug}/home`);

  // Visiting /:userSlug/home renders the home page HTML
  const homeRes = await worker.fetch(
    new Request(`https://pazo.test/${regData.userSlug}/home`, { headers: { cookie } }),
    env
  );
  assert.equal(homeRes.status, 200);
  const homeHtml = await homeRes.text();
  assert.ok(homeHtml.includes("Negócios") || homeHtml.includes("Workspaces"));
  assert.ok(!homeHtml.includes("Dona Alpha"));
  assert.equal((await db.prepare("SELECT name FROM users WHERE email = ?1").bind("dona@alpha.com").first<{ name: string }>())?.name, "");
  assert.ok(homeHtml.includes("Criar Novo Negócio") || homeHtml.includes("Criar meu primeiro workspace") || homeHtml.includes("Novo Workspace"));

  // Visiting /login while authenticated redirects to /:userSlug/home
  const loginVisit = await worker.fetch(
    new Request("https://pazo.test/login", { headers: { cookie } }),
    env
  );
  assert.equal(loginVisit.status, 302);
  assert.equal(loginVisit.headers.get("location"), `https://pazo.test/${regData.userSlug}/home`);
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
        businessSector: "dentistry",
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

  // 3. Owner creates Workspace 2 (Estética)
  const createWs2 = await worker.fetch(
    new Request("https://pazo.test/api/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({
        name: "Estética Harmonização",
        businessSector: "aesthetics",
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
      body: JSON.stringify({ name: "Odonto Matriz Prime" }),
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

  // In /api/clinic/profile, User 2 has isOwner: false
  const user2Profile = await worker.fetch(
    new Request("https://pazo.test/api/clinic/profile", {
      headers: { cookie: user2ActiveCookie, "X-Workspace-Slug": ws1Slug },
    }),
    env
  );
  assert.equal(user2Profile.status, 200);
  const u2ProfData = (await user2Profile.json()) as any;
  assert.equal(u2ProfData.isOwner, false);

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

  // Upgrade Owner to 'pro' plan on users table
  const now = new Date();
  const subEnds = new Date(now.getTime() + 30 * 86400000).toISOString();
  await db.prepare("UPDATE users SET plan_tier = 'pro', plan_offer_id = 'pro-v1', commercial_status = 'active', subscription_ends_at = ?2, quota_anchor_at = ?3 WHERE id = ?1")
    .bind(ownerUserId, subEnds, now.toISOString()).run();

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

  // Initial quota is 1000 responses for both workspaces
  const initialUsageA = await planUsage(env, tenantA, ownerUserId);
  const initialUsageB = await planUsage(env, tenantB, ownerUserId);
  assert.equal(initialUsageA.available.responses, 1000);
  assert.equal(initialUsageB.available.responses, 1000);

  // Consume 600 responses in Workspace A
  assert.equal(await reservePlanUsage(env, tenantA, "responses", "req-wsa-1", 600), "reserved");

  // Check quota usage across workspaces - both reflect the 600 consumed
  const usageAAfter600 = await planUsage(env, tenantA, ownerUserId);
  const usageBAfter600 = await planUsage(env, tenantB, ownerUserId);
  assert.equal(usageAAfter600.used.responses, 600);
  assert.equal(usageAAfter600.available.responses, 400);
  assert.equal(usageBAfter600.used.responses, 600);
  assert.equal(usageBAfter600.available.responses, 400);

  // Consume 400 responses in Workspace B
  assert.equal(await reservePlanUsage(env, tenantB, "responses", "req-wsb-1", 400), "reserved");

  // Total consumed = 1000 (quota exhausted)
  const usageAFull = await planUsage(env, tenantA, ownerUserId);
  const usageBFull = await planUsage(env, tenantB, ownerUserId);
  assert.equal(usageAFull.used.responses, 1000);
  assert.equal(usageAFull.available.responses, 0);
  assert.equal(usageBFull.used.responses, 1000);
  assert.equal(usageBFull.available.responses, 0);

  // Any further reservations in EITHER workspace are blocked by the owner user quota
  assert.equal(await reservePlanUsage(env, tenantA, "responses", "req-wsa-overflow", 1), "limit");
  assert.equal(await reservePlanUsage(env, tenantB, "responses", "req-wsb-overflow", 1), "limit");

  // When Member operates within Workspace A, the effective plan is 'pro' from the Owner
  const memberBizCheck = await worker.fetch(
    new Request("https://pazo.test/api/clinic/whatsapp/status", {
      headers: { cookie: memberCookie, "X-Workspace-Slug": wsASlug },
    }),
    env
  );
  assert.equal(memberBizCheck.status, 200);

  // Member checking billing in Workspace A sees Owner's aggregated quota
  const memberBillingCheck = await worker.fetch(
    new Request("https://pazo.test/api/billing", {
      headers: { cookie: memberCookie, "X-Workspace-Slug": wsASlug },
    }),
    env
  );
  assert.equal(memberBillingCheck.status, 200);
  const billingData = (await memberBillingCheck.json()) as any;
  assert.equal(billingData.plan, "pro");
  assert.equal(billingData.usage.available.responses, 0);
  assert.equal(billingData.usage.used.responses, 1000);
});

test("Home empty state and sidebar workspace selector UI structure", async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), "migrations"));
  const env = createTestEnv(db);

  // Register user
  const reg = await registerTestAccount(env, "dra.julia@odonto.com", "password123");
  const cookie = reg.headers.get("set-cookie")!;
  const data = (await reg.json()) as any;
  const userSlug = data.userSlug;

  // 1. Visit /:userSlug/home
  const homeRes = await worker.fetch(
    new Request(`https://pazo.test/${userSlug}/home`, { headers: { cookie } }),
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

  // Home empty state exists with required prompt
  assert.ok(homeHtml.includes('id="homeNoWorkspaceState"'));
  assert.ok(homeHtml.includes("Selecione ou crie um negócio para começar") || homeHtml.includes("Selecione ou crie um workspace para começar"));

  // Operational view gates exist
  assert.ok(homeHtml.includes('id="viewChatNoWsGate"'));
  assert.ok(homeHtml.includes('id="viewAgendaNoWsGate"'));
  assert.ok(homeHtml.includes('id="viewConfigNoWsGate"'));
  assert.ok(homeHtml.includes('id="viewSettingsNoWsGate"'));
  assert.ok(homeHtml.includes('id="viewSupportNoWsGate"'));
  assert.ok(homeHtml.includes('id="viewPlanNoWsGate"'));
  assert.ok(homeHtml.includes('id="viewWorkspaceSettingsNoWsGate"'));

  // 2. Create a workspace
  const createWs = await worker.fetch(
    new Request("https://pazo.test/api/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        name: "Consultório Júlia",
        businessSector: "dentistry",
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
  assert.ok(wsHtml.includes('id="homeWorkspaceActiveContainer"'));
  assert.ok(wsHtml.includes('id="workspaceSettingsIconBtn"'));
});

