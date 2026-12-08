import test, { type TestContext } from 'node:test';
import { testWorkspaceBodyFor } from '../helpers/workspace-create';
import assert from 'node:assert/strict';
import path from 'node:path';
import worker from '../../src/index';
import type { Env } from '../../src/shared/types';
import { MockD1Database } from '../helpers/d1-mock';
import { createRegistrationVerification } from '../../src/account/registration-verification';
import { slugifyTeamName, validateTeamSlug } from '../../src/account/team-slug';
import { extractPortalSubdomain, resolvePortalHost } from '../../src/account/portal-host';

function createTestEnv(db: MockD1Database, overrides: Partial<Env> = {}): Env {
  return {
    DB: db as unknown as D1Database,
    INBOX: { send: async () => {}, sendBatch: async () => {} } as unknown as Queue<any>,
    META_APP_SECRETS: 'meta_app_secret_primary',
    WA_VERIFY_TOKEN: 'verify_token_test',
    ANTHROPIC_API_KEY: 'sk-ant-test',
    AUTH_SECRET: 'test_auth_secret_for_team_portal_tests_32',
    TOKEN_ENCRYPTION_KEY: 'test_token_aes_key_for_team_portal_32',
    GRAPH_VERSION: 'v26.0',
    CLAUDE_MODEL: 'claude-haiku-5-5',
    CLAUDE_EFFORT: 'low',
    APP_BASE_DOMAIN: 'pazo.dev',
    META_APP_ID: '123456',
    META_EMBEDDED_CONFIG_ID: '654321',
    META_IG_CONFIG_ID: '999888',
    IG_VERIFY_TOKEN: 'ig_verify',
    META_IG_REDIRECT_URI: 'https://pazo.dev/api/channels/instagram/callback',
    ...overrides,
  };
}

async function registerOwner(env: Env, email: string, password = 'password123') {
  const code = await createRegistrationVerification(env.DB, email.toLowerCase(), env.AUTH_SECRET!);
  const verify = await worker.fetch(
    new Request('https://pazo.dev/api/auth/register/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, code }),
    }),
    env,
  );
  assert.equal(verify.status, 200);
  const { verificationToken } = (await verify.json()) as { verificationToken: string };
  const res = await worker.fetch(
    new Request('https://pazo.dev/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, confirmPassword: password, verificationToken }),
    }),
    env,
  );
  assert.equal(res.status, 201);
  const data = (await res.json()) as any;
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  return { cookie, userSlug: data.userSlug as string };
}

async function createWorkspace(env: Env, cookie: string, name: string) {
  const res = await worker.fetch(
    new Request('https://pazo.dev/api/workspaces', {
      method: 'POST',
      headers: { 'X-Requested-With': 'Pazo', 'content-type': 'application/json', cookie },
      body: JSON.stringify(
        testWorkspaceBodyFor('test_auth_secret_for_team_portal_tests_32', name, undefined, {
          agenda: true,
          crm: true,
          followup: true,
          tracking: true,
        }),
      ),
    }),
    env,
  );
  assert.equal(res.status, 201);
  return ((await res.json()) as any).workspace as { id: string; slug: string; name: string };
}

test('Team slug derivation, RFC 1123 validation, reserved blocklist, and host resolution', async () => {
  assert.equal(slugifyTeamName('Clínica Viva & Saúde!'), 'clinica-viva-saude');
  assert.equal(slugifyTeamName('  ---Estúdio   Ágatha---  '), 'estudio-agatha');

  assert.equal(validateTeamSlug('clinica-viva').valid, true);
  assert.equal(validateTeamSlug('ab').valid, false);
  assert.equal(validateTeamSlug('-clinica').valid, false);
  assert.equal(validateTeamSlug('clinica-').valid, false);
  assert.equal(validateTeamSlug('clinica--viva').valid, false);
  assert.equal(validateTeamSlug('sub.clinica').valid, false);

  for (const reserved of [
    'www',
    'send',
    'rsend',
    'api',
    'admin',
    'equipe',
    'pazo',
    'login',
    'billing',
  ]) {
    assert.equal(validateTeamSlug(reserved).valid, false, `${reserved} should be reserved`);
  }

  assert.equal(extractPortalSubdomain('pazo.dev', 'pazo.dev'), null);
  assert.equal(extractPortalSubdomain('www.pazo.dev', 'pazo.dev'), null);
  assert.equal(extractPortalSubdomain('localhost', 'pazo.dev'), null);
  assert.equal(extractPortalSubdomain('clinica-viva.pazo.dev', 'pazo.dev'), 'clinica-viva');
  assert.equal(extractPortalSubdomain('clinica-viva.localhost', 'pazo.dev'), 'clinica-viva');
  assert.equal(extractPortalSubdomain('a.b.pazo.dev', 'pazo.dev'), 'a.b');

  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const env = createTestEnv(db);

  const mainCtx = await resolvePortalHost(new URL('https://pazo.dev/login'), env.DB, env);
  assert.equal(mainCtx.kind, 'main');

  const unknownCtx = await resolvePortalHost(
    new URL('https://inexistente.pazo.dev/login'),
    env.DB,
    env,
  );
  assert.equal(unknownCtx.kind, 'unknown_subdomain');

  const notFoundHtml = await worker.fetch(new Request('https://inexistente.pazo.dev/'), env);
  assert.equal(notFoundHtml.status, 404);
  assert.match(await notFoundHtml.text(), /Portal de equipe não encontrado/);

  const notFoundApi = await worker.fetch(
    new Request('https://inexistente.pazo.dev/api/auth/me'),
    env,
  );
  assert.equal(notFoundApi.status, 404);
});

