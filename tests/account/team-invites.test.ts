import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../src/index';
import { testDb } from '../helpers/fixtures';
import { createWorkspace, inviteFixture, registerOwner, teamEnv } from '../helpers/team-fixtures';

test('Aceite de convite limita verificações de senha por conta, mesmo entre equipes e IPs', async (t) => {
  const db = testDb(t);
  const env = teamEnv(db);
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
          role: 'viewer',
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

test('Magic-link invite lifecycle, team_only lock on pazo.dev, viewer & admin permissions, Opção A, all_workspaces, multi-team isolation & instant revocation', async () => {
  const db = testDb();
  const env = teamEnv(db);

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

  // 1. Invite new viewer (only wsA1)
  const invViewer = await worker.fetch(
    new Request('https://pazo.dev/api/team/invites', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ownerA.cookie,
      },
      body: JSON.stringify({
        name: 'Marina',
        email: 'marina@equipe.com',
        role: 'viewer',
        all_workspaces: false,
        workspace_ids: [wsA1.id],
      }),
    }),
    env,
  );
  assert.equal(invViewer.status, 201);
  const invAtData = (await invViewer.json()) as any;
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
  assert.equal(inspectData.invite.role, 'viewer');

  // Accept invite creates team_only user and leva quem só acompanha direto ao Início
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
  assert.match(acceptAtData.redirect, new RegExp(`/${wsA1.slug}/inicio$`));
  const viewerCookie = acceptAt.headers.get('set-cookie')!.split(';')[0];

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
  const blocked = (await mainLoginBlocked.json()) as any;
  assert.equal(blocked.code, 'TEAM_ONLY_ACCOUNT');
  assert.ok(blocked.teams.some((team: any) => team.url === 'https://grupo-alpha.pazo.dev/login'));

  // Com a senha errada, nada revela que a conta é de equipe nem o endereço dela.
  const wrongPassword = await worker.fetch(
    new Request('https://pazo.dev/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'marina@equipe.com', password: 'senha-errada-1' }),
    }),
    env,
  );
  assert.equal(wrongPassword.status, 401);
  assert.doesNotMatch(await wrongPassword.text(), /grupo-alpha|TEAM_ONLY|equipe/i);

  // Viewer hitting /:userSlug/negocios on team portal is redirected straight to /inicio
  const dashRedirect = await worker.fetch(
    new Request(`https://grupo-alpha.pazo.dev/${marinaRow!.slug}/negocios`, {
      headers: { 'X-Requested-With': 'Pazo', cookie: viewerCookie },
    }),
    env,
  );
  assert.equal(dashRedirect.status, 302);
  assert.match(dashRedirect.headers.get('location') || '', new RegExp(`/${wsA1.slug}/inicio$`));

  // Viewer sees only wsA1, reads daily screens, blocked on overview/followup/rules/settings/team/billing
  const atWorkspaces = (await (
    await worker.fetch(
      new Request('https://grupo-alpha.pazo.dev/api/workspaces', {
        headers: { 'X-Requested-With': 'Pazo', cookie: viewerCookie },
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
            cookie: viewerCookie,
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
            cookie: viewerCookie,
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
            cookie: viewerCookie,
            'X-Workspace-Slug': wsA1.slug,
          },
        }),
        env,
      )
    ).status,
    200,
  );

  const memberOverview = await worker.fetch(
    new Request('https://grupo-alpha.pazo.dev/api/overview', {
      headers: { cookie: viewerCookie },
    }),
    env,
  );
  assert.equal(memberOverview.status, 200);
  const scoped = (await memberOverview.json()) as {
    workspaces: unknown[];
    pool: unknown;
    can_manage_billing: boolean;
  };
  assert.deepEqual(scoped.workspaces, []);
  assert.equal(scoped.pool, null);
  assert.equal(scoped.can_manage_billing, false);
  const quota = await worker.fetch(
    new Request('https://grupo-alpha.pazo.dev/api/overview/workspaces/' + wsA1.slug + '/quota', {
      method: 'PATCH',
      headers: { cookie: viewerCookie, 'X-Requested-With': 'Pazo' },
    }),
    env,
  );
  assert.equal(quota.status, 403);

  for (const blockedPath of [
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
          cookie: viewerCookie,
          'X-Workspace-Slug': wsA1.slug,
        },
      }),
      env,
    );
    assert.equal(res.status, 403, `Viewer must get 403 on ${blockedPath}`);
  }

  // Cookie from grupo-alpha is rejected on pazo.dev and on grupo-beta
  assert.equal(
    (
      await worker.fetch(
        new Request('https://pazo.dev/api/workspaces', {
          headers: { 'X-Requested-With': 'Pazo', cookie: viewerCookie },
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
          headers: { 'X-Requested-With': 'Pazo', cookie: viewerCookie },
        }),
        env,
      )
    ).status,
    401,
  );

  // 2. Invite SAME email (marina@equipe.com) to Team B as admin (all_workspaces = true)
  const invManagerB = await worker.fetch(
    new Request('https://pazo.dev/api/team/invites', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ownerB.cookie,
      },
      body: JSON.stringify({
        name: 'Marina',
        email: 'marina@equipe.com',
        role: 'admin',
        all_workspaces: true,
        workspace_ids: [],
      }),
    }),
    env,
  );
  assert.equal(invManagerB.status, 201);
  const tokenB = String(((await invManagerB.json()) as any).inviteUrl).split('/convite/')[1];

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
  assert.match(acceptBData.redirect, /\/negocios$/);
  const managerBCookie = acceptB.headers.get('set-cookie')!.split(';')[0];

  // Multi-team isolation: on grupo-beta she sees ONLY wsB1; on grupo-alpha she still sees ONLY wsA1
  const betaWs = (await (
    await worker.fetch(
      new Request('https://grupo-beta.pazo.dev/api/workspaces', {
        headers: { 'X-Requested-With': 'Pazo', cookie: managerBCookie },
      }),
      env,
    )
  ).json()) as any;
  assert.deepEqual(
    betaWs.workspaces.map((w: any) => w.id),
    [wsB1.id],
  );

  // Admin accesses Overview filtered to wsB1, rules, catalog, settings
  const betaOverview = await worker.fetch(
    new Request('https://grupo-beta.pazo.dev/api/overview', {
      headers: { 'X-Requested-With': 'Pazo', cookie: managerBCookie },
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
            cookie: managerBCookie,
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
      headers: {
        'X-Requested-With': 'Pazo',
        cookie: managerBCookie,
        'X-Workspace-Slug': wsB1.slug,
      },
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
        cookie: managerBCookie,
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
      headers: {
        'X-Requested-With': 'Pazo',
        cookie: managerBCookie,
        'X-Workspace-Slug': wsB1.slug,
      },
    }),
    env,
  );
  assert.equal(igStatus.status, 200);
  assert.equal(((await igStatus.json()) as any).canConnectOAuth, false);

  const igConnectBlocked = await worker.fetch(
    new Request('https://grupo-beta.pazo.dev/api/channels/instagram/connect/start', {
      headers: {
        'X-Requested-With': 'Pazo',
        cookie: managerBCookie,
        'X-Workspace-Slug': wsB1.slug,
      },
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
        headers: { 'X-Requested-With': 'Pazo', cookie: viewerCookie },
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
          headers: { 'X-Requested-With': 'Pazo', cookie: viewerCookie },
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
          headers: { 'X-Requested-With': 'Pazo', cookie: managerBCookie },
        }),
        env,
      )
    ).status,
    200,
  );

  // 5. Verify legacy tables were dropped by migration 0005 and /api/workspaces exposes team_structure
  const legacyTables = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('workspace_members','workspace_invites')",
    )
    .all();
  assert.equal(legacyTables.results.length, 0);

  // Owner A revoked their only member: o negócio dele volta a ser de uma pessoa só.
  const ownerAWsBefore = (await (
    await worker.fetch(
      new Request('https://pazo.dev/api/workspaces', {
        headers: { 'X-Requested-With': 'Pazo', cookie: ownerA.cookie },
      }),
      env,
    )
  ).json()) as any;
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
});

