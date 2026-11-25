import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import worker from "../src/index";
import { hashPassword, verifyPassword, decryptTenantToken, encryptTenantToken } from "../src/account/auth";
import type { Env } from "../src/shared/types";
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

async function seedClinicAndUsers(db: MockD1Database) {
  const adminHash = await hashPassword("secret123");
  const staffHash = await hashPassword("staff123");
  const otherHash = await hashPassword("other123");

  await db
    .prepare(
      `INSERT INTO tenants (id, name, phone_number_id, bot_config, active)
       VALUES
       ('clinica-a', 'Clínica Alpha', 'unconfigured:clinica-a', '{"clinic_name":"Clínica Alpha"}', 1),
       ('clinica-b', 'Clínica Beta', '999888777666', '{"clinic_name":"Clínica Beta"}', 1),
       ('lab', 'Clínica Teste', '1459702903890342', '{"clinic_name":"Clínica Teste"}', 1)`
    )
    .run();

  await db
    .prepare(
      `INSERT INTO users (tenant_id, email, password_hash, name, role, active)
       VALUES
       ('clinica-a', 'admin@alpha.com', ?1, 'Dra. Alpha', 'user', 1),
       ('clinica-a', 'recepcao@alpha.com', ?2, 'Recepção Alpha', 'user', 1),
       ('clinica-b', 'admin@beta.com', ?3, 'Dr. Beta', 'user', 1)`
    )
    .bind(adminHash, staffHash, otherHash)
    .run();
  db.sqlite.exec(`
    UPDATE tenants SET slug=id WHERE id IN ('clinica-a','clinica-b');
    UPDATE tenants SET owner_user_id=(SELECT id FROM users WHERE email='admin@alpha.com') WHERE id='clinica-a';
    UPDATE tenants SET owner_user_id=(SELECT id FROM users WHERE email='admin@beta.com') WHERE id='clinica-b';
    INSERT INTO workspace_members(workspace_id,user_id,role)
    SELECT id,owner_user_id,'owner' FROM tenants WHERE owner_user_id IS NOT NULL;
    INSERT INTO workspace_members(workspace_id,user_id,role)
    SELECT 'clinica-a',id,'member' FROM users WHERE email='recepcao@alpha.com';
    INSERT INTO professionals(tenant_id,name,working_days,start_hour,end_hour)
    VALUES ('clinica-a','Equipe','[0,1,2,3,4,5,6]','08:00','18:00');
  `);

}