test('Dynamic team subdomain setup, uniqueness conflict, slug edit confirmation, and immediate cutover', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const env = createTestEnv(db);

  const owner1 = await registerOwner(env, 'dono1@pazo.dev');
  const owner2 = await registerOwner(env, 'dono2@pazo.dev');

  // Initial state: no team configured
  const initialRes = await worker.fetch(
    new Request('https://pazo.dev/api/team', {
      headers: { 'X-Requested-With': 'Pazo', cookie: owner1.cookie },
    }),
    env,
  );
  assert.equal(initialRes.status, 200);
  const initial = (await initialRes.json()) as any;
  assert.equal(initial.team, null);

  // Slug check available & reserved
  const checkOk = (await (
    await worker.fetch(
      new Request('https://pazo.dev/api/team/slug-check?slug=clinica-viva', {
        headers: { 'X-Requested-With': 'Pazo', cookie: owner1.cookie },
      }),
      env,
    )
  ).json()) as any;
  assert.equal(checkOk.available, true);
  const checkReserved = (await (
    await worker.fetch(
      new Request('https://pazo.dev/api/team/slug-check?slug=send', {
        headers: { 'X-Requested-With': 'Pazo', cookie: owner1.cookie },
      }),
      env,
    )
  ).json()) as any;
  assert.equal(checkReserved.available, false);

  // Create team portal
  const createRes = await worker.fetch(
    new Request('https://pazo.dev/api/team', {
      method: 'PUT',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: owner1.cookie,
      },
      body: JSON.stringify({ name: 'Clínica Viva', slug: 'clinica-viva' }),
    }),
    env,
  );
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as any;
  assert.equal(created.portalUrl, 'https://clinica-viva.pazo.dev');

  // Second owner cannot steal the same slug
  const conflictRes = await worker.fetch(
    new Request('https://pazo.dev/api/team', {
      method: 'PUT',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: owner2.cookie,
      },
      body: JSON.stringify({ name: 'Outra Clínica', slug: 'clinica-viva' }),
    }),
    env,
  );
  assert.equal(conflictRes.status, 409);

  // Team portal serves branded login and blocks public registration/admin/checkout
  const portalRoot = await worker.fetch(new Request('https://clinica-viva.pazo.dev/'), env);
  assert.equal(portalRoot.status, 302);
  assert.equal(portalRoot.headers.get('location'), 'https://clinica-viva.pazo.dev/login');

  const portalLogin = await worker.fetch(new Request('https://clinica-viva.pazo.dev/login'), env);
  assert.equal(portalLogin.status, 200);
  const loginHtml = await portalLogin.text();
  assert.match(loginHtml, /<title>Entrar · Clínica Viva \| Pazo<\/title>/);
  assert.match(loginHtml, /id="authRoot"[^>]+data-auth-page="login"/);
  assert.match(loginHtml, /"teamName":"Clínica Viva"/);
  assert.doesNotMatch(loginHtml, /\/cadastro/);

  for (const blockedPath of ['/cadastro', '/register', '/admin', '/checkout']) {
    const res = await worker.fetch(new Request('https://clinica-viva.pazo.dev' + blockedPath), env);
    assert.equal(res.status, 404, blockedPath);
  }

  // Changing slug requires explicit confirmation
  const needConfirm = await worker.fetch(
    new Request('https://pazo.dev/api/team', {
      method: 'PUT',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: owner1.cookie,
      },
      body: JSON.stringify({ name: 'Clínica Viva Plus', slug: 'viva-plus' }),
    }),
    env,
  );
  assert.equal(needConfirm.status, 409);
  assert.equal(((await needConfirm.json()) as any).code, 'SLUG_CHANGE_CONFIRM_REQUIRED');

  const confirmed = await worker.fetch(
    new Request('https://pazo.dev/api/team', {
      method: 'PUT',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: owner1.cookie,
      },
      body: JSON.stringify({
        name: 'Clínica Viva Plus',
        slug: 'viva-plus',
        confirmSlugChange: true,
      }),
    }),
    env,
  );
  assert.equal(confirmed.status, 200);

  // Old subdomain returns 404 immediately; new subdomain is live
  assert.equal(
    (await worker.fetch(new Request('https://clinica-viva.pazo.dev/login'), env)).status,
    404,
  );
  assert.equal(
    (await worker.fetch(new Request('https://viva-plus.pazo.dev/login'), env)).status,
    200,
  );
});