test('O primeiro convite cria a equipe e desvia de endereço ocupado, vazio ou reservado', async (t) => {
  const db = testDb(t);
  const env = teamEnv(db);
  const invite = async (
    email: string,
    business: string,
    scope: object = { all_workspaces: true },
  ) => {
    const owner = await registerOwner(env, email);
    await createWorkspace(env, owner.cookie, business);
    const send = (guest: string) =>
      worker.fetch(
        new Request('https://pazo.dev/api/team/invites', {
          method: 'POST',
          headers: {
            'X-Requested-With': 'Pazo',
            'content-type': 'application/json',
            cookie: owner.cookie,
          },
          body: JSON.stringify({ name: 'Rafa', email: guest, role: 'viewer', ...scope }),
        }),
        env,
      );
    return { send };
  };
  const host = async (response: Response) => {
    assert.equal(response.status, 201);
    return new URL(((await response.json()) as { inviteUrl: string }).inviteUrl).hostname;
  };
  const teams = () => db.sqlite.prepare('SELECT count(*) AS n FROM account_teams').get()?.n;

  const refused = await invite('sem-escopo@pazo.dev', 'Ateliê Sol', { all_workspaces: false });
  assert.equal((await refused.send('a@pazo.dev')).status, 400);
  assert.equal(teams(), 0, 'convite recusado não cria equipe');

  const first = await invite('um@pazo.dev', 'Studio Bela');
  const [a, b] = await Promise.all([first.send('b@pazo.dev'), first.send('c@pazo.dev')]);
  assert.equal(await host(a), 'studio-bela.pazo.dev');
  assert.equal(await host(b), 'studio-bela.pazo.dev', 'dois convites juntos usam a mesma equipe');
  assert.equal(teams(), 1);

  const second = await invite('dois@pazo.dev', 'Studio Bela');
  assert.equal(await host(await second.send('b@pazo.dev')), 'studio-bela-equipe.pazo.dev');
  const reserved = await invite('tres@pazo.dev', 'Suporte');
  assert.equal(await host(await reserved.send('b@pazo.dev')), 'suporte-equipe.pazo.dev');
  const symbols = await invite('quatro@pazo.dev', '★★★');
  assert.match(await host(await symbols.send('b@pazo.dev')), /^equipe-[0-9a-f]{8}\.pazo\.dev$/);
});