async function loginAndGetCookie(env: Env, email: string, password: string): Promise<string> {
  const res = await worker.fetch(
    new Request("https://pazo.test/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    }),
    env
  );
  assert.equal(res.status, 200);
  const setCookie = res.headers.get("set-cookie") || "";
  const match = setCookie.match(/auth_session=([^;]+)/);
  assert.ok(match, "Expected auth_session cookie");
  const cookie = `auth_session=${match[1]}`;
  const data = await res.json() as any;
  const list = await worker.fetch(new Request('https://pazo.test/api/workspaces', { headers: { cookie } }), env);
  const { workspaces } = await list.json() as any;
  if (!workspaces?.length) return cookie;
  const page = await worker.fetch(new Request(`https://pazo.test/${data.user.slug}/${workspaces[0].slug}`, { headers: { cookie } }), env);
  return page.headers.get('set-cookie')?.split(';')[0] || cookie;
}

test("Auth crypto: PBKDF2 password hashing and AES-256-GCM token encryption", async () => {
  const hash = await hashPassword("MinhaSenhaForte!");
  assert.ok(hash.startsWith("pbkdf2_v1:"));
  assert.equal(await verifyPassword("MinhaSenhaForte!", hash), true);
  assert.equal(await verifyPassword("SenhaErrada", hash), false);

  const enc = await encryptTenantToken("EAAG_TOKEN_SECRETO_123", "master_key_123");
  assert.ok(enc.startsWith("enc:v1:"));
  assert.notEqual(enc, "EAAG_TOKEN_SECRETO_123");
  assert.equal(await decryptTenantToken(enc, "master_key_123"), "EAAG_TOKEN_SECRETO_123");
  assert.equal(await decryptTenantToken(enc, "wrong_master_key"), null);
});

test("Clinic profile & own password update (PBKDF2) + bot_config sync", async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve("migrations"));
  await seedClinicAndUsers(db);
  const env = createTestEnv(db);

  const adminCookie = await loginAndGetCookie(env, "admin@alpha.com", "secret123");
  const staffCookie = await loginAndGetCookie(env, "recepcao@alpha.com", "staff123");

  // GET /api/clinic/profile
  const getRes = await worker.fetch(
    new Request("https://pazo.test/api/clinic/profile", { headers: { cookie: adminCookie } }),
    env
  );
  assert.equal(getRes.status, 200);
  const getData = (await getRes.json()) as any;
  assert.equal(getData.clinic.id, "clinica-a");
  assert.equal(getData.whatsapp.configured, false);
  assert.equal(getData.whatsapp.raw_phone_number_id, "unconfigured:clinica-a");
  assert.equal(getData.canManageWorkspace, true);

  // Staff cannot mutate clinic profile
  const staffPatchRes = await worker.fetch(
    new Request("https://pazo.test/api/clinic/profile", {
      method: "PATCH",
      headers: { cookie: staffCookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "Tentativa Indevida" }),
    }),
    env
  );
  assert.equal(staffPatchRes.status, 403);

  // Admin updates clinic profile and syncs bot_config.clinic_name
  const patchRes = await worker.fetch(
    new Request("https://pazo.test/api/clinic/profile", {
      method: "PATCH",
      headers: { cookie: adminCookie, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Clínica Alpha Premium",
        legal_name: "Alpha Odontologia LTDA",
        cnpj: "12.345.678/0001-99",
        responsible_name: "Dra. Alpha",
        admin_phone: "(11) 99999-0000",
        contact_email: "contato@alpha.com",
      }),
    }),
    env
  );
  assert.equal(patchRes.status, 200);
  const patchData = (await patchRes.json()) as any;
  assert.equal(patchData.clinic.name, "Clínica Alpha Premium");
  assert.equal(patchData.clinic.cnpj, "12.345.678/0001-99");

  const tenantRow = await db.prepare("SELECT name, bot_config FROM tenants WHERE id = 'clinica-a'").first<any>();
  assert.equal(tenantRow.name, "Clínica Alpha Premium");
  assert.equal(JSON.parse(tenantRow.bot_config).clinic_name, "Clínica Alpha Premium");

  // Staff CAN change their own password
  const badPwdRes = await worker.fetch(
    new Request("https://pazo.test/api/clinic/password", {
      method: "POST",
      headers: { cookie: staffCookie, "content-type": "application/json" },
      body: JSON.stringify({ currentPassword: "wrong", newPassword: "newpassword123" }),
    }),
    env
  );
  assert.equal(badPwdRes.status, 400);

  const okPwdRes = await worker.fetch(
    new Request("https://pazo.test/api/clinic/password", {
      method: "POST",
      headers: { cookie: staffCookie, "content-type": "application/json" },
      body: JSON.stringify({ currentPassword: "staff123", newPassword: "newpassword123" }),
    }),
    env
  );
  assert.equal(okPwdRes.status, 200);

  // Verify new PBKDF2 hash stored and login works with new password
  const staffUser = await db.prepare("SELECT password_hash FROM users WHERE email = 'recepcao@alpha.com'").first<any>();
  assert.ok(staffUser.password_hash.startsWith("pbkdf2_v1:"));
  await loginAndGetCookie(env, "recepcao@alpha.com", "newpassword123");
});

test("Account email update validates identity and preserves tenant isolation", async () => {
  const db = new MockD1Database(); db.applyMigrations(path.resolve("migrations"));
  await seedClinicAndUsers(db); const env = createTestEnv(db);
  const admin = await loginAndGetCookie(env, "admin@alpha.com", "secret123");
  const staff = await loginAndGetCookie(env, "recepcao@alpha.com", "staff123");
  const update = (cookie: string, email: string) => worker.fetch(new Request("https://pazo.test/api/clinic/email", {
    method: "PATCH", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ email })
  }), env);
  assert.equal((await update(staff, "staff-new@example.com")).status, 200);
  assert.equal((await update(admin, "bad-email")).status, 400);
  assert.equal((await update(admin, "admin@beta.com")).status, 409);
  assert.equal((await update(admin, " New@Example.com ")).status, 200);
  await loginAndGetCookie(env, "new@example.com", "secret123");
  assert.equal((await db.prepare("SELECT email FROM users WHERE tenant_id='clinica-b'").first<any>())?.email, "admin@beta.com");
});