test('Aceite de convite limita verificações de senha por conta, mesmo entre equipes e IPs', async (t) => {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(path.resolve('migrations'));
  const env = createTestEnv(db);
  const invitedEmail = 'pessoa-convidada@pazo.dev';
  await registerOwner(env, invitedEmail);
  const portals = [];
  for (const slug of ['limite-alpha', 'limite-beta']) {
    const owner = await registerOwner(env, `${slug}@pazo.dev`);
    await createWorkspace(env, owner.cookie, 'Workspace de teste');
    const headers = {
      'X-Requested-With': 'Pazo',
      'content-type': 'application/json',
      cookie: owner.cookie,
    };
    assert.equal(
      (
        await worker.fetch(
          new Request('https://pazo.dev/api/team', {
            method: 'PUT',
            headers,
            body: JSON.stringify({ name: slug, slug }),
          }),
          env,
        )
      ).status,
      201,
    );
    const invitation = await worker.fetch(
      new Request('https://pazo.dev/api/team/invites', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Convidada',
          email: invitedEmail,
          role: 'member',
          all_workspaces: true,
        }),
      }),
      env,
    );
    assert.equal(invitation.status, 201);
    const { inviteUrl, invite } = (await invitation.json()) as {
      inviteUrl: string;
      invite: { id: string };
    };
    portals.push({ inviteUrl, inviteId: invite.id, headers });
  }

  function accept(inviteUrl: string, password: string, requestNumber: number) {
    const url = new URL(inviteUrl);
    return worker.fetch(
      new Request(`${url.origin}/api/team/invite/${url.pathname.split('/').at(-1)}/accept`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'CF-Connecting-IP': `192.0.2.${requestNumber}`,
        },
        body: JSON.stringify({ password }),
      }),
      env,
    );
  }

  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const receipts = await Promise.all(
    Array.from({ length: 6 }, (_, index) =>
      accept(portals[index % portals.length].inviteUrl, 'senha-inválida', index + 1),
    ),
  );
  assert.deepEqual(
    receipts.map((response) => response.status).sort(),
    [401, 401, 401, 401, 401, 429],
  );

  const portal = portals[0];
  const resent = await worker.fetch(
    new Request(`https://pazo.dev/api/team/invites/${portal.inviteId}/resend`, {
      method: 'POST',
      headers: portal.headers,
    }),
    env,
  );
  assert.equal(resent.status, 200);
  const { inviteUrl } = (await resent.json()) as { inviteUrl: string };
  const blocked = await accept(inviteUrl, 'password123', 7);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('Retry-After'), '900');
  assert.equal(blocked.headers.get('Set-Cookie'), null);
  assert.deepEqual(await blocked.json(), {
    error: 'Muitas tentativas de confirmar a senha. Aguarde antes de tentar novamente.',
    code: 'RATE_LIMITED',
    retryAfterSeconds: 900,
  });
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM team_members').get()?.n, 0);

  now += 15 * 60_000;
  const accepted = await accept(inviteUrl, 'password123', 8);
  assert.equal(accepted.status, 200);
  assert.ok(accepted.headers.get('Set-Cookie'));
  assert.equal(
    db.sqlite.prepare('SELECT attempts FROM team_invite_password_limits').get()?.attempts,
    1,
  );
});

