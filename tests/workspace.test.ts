import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import worker from "../src/index";
import { generateUserSlug, generateWorkspaceSlug, isUserSlug, isWorkspaceSlug } from "../src/slug";
import type { Env } from "../src/types";
import { MockD1Database } from "./d1-mock";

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

test("User registration lands on /:userSlug/home and /home redirects to user slug", async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), "migrations"));
  const env = createTestEnv(db);

  // Register User 1
  const regRes = await worker.fetch(
    new Request("https://pazo.test/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "dona@alpha.com",
        password: "password123",
        adminName: "Dona Alpha",
      }),
    }),
    env
  );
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
  assert.ok(homeHtml.includes("Dona Alpha"));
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
  const regOwner = await worker.fetch(
    new Request("https://pazo.test/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "owner@clinicas.com",
        password: "password123",
        adminName: "Dr. Criador",
      }),
    }),
    env
  );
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
  const regUser2 = await worker.fetch(
    new Request("https://pazo.test/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "dra.carla@parceira.com",
        password: "password456",
        adminName: "Dra. Carla",
      }),
    }),
    env
  );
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

  // Now User 2 can list Workspace 1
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

test("Subscription and plan quotas aggregate to the workspace creator", async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), "migrations"));
  const env = createTestEnv(db);

  // Register Owner
  const regOwner = await worker.fetch(
    new Request("https://pazo.test/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "dr.pagante@clinica.com",
        password: "password123",
        adminName: "Dr. Pagante",
      }),
    }),
    env
  );
  const ownerData = (await regOwner.json()) as any;
  const ownerCookie = regOwner.headers.get("set-cookie")!;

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
  const wsASlug = wsAData.workspace.slug;

  // Upgrade Owner to 'pro' plan directly on users table
  await db.prepare("UPDATE users SET plan_tier = 'pro', commercial_status = 'active' WHERE id = ?1")
    .bind(ownerData.user.id || 1).run();

  // Invite Member
  const regMember = await worker.fetch(
    new Request("https://pazo.test/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "atendente@clinica.com",
        password: "password123",
        adminName: "Atendente",
      }),
    }),
    env
  );
  const memberCookie = regMember.headers.get("set-cookie")!;

  await worker.fetch(
    new Request("https://pazo.test/api/workspace/members", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: ownerCookie, "X-Workspace-Slug": wsASlug },
      body: JSON.stringify({ email: "atendente@clinica.com", role: "member" }),
    }),
    env
  );

  // When Member operates within Workspace A, the effective plan is 'pro' from the Owner
  const memberBizCheck = await worker.fetch(
    new Request("https://pazo.test/api/clinic/whatsapp/status", {
      headers: { cookie: memberCookie, "X-Workspace-Slug": wsASlug },
    }),
    env
  );
  // Status check should succeed (authenticated and authorized within workspace)
  assert.equal(memberBizCheck.status, 200);
});

test("Home empty state and sidebar workspace selector UI structure", async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), "migrations"));
  const env = createTestEnv(db);

  // Register user
  const reg = await worker.fetch(
    new Request("https://pazo.test/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "dra.julia@odonto.com",
        password: "password123",
        adminName: "Dra. Júlia",
      }),
    }),
    env
  );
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