test("Staff access is restricted and appointments retain their creator", async () => {
  const db = new MockD1Database(); db.applyMigrations(path.resolve("migrations"));
  await seedClinicAndUsers(db); const env = createTestEnv(db);
  const staff = await loginAndGetCookie(env, "recepcao@alpha.com", "staff123");
  const admin = await loginAndGetCookie(env, "admin@alpha.com", "secret123");
  for (const url of ["/api/business/config", "/api/clinic/whatsapp/status", "/api/clinic/profile", "/api/billing"]) {
    assert.equal((await worker.fetch(new Request("https://pazo.test" + url, {headers:{cookie:staff}}), env)).status, 403);
  }
  const professionalId = await db.prepare("SELECT id FROM professionals WHERE tenant_id='clinica-a'").first('id');
  await db.prepare("UPDATE tenants SET bot_config=json_set(bot_config,'$.procedure_items',json(?1)) WHERE id='clinica-a'")
    .bind(JSON.stringify([{ id: 'consulta', kind: 'service', name: 'Consulta', duration: '30 min' }])).run();
  const choices = await worker.fetch(new Request('https://pazo.test/api/professionals', { headers: { cookie: staff } }), env);
  assert.deepEqual((await choices.json() as any).services, [
    { id: 'consulta', name: 'Consulta', duration: '30 min', professionalIds: [professionalId] },
  ]);
  const created = await worker.fetch(new Request("https://pazo.test/api/appointments", {method:"POST",headers:{cookie:staff,"content-type":"application/json"},body:JSON.stringify({patientName:"Pessoa",serviceId:"consulta",scheduledAt:"2031-05-20 10:00",phone:"55119999",professionalId})}),env);
  assert.equal(created.status, 200);
  const data = await (await worker.fetch(new Request("https://pazo.test/api/appointments",{headers:{cookie:admin}}),env)).json() as any;
  assert.equal(data.appointments[0].created_by_name, "Recepção Alpha");
});