async function inviteFixture(t: TestContext, slug: string) {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(path.resolve('migrations'));
  const env = createTestEnv(db);
  const owner = await registerOwner(env, `dona-${slug}@pazo.dev`);
  const workspace = await createWorkspace(env, owner.cookie, 'Studio');
  const headers = {
    'X-Requested-With': 'Pazo',
    'content-type': 'application/json',
    cookie: owner.cookie,
  };
  const api = (route: string, method: string, body?: object) =>
    worker.fetch(
      new Request(`https://pazo.dev${route}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      }),
      env,
    );
  assert.equal((await api('/api/team', 'PUT', { name: 'Equipe', slug })).status, 201);
  const invite = async (email: string) => {
    const response = await api('/api/team/invites', 'POST', {
      name: 'Convidada',
      email,
      role: 'member',
      all_workspaces: true,
    });
    assert.equal(response.status, 201);
    return (await response.json()) as { inviteUrl: string; invite: { id: string } };
  };
  const accept = (inviteUrl: string) => {
    const url = new URL(inviteUrl);
    return worker.fetch(
      new Request(`${url.origin}/api/team/invite/${url.pathname.split('/').at(-1)}/accept`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'password123' }),
      }),
      env,
    );
  };
  /** Roda `action` logo depois da leitura cujo SQL casa com `pattern`, uma vez só. */
  const afterRead = (pattern: RegExp, action: () => Promise<void>) => {
    const prepare = db.prepare.bind(db);
    db.prepare = (sql: string) => {
      const statement = prepare(sql);
      if (!pattern.test(sql)) return statement;
      db.prepare = prepare;
      const bind = statement.bind.bind(statement);
      statement.bind = (...values: unknown[]) => {
        const bound = bind(...values);
        const first = bound.first.bind(bound);
        bound.first = (async (column?: string) => {
          const row = await first(column);
          await action();
          return row;
        }) as typeof bound.first;
        return bound;
      };
      return statement;
    };
  };
  const count = (sql: string) => Number(db.sqlite.prepare(sql).get()?.n);
  return { db, workspace, api, invite, accept, afterRead, count };
}

test('Convite revogado durante o aceite não vira acesso, e dois aceites simultâneos não quebram', async (t) => {
  const { api, invite, accept, afterRead, count } = await inviteFixture(t, 'convites-corrida');

  // A dona revoga o convite enquanto o aceite calcula o hash da senha.
  const revoked = await invite('revogada@pazo.dev');
  afterRead(/FROM team_invites\s+WHERE team_id = \?1 AND token_hash = \?2/, async () => {
    assert.equal((await api(`/api/team/invites/${revoked.invite.id}`, 'DELETE')).status, 200);
  });
  const late = await accept(revoked.inviteUrl);
  assert.equal(late.status, 404, 'convite revogado não dá acesso');
  assert.equal(count('SELECT count(*) AS n FROM team_members'), 0);
  assert.equal(
    count(`SELECT count(*) AS n FROM users WHERE email='revogada@pazo.dev'`),
    0,
    'não sobra conta criada pelo convite revogado',
  );

  // O mesmo link aberto duas vezes ao mesmo tempo: um aceite entra, o outro é avisado.
  const twice = await invite('dupla@pazo.dev');
  const results = await Promise.all([accept(twice.inviteUrl), accept(twice.inviteUrl)]);
  assert.deepEqual(results.map((response) => response.status).sort(), [200, 404]);
  assert.equal(count('SELECT count(*) AS n FROM team_members'), 1);
  assert.equal(count(`SELECT count(*) AS n FROM users WHERE email='dupla@pazo.dev'`), 1);
});

test('Editar o acesso de um membro removido no meio da edição responde 404 e não grava nada', async (t) => {
  const { workspace, api, invite, accept, afterRead, count } = await inviteFixture(
    t,
    'membro-corrida',
  );
  for (const email of ['uma@pazo.dev', 'outra@pazo.dev']) {
    assert.equal((await accept((await invite(email)).inviteUrl)).status, 200);
  }
  const { members } = (await (await api('/api/team', 'GET')).json()) as {
    members: { id: string }[];
  };
  assert.equal(members.length, 2);

  for (const [member, access] of [
    [members[0], { all_workspaces: false, workspace_ids: [workspace.id] }],
    [members[1], { all_workspaces: true, workspace_ids: [] }],
  ] as const) {
    afterRead(/SELECT id FROM team_members WHERE id = \?1 AND team_id = \?2/, async () => {
      assert.equal((await api(`/api/team/members/${member.id}`, 'DELETE')).status, 200);
    });
    const edited = await api(`/api/team/members/${member.id}`, 'PATCH', {
      role: 'admin',
      ...access,
    });
    assert.equal(edited.status, 404, JSON.stringify(access));
    assert.deepEqual(await edited.json(), { error: 'Membro não encontrado.' });
  }
  assert.equal(count('SELECT count(*) AS n FROM team_members'), 0);
  assert.equal(count('SELECT count(*) AS n FROM team_member_workspaces'), 0);
});

test('Magic-link invite lifecycle, team_only lock on pazo.dev, Atendente & Gestor permissions, Opção A, all_workspaces, multi-team isolation & instant revocation', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const env = createTestEnv(db);

  // Setup Owner A with 2 workspaces (upgrade to pro so owner can have multiple workspaces)
  const ownerA = await registerOwner(env, 'dono-a@pazo.dev');
  const ownerAId = (await db
    .prepare("SELECT id FROM users WHERE email='dono-a@pazo.dev'")
    .first<number>('id'))!;
  await db
    .prepare(
      "UPDATE users SET plan_tier='pro', plan_offer_id='pro-v1', subscription_ends_at=?2 WHERE id=?1",
    )
    .bind(ownerAId, new Date(Date.now() + 30 * 86400000).toISOString())
    .run();

  const wsA1 = await createWorkspace(env, ownerA.cookie, 'Unidade Centro');
  const wsA2 = await createWorkspace(env, ownerA.cookie, 'Unidade Jardins');

  await worker.fetch(
    new Request('https://pazo.dev/api/team', {
      method: 'PUT',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ownerA.cookie,
      },
      body: JSON.stringify({ name: 'Grupo Alpha', slug: 'grupo-alpha' }),
    }),
    env,
  );

  // Setup Owner B with 1 workspace + own team portal
  const ownerB = await registerOwner(env, 'dono-b@pazo.dev');
  const wsB1 = await createWorkspace(env, ownerB.cookie, 'Clínica Beta');
  await worker.fetch(
    new Request('https://pazo.dev/api/team', {
      method: 'PUT',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ownerB.cookie,
      },
      body: JSON.stringify({ name: 'Grupo Beta', slug: 'grupo-beta' }),
    }),
    env,
  );

  // 1. Invite new Atendente (only wsA1)
  const invAtendente = await worker.fetch(
    new Request('https://pazo.dev/api/team/invites', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ownerA.cookie,
      },
      body: JSON.stringify({
        name: 'Marina Atendente',
        email: 'marina@equipe.com',
        role: 'member',
        all_workspaces: false,
        workspace_ids: [wsA1.id],
      }),
    }),
    env,
  );
  assert.equal(invAtendente.status, 201);
  const invAtData = (await invAtendente.json()) as any;
  const oldToken = String(invAtData.inviteUrl).split('/convite/')[1];

  // Raw token must never be stored in DB (only SHA-256 hash)
  const storedInvite = await db
    .prepare('SELECT token_hash FROM team_invites WHERE id=?1')
    .bind(invAtData.invite.id)
    .first<{ token_hash: string }>();
  assert.ok(
    storedInvite && storedInvite.token_hash !== oldToken && storedInvite.token_hash.length === 64,
  );

  // Resend rotates token and invalidates old token
  const resendRes = await worker.fetch(
    new Request(`https://pazo.dev/api/team/invites/${invAtData.invite.id}/resend`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'Pazo', cookie: ownerA.cookie },
    }),
    env,
  );
  assert.equal(resendRes.status, 200);
  const newToken = String(((await resendRes.json()) as any).inviteUrl).split('/convite/')[1];
  assert.notEqual(newToken, oldToken);
  assert.equal(
    (
      await worker.fetch(
        new Request(`https://grupo-alpha.pazo.dev/api/team/invite/${oldToken}`),
        env,
      )
    ).status,
    404,
  );

  // Inspect fresh invite on team subdomain
  const inspectRes = await worker.fetch(
    new Request(`https://grupo-alpha.pazo.dev/api/team/invite/${newToken}`),
    env,
  );
  assert.equal(inspectRes.status, 200);
  const inspectData = (await inspectRes.json()) as any;
  assert.equal(inspectData.valid, true);
  assert.equal(inspectData.hasExistingAccount, false);
  assert.equal(inspectData.invite.role, 'member');

  // Accept invite creates team_only user and redirects Atendente directly to #conversas
  const acceptAt = await worker.fetch(
    new Request(`https://grupo-alpha.pazo.dev/api/team/invite/${newToken}/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'senhaforte123', name: 'Marina Silva' }),
    }),
    env,
  );
  assert.equal(acceptAt.status, 200);
  const acceptAtData = (await acceptAt.json()) as any;
  assert.match(acceptAtData.redirect, new RegExp(`/${wsA1.slug}#conversas$`));
  const atendenteCookie = acceptAt.headers.get('set-cookie')!.split(';')[0];

  // Verify account_kind = 'team_only' and blocked from logging in on pazo.dev
  const marinaRow = await db
    .prepare("SELECT slug, account_kind FROM users WHERE email='marina@equipe.com'")
    .first<{ slug: string; account_kind: string }>();
  assert.equal(marinaRow?.account_kind, 'team_only');

  const mainLoginBlocked = await worker.fetch(
    new Request('https://pazo.dev/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'marina@equipe.com', password: 'senhaforte123' }),
    }),
    env,
  );
  assert.equal(mainLoginBlocked.status, 403);
  assert.equal(((await mainLoginBlocked.json()) as any).code, 'TEAM_ONLY_ACCOUNT');

  // Atendente hitting /:userSlug/dashboard on team portal is redirected straight to #conversas
  const dashRedirect = await worker.fetch(
    new Request(`https://grupo-alpha.pazo.dev/${marinaRow!.slug}/dashboard`, {
      headers: { 'X-Requested-With': 'Pazo', cookie: atendenteCookie },
    }),
    env,
  );
  assert.equal(dashRedirect.status, 302);
  assert.match(dashRedirect.headers.get('location') || '', new RegExp(`/${wsA1.slug}#conversas$`));

  // Atendente sees only wsA1, allowed daily ops, blocked on overview/followup/rules/settings/team/billing
  const atWorkspaces = (await (
    await worker.fetch(
      new Request('https://grupo-alpha.pazo.dev/api/workspaces', {
        headers: { 'X-Requested-With': 'Pazo', cookie: atendenteCookie },
      }),
      env,
    )
  ).json()) as any;
  assert.deepEqual(
    atWorkspaces.workspaces.map((w: any) => w.id),
    [wsA1.id],
  );

  assert.equal(
    (
      await worker.fetch(
        new Request('https://grupo-alpha.pazo.dev/api/channels/whatsapp/conversations', {
          headers: {
            'X-Requested-With': 'Pazo',
            cookie: atendenteCookie,
            'X-Workspace-Slug': wsA1.slug,
          },
        }),
        env,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await worker.fetch(
        new Request('https://grupo-alpha.pazo.dev/api/appointments?from=2030-01-01&to=2030-02-01', {
          headers: {
            'X-Requested-With': 'Pazo',
            cookie: atendenteCookie,
            'X-Workspace-Slug': wsA1.slug,
          },
        }),
        env,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await worker.fetch(
        new Request('https://grupo-alpha.pazo.dev/api/workspace/crm/pipeline', {
          headers: {
            'X-Requested-With': 'Pazo',
            cookie: atendenteCookie,
            'X-Workspace-Slug': wsA1.slug,
          },
        }),
        env,
      )
    ).status,
    200,
  );

  for (const blockedPath of [
    '/api/overview',
    '/api/workspace/followup/config',
    '/api/rules',
    '/api/catalog',
    '/api/workspace/settings',
    '/api/team',
    '/api/billing',
  ]) {
    const res = await worker.fetch(
      new Request('https://grupo-alpha.pazo.dev' + blockedPath, {
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: atendenteCookie,
          'X-Workspace-Slug': wsA1.slug,
        },
      }),
      env,
    );
    assert.equal(res.status, 403, `Atendente must get 403 on ${blockedPath}`);
  }

  // Cookie from grupo-alpha is rejected on pazo.dev and on grupo-beta
  assert.equal(
    (
      await worker.fetch(
        new Request('https://pazo.dev/api/workspaces', {
          headers: { 'X-Requested-With': 'Pazo', cookie: atendenteCookie },
        }),
        env,
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await worker.fetch(
        new Request('https://grupo-beta.pazo.dev/api/workspaces', {
          headers: { 'X-Requested-With': 'Pazo', cookie: atendenteCookie },
        }),
        env,
      )
    ).status,
    401,
  );

  // 2. Invite SAME email (marina@equipe.com) to Team B as Gestor (all_workspaces = true)
  const invGestorB = await worker.fetch(
    new Request('https://pazo.dev/api/team/invites', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ownerB.cookie,
      },
      body: JSON.stringify({
        name: 'Marina Gestora',
        email: 'marina@equipe.com',
        role: 'admin',
        all_workspaces: true,
        workspace_ids: [],
      }),
    }),
    env,
  );
  assert.equal(invGestorB.status, 201);
  const tokenB = String(((await invGestorB.json()) as any).inviteUrl).split('/convite/')[1];

  const inspectB = (await (
    await worker.fetch(new Request(`https://grupo-beta.pazo.dev/api/team/invite/${tokenB}`), env)
  ).json()) as any;
  assert.equal(inspectB.hasExistingAccount, true);

  // Wrong password rejected; correct password links membership to Team B
  assert.equal(
    (
      await worker.fetch(
        new Request(`https://grupo-beta.pazo.dev/api/team/invite/${tokenB}/accept`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ password: 'wrongpassword' }),
        }),
        env,
      )
    ).status,
    401,
  );

  const acceptB = await worker.fetch(
    new Request(`https://grupo-beta.pazo.dev/api/team/invite/${tokenB}/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'senhaforte123' }),
    }),
    env,
  );
  assert.equal(acceptB.status, 200);
  const acceptBData = (await acceptB.json()) as any;
  assert.match(acceptBData.redirect, /\/dashboard$/);
  const gestorBCookie = acceptB.headers.get('set-cookie')!.split(';')[0];

  // Multi-team isolation: on grupo-beta she sees ONLY wsB1; on grupo-alpha she still sees ONLY wsA1
  const betaWs = (await (
    await worker.fetch(
      new Request('https://grupo-beta.pazo.dev/api/workspaces', {
        headers: { 'X-Requested-With': 'Pazo', cookie: gestorBCookie },
      }),
      env,
    )
  ).json()) as any;
  assert.deepEqual(
    betaWs.workspaces.map((w: any) => w.id),
    [wsB1.id],
  );

  // Gestor accesses Overview filtered to wsB1, rules, catalog, settings
  const betaOverview = await worker.fetch(
    new Request('https://grupo-beta.pazo.dev/api/overview', {
      headers: { 'X-Requested-With': 'Pazo', cookie: gestorBCookie },
    }),
    env,
  );
  assert.equal(betaOverview.status, 200);
  const betaOvData = (await betaOverview.json()) as any;
  assert.deepEqual(
    betaOvData.workspaces.map((w: any) => w.slug),
    [wsB1.slug],
  );
  assert.equal(betaOvData.pool, null);

  assert.equal(
    (
      await worker.fetch(
        new Request('https://grupo-beta.pazo.dev/api/workspace/settings', {
          headers: {
            'X-Requested-With': 'Pazo',
            cookie: gestorBCookie,
            'X-Workspace-Slug': wsB1.slug,
          },
        }),
        env,
      )
    ).status,
    200,
  );

  // Opção A: Meta OAuth start/embedded-signup blocked on team portal with MAIN_DOMAIN_REQUIRED, while status works
  const waStatus = await worker.fetch(
    new Request('https://grupo-beta.pazo.dev/api/channels/whatsapp/status', {
      headers: { 'X-Requested-With': 'Pazo', cookie: gestorBCookie, 'X-Workspace-Slug': wsB1.slug },
    }),
    env,
  );
  assert.equal(waStatus.status, 200);
  assert.equal(((await waStatus.json()) as any).canConnectOAuth, false);

  const waConnectBlocked = await worker.fetch(
    new Request('https://grupo-beta.pazo.dev/api/channels/whatsapp/embedded-signup', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: gestorBCookie,
        'X-Workspace-Slug': wsB1.slug,
      },
      body: JSON.stringify({ code: 'abc' }),
    }),
    env,
  );
  assert.equal(waConnectBlocked.status, 403);
  assert.equal(((await waConnectBlocked.json()) as any).code, 'MAIN_DOMAIN_REQUIRED');

  const igStatus = await worker.fetch(
    new Request('https://grupo-beta.pazo.dev/api/channels/instagram/status', {
      headers: { 'X-Requested-With': 'Pazo', cookie: gestorBCookie, 'X-Workspace-Slug': wsB1.slug },
    }),
    env,
  );
  assert.equal(igStatus.status, 200);
  assert.equal(((await igStatus.json()) as any).canConnectOAuth, false);

  const igConnectBlocked = await worker.fetch(
    new Request('https://grupo-beta.pazo.dev/api/channels/instagram/connect/start', {
      headers: { 'X-Requested-With': 'Pazo', cookie: gestorBCookie, 'X-Workspace-Slug': wsB1.slug },
    }),
    env,
  );
  assert.equal(igConnectBlocked.status, 403);
  assert.equal(((await igConnectBlocked.json()) as any).code, 'MAIN_DOMAIN_REQUIRED');

  // 3. Edit Marina's access in Team A to all_workspaces = true and role = admin; create a 3rd workspace later -> auto-granted!
  const teamADetails = (await (
    await worker.fetch(
      new Request('https://pazo.dev/api/team', {
        headers: { 'X-Requested-With': 'Pazo', cookie: ownerA.cookie },
      }),
      env,
    )
  ).json()) as any;
  const marinaMemberA = teamADetails.members[0];
  const patchMember = await worker.fetch(
    new Request(`https://pazo.dev/api/team/members/${marinaMemberA.id}`, {
      method: 'PATCH',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ownerA.cookie,
      },
      body: JSON.stringify({ role: 'admin', all_workspaces: true, workspace_ids: [] }),
    }),
    env,
  );
  assert.equal(patchMember.status, 200);

  const wsA3 = await createWorkspace(env, ownerA.cookie, 'Unidade Nova');
  const alphaWsAfter = (await (
    await worker.fetch(
      new Request('https://grupo-alpha.pazo.dev/api/workspaces', {
        headers: { 'X-Requested-With': 'Pazo', cookie: atendenteCookie },
      }),
      env,
    )
  ).json()) as any;
  assert.deepEqual(
    alphaWsAfter.workspaces.map((w: any) => w.id).sort(),
    [wsA1.id, wsA2.id, wsA3.id].sort(),
  );
  assert.equal(alphaWsAfter.workspaces[0].role, 'admin');

  // 4. Revoke Marina from Team A -> immediately fails on grupo-alpha, but stays active on grupo-beta!
  const revokeA = await worker.fetch(
    new Request(`https://pazo.dev/api/team/members/${marinaMemberA.id}`, {
      method: 'DELETE',
      headers: { 'X-Requested-With': 'Pazo', cookie: ownerA.cookie },
    }),
    env,
  );
  assert.equal(revokeA.status, 200);

  assert.equal(
    (
      await worker.fetch(
        new Request('https://grupo-alpha.pazo.dev/api/workspaces', {
          headers: { 'X-Requested-With': 'Pazo', cookie: atendenteCookie },
        }),
        env,
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await worker.fetch(
        new Request('https://grupo-beta.pazo.dev/api/workspaces', {
          headers: { 'X-Requested-With': 'Pazo', cookie: gestorBCookie },
        }),
        env,
      )
    ).status,
    200,
  );

  // 5. Verify legacy tables were dropped by migration 0005 and /api/workspaces exposes team_structure + hasTeamDirectory
  const legacyTables = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('workspace_members','workspace_invites')",
    )
    .all();
  assert.equal(legacyTables.results.length, 0);

  // Owner A revoked their only member and has no invites/team_structure='team' -> hasTeamDirectory=false
  const ownerAWsBefore = (await (
    await worker.fetch(
      new Request('https://pazo.dev/api/workspaces', {
        headers: { 'X-Requested-With': 'Pazo', cookie: ownerA.cookie },
      }),
      env,
    )
  ).json()) as any;
  assert.equal(ownerAWsBefore.hasTeamDirectory, false);
  assert.equal(ownerAWsBefore.workspaces[0].team_structure, 'solo');

  // Duas pessoas ativas aparecem como equipe em /api/workspaces.
  await db
    .prepare("INSERT INTO business_people(tenant_id,name) VALUES (?1,'Ana'),(?1,'Téo')")
    .bind(wsA1.id)
    .run();
  const ownerAWsAfter = (await (
    await worker.fetch(
      new Request('https://pazo.dev/api/workspaces', {
        headers: { 'X-Requested-With': 'Pazo', cookie: ownerA.cookie },
      }),
      env,
    )
  ).json()) as any;
  assert.equal(
    ownerAWsAfter.workspaces.some((w: any) => w.id === wsA1.id && w.team_structure === 'team'),
    true,
  );

  // Owner B still has Marina as active member -> hasTeamDirectory=true
  const ownerBWs = (await (
    await worker.fetch(
      new Request('https://pazo.dev/api/workspaces', {
        headers: { 'X-Requested-With': 'Pazo', cookie: ownerB.cookie },
      }),
      env,
    )
  ).json()) as any;
  assert.equal(ownerBWs.hasTeamDirectory, true);
});