test("WhatsApp Meta Embedded Signup, AES-256-GCM storage, duplicate conflict, diagnostics & disconnect", async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve("migrations"));
  await seedClinicAndUsers(db);
  const env = createTestEnv(db);

  const alphaCookie = await loginAndGetCookie(env, "admin@alpha.com", "secret123");

  // 1. Diagnosis before connecting must show unconfigured and NEVER fallback to 'lab'
  const diagBeforeRes = await worker.fetch(
    new Request("https://pazo.test/api/clinic/whatsapp/diagnose", {
      method: "POST",
      headers: { cookie: alphaCookie },
    }),
    env
  );
  assert.equal(diagBeforeRes.status, 200);
  const diagBefore = (await diagBeforeRes.json()) as any;
  assert.equal(diagBefore.summary, "error");
  assert.equal(diagBefore.whatsapp.configured, false);
  assert.equal(diagBefore.whatsapp.raw_phone_number_id, "unconfigured:clinica-a");

  // 2. Mock Meta Graph API responses for Embedded Signup flow
  const originalFetch = globalThis.fetch;
  const calledUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    calledUrls.push(`${init?.method || "GET"} ${url}`);

    if (url.includes("/oauth/access_token")) {
      return new Response(JSON.stringify({ access_token: "EAAG_NEW_CLIENT_TOKEN", token_type: "bearer" }), { status: 200 });
    }
    if (url.includes("/debug_token")) {
      return new Response(
        JSON.stringify({
          data: {
            is_valid: true,
            granular_scopes: [{ scope: "whatsapp_business_management", target_ids: ["111222333444"] }],
          },
        }),
        { status: 200 }
      );
    }
    if (url.includes("/111222333444/phone_numbers")) {
      return new Response(
        JSON.stringify({
          data: [{ id: "555666777888", display_phone_number: "+55 11 98765-4321", verified_name: "Clínica Alpha Odonto" }],
        }),
        { status: 200 }
      );
    }
    if (url.includes("/555666777888?fields=")) {
      return new Response(
        JSON.stringify({
          id: "555666777888",
          display_phone_number: "+55 11 98765-4321",
          verified_name: "Clínica Alpha Odonto",
          quality_rating: "GREEN",
          code_verification_status: "VERIFIED",
        }),
        { status: 200 }
      );
    }
    if (url.includes("/111222333444/subscribed_apps") && init?.method === "POST") {
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    if (url.includes("/111222333444/subscribed_apps")) {
      return new Response(
        JSON.stringify({ data: [{ whatsapp_business_api_data: { id: "123456789012345", name: "Pazo AI" } }] }),
        { status: 200 }
      );
    }
    if (url.includes("/555666777888/register") && init?.method === "POST") {
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: { message: "Unexpected Graph URL: " + url } }), { status: 404 });
  }) as typeof fetch;

  try {
    // 3. Embedded Signup without explicit waba_id/phone_number_id (tests debug_token + phone_numbers discovery!)
    const esRes = await worker.fetch(
      new Request("https://pazo.test/api/clinic/whatsapp/embedded-signup", {
        method: "POST",
        headers: { cookie: alphaCookie, "content-type": "application/json" },
        body: JSON.stringify({ numberScenario: "new_dedicated", code: "meta_oauth_code_123", pin: "123456" }),
      }),
      env
    );
    assert.equal(esRes.status, 200);
    const esData = (await esRes.json()) as any;
    assert.equal(esData.success, true);
    assert.equal(esData.steps.tokenExchanged, true);
    assert.equal(esData.steps.webhookSubscribed, true);
    assert.equal(esData.steps.phoneRegistered, true);
    assert.equal(esData.whatsapp.configured, true);
    assert.equal(esData.whatsapp.phone_number_id, "555666777888");
    assert.equal(esData.whatsapp.waba_id, "111222333444");
    assert.equal(esData.whatsapp.token_source, "custom_encrypted");
    assert.equal(esData.whatsapp.display_phone_number, "+55 11 98765-4321");

    // Verify token stored in D1 is encrypted in AES-256-GCM and decrypts back cleanly
    const dbTenant = await db
      .prepare("SELECT phone_number_id, waba_id, access_token_enc, whatsapp_diagnosed_at FROM tenants WHERE id = 'clinica-a'")
      .first<any>();
    assert.ok(dbTenant.whatsapp_diagnosed_at);
    assert.ok(dbTenant.access_token_enc.startsWith("enc:v1:"));
    assert.equal(
      await decryptTenantToken(dbTenant.access_token_enc, env.TOKEN_ENCRYPTION_KEY!),
      "EAAG_NEW_CLIENT_TOKEN"
    );

    // 4. Duplicate phone_number_id owned by clinica-b must return 409 Conflict
    const dupRes = await worker.fetch(
      new Request("https://pazo.test/api/clinic/whatsapp/embedded-signup", {
        method: "POST",
        headers: { cookie: alphaCookie, "content-type": "application/json" },
        body: JSON.stringify({
          numberScenario: "new_dedicated",
          code: "meta_oauth_code_456",
          waba_id: "111222333444",
          phone_number_id: "999888777666",
        }),
      }),
      env
    );
    assert.equal(dupRes.status, 409);

    // 5. Diagnose after connection returns 'ok'
    const diagAfterRes = await worker.fetch(
      new Request("https://pazo.test/api/clinic/whatsapp/diagnose", {
        method: "POST",
        headers: { cookie: alphaCookie },
      }),
      env
    );
    assert.equal(diagAfterRes.status, 200);
    const diagAfter = (await diagAfterRes.json()) as any;
    assert.equal(diagAfter.summary, "ok");
    // 6. Disconnect resets phone_number_id to unconfigured:clinica-a and clears token
    const discRes = await worker.fetch(
      new Request("https://pazo.test/api/clinic/whatsapp/disconnect", {
        method: "POST",
        headers: { cookie: alphaCookie },
      }),
      env
    );
    assert.equal(discRes.status, 200);
    const discData = (await discRes.json()) as any;
    assert.equal(discData.whatsapp.configured, false);
    assert.equal(discData.whatsapp.raw_phone_number_id, "unconfigured:clinica-a");
    assert.equal(discData.whatsapp.has_custom_token, false);
    assert.equal((await db.prepare("SELECT whatsapp_diagnosed_at FROM tenants WHERE id='clinica-a'").first<any>()).whatsapp_diagnosed_at,null);

    // 7. Manual WhatsApp connection requires own token for regular clinics & encrypts it
    const manualMissingTokenRes = await worker.fetch(
      new Request("https://pazo.test/api/clinic/whatsapp/manual", {
        method: "POST",
        headers: { cookie: alphaCookie, "content-type": "application/json" },
        body: JSON.stringify({ numberScenario: "new_dedicated", phoneNumberId: "555666777888", wabaId: "111222333444" }),
      }),
      env
    );
    assert.equal(manualMissingTokenRes.status, 400);

    const manualOkRes = await worker.fetch(
      new Request("https://pazo.test/api/clinic/whatsapp/manual", {
        method: "POST",
        headers: { cookie: alphaCookie, "content-type": "application/json" },
        body: JSON.stringify({
          numberScenario: "new_dedicated",
          phoneNumberId: "555666777888",
          wabaId: "111222333444",
          accessToken: "EAAG_MANUAL_TOKEN_999",
        }),
      }),
      env
    );
    assert.equal(manualOkRes.status, 200);
    const manualOkData = (await manualOkRes.json()) as any;
    assert.equal(manualOkData.success, true);
    assert.equal(manualOkData.whatsapp.configured, true);
    assert.equal(manualOkData.whatsapp.token_source, "custom_encrypted");
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Verify /inbox redirects to the workspace dashboard and serves the settings view
  const inboxRedirect = await worker.fetch(
    new Request("https://pazo.test/inbox", { headers: { cookie: alphaCookie } }),
    env
  );
  assert.equal(inboxRedirect.status, 302);
  const targetUrl = new URL(inboxRedirect.headers.get("location")!);
  assert.ok(targetUrl.pathname.length > 1);

  const inboxRes = await worker.fetch(
    new Request(targetUrl.toString(), { headers: { cookie: alphaCookie } }),
    env
  );
  assert.equal(inboxRes.status, 200);
  const inboxHtml = await inboxRes.text();
  assert.ok(inboxHtml.includes('id="viewSettings"'));
  assert.ok(inboxHtml.includes('/js/inbox/settings.js'));

  assert.ok(calledUrls.some((u) => u.includes("/oauth/access_token")));
  assert.ok(calledUrls.some((u) => u.includes("/subscribed_apps")));
  assert.ok(calledUrls.some((u) => u.includes("/register")));
});

test("Password reset flow: request code via email and reset password securely", async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.join(process.cwd(), "migrations"));
  await seedClinicAndUsers(db);

  let sentEmail: any = null;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any) => {
    if (String(input) === "https://api.resend.com/emails") {
      sentEmail = JSON.parse(String(init.body));
      return Response.json({ id: "resend_msg_123" });
    }
    return originalFetch(input, init);
  }) as any;

  try {
    const env = createTestEnv(db, { RESEND_API_KEY: "resend_test_key" });

    // 1. Request password reset for valid user
    const forgotRes = await worker.fetch(
      new Request("https://pazo.test/api/auth/forgot-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "admin@alpha.com" }),
      }),
      env
    );
    assert.equal(forgotRes.status, 200);
    const forgotData = (await forgotRes.json()) as any;
    assert.equal(forgotData.success, true);
    assert.ok(sentEmail);
    assert.equal(sentEmail.to[0], "admin@alpha.com");

    // Extract the 6-digit code from email subject or body
    const codeMatch = sentEmail.subject.match(/\d{6}/);
    assert.ok(codeMatch);
    const code = codeMatch[0];

    // 2. Reject reset with invalid code
    const invalidResetRes = await worker.fetch(
      new Request("https://pazo.test/api/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "admin@alpha.com",
          code: "000000",
          newPassword: "nova_senha_super_segura_123",
        }),
      }),
      env
    );
    assert.equal(invalidResetRes.status, 400);

    // 3. Reject reset with short password
    const shortPassRes = await worker.fetch(
      new Request("https://pazo.test/api/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "admin@alpha.com",
          code,
          newPassword: "short",
        }),
      }),
      env
    );
    assert.equal(shortPassRes.status, 400);

    // 4. Successful reset with valid code and password
    const validResetRes = await worker.fetch(
      new Request("https://pazo.test/api/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "admin@alpha.com",
          code,
          newPassword: "nova_senha_super_segura_123",
        }),
      }),
      env
    );
    assert.equal(validResetRes.status, 200);
    const resetData = (await validResetRes.json()) as any;
    assert.equal(resetData.success, true);

    // 5. Code cannot be reused
    const reuseRes = await worker.fetch(
      new Request("https://pazo.test/api/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "admin@alpha.com",
          code,
          newPassword: "outra_senha_qualquer_123",
        }),
      }),
      env
    );
    assert.equal(reuseRes.status, 400);

    // 6. Login with new password works
    const loginRes = await worker.fetch(
      new Request("https://pazo.test/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "admin@alpha.com",
          password: "nova_senha_super_segura_123",
        }),
      }),
      env
    );
    assert.equal(loginRes.status, 200);
    const loginData = (await loginRes.json()) as any;
    assert.equal(loginData.success, true);
    assert.equal(loginData.user.email, "admin@alpha.com");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
