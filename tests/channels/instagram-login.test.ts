import test from 'node:test';
import assert from 'node:assert/strict';
import {
  connectedInstagramByExternalId,
  invalidateInstagramCredential,
  flushOperationalAlerts,
  instagramLinkedPage,
} from '../../src/channels';
import worker from '../../src/index';
import { createSessionToken, decryptEncryptedTenantTokenForEnv } from '../../src/account/auth';
import type { Env } from '../../src/shared/types';
import { testDb } from '../helpers/fixtures';

function setup() {
  const db = testDb();
  return db;
}

test('Linked Page detection reads the Pages assigned to the Business Integration token', async () => {
  const original = globalThis.fetch;
  let scopes: string[] = [];
  let pages: { id: string }[] = [];
  globalThis.fetch = async (input) => {
    const target = new URL(String(input));
    if (target.pathname.endsWith('/debug_token'))
      return Response.json({
        data: { granular_scopes: scopes.map((scope) => ({ scope })) },
      });
    if (target.pathname.endsWith('/assigned_pages')) return Response.json({ data: pages });
    return new Response(null, { status: 500 });
  };
  try {
    scopes = ['instagram_basic', 'instagram_manage_messages'];
    assert.equal(await instagramLinkedPage('token', '100', 'secret'), 'not_requested');
    scopes.push('pages_show_list');
    assert.equal(await instagramLinkedPage('token', '100', 'secret'), 'not_shared');
    pages = [{ id: '2002' }];
    assert.equal(await instagramLinkedPage('token', '100', 'secret'), 'shared');
    scopes = [];
    assert.equal(await instagramLinkedPage('token', '100', 'secret'), 'unknown');
  } finally {
    globalThis.fetch = original;
  }
});

test('Unified Login protects state, binds the initiating workspace and stores only an encrypted token', async () => {
  const db = setup();
  db.sqlite.exec(`INSERT INTO tenants(id,name,slug) VALUES ('a','A','a'),('b','B','b');
    INSERT INTO users(id,tenant_id,email,password_hash,name,role,slug)
      VALUES (1,'a','owner@example.test','hash','Owner','user','account'),
        (2,'a','member@example.test','hash','Member','user','member');
    UPDATE tenants SET owner_user_id=1;
    INSERT INTO account_teams(id,owner_user_id,name,slug) VALUES ('team-a',1,'Equipe A','equipe-a');
    INSERT INTO team_members(id,team_id,user_id,role,all_workspaces) VALUES ('tm-a','team-a',2,'viewer',0);
    INSERT INTO team_member_workspaces(team_member_id,workspace_id) VALUES ('tm-a','a');`);
  const env = {
    DB: db,
    AUTH_SECRET: 'instagram-test-secret',
    TOKEN_ENCRYPTION_KEY: 'instagram-token-key-test',
    META_APP_ID: '100',
    META_IG_CONFIG_ID: '500',
    META_IG_PAGE_CONFIG_ID: '600',
    META_APP_SECRETS: 'meta-secret',
    IG_VERIFY_TOKEN: 'verify',
    META_IG_REDIRECT_URI: 'https://pazo.test/api/channels/instagram/callback',
  } as unknown as Env;
  const cookie = async (id: number, teamId?: string) =>
    'auth_session=' +
    (await createSessionToken(
      {
        userId: id,
        tenantId: 'b',
        ...(teamId ? { teamId } : {}),
        email: id === 1 ? 'owner@example.test' : 'member@example.test',
        name: 'Test',
        role: 'user',
      },
      env.AUTH_SECRET,
    ));
  const owner = await cookie(1),
    member = await cookie(2, 'team-a');
  const call = (
    part: string,
    session = owner,
    method = 'GET',
    workspace = 'a',
    origin = 'https://pazo.test',
  ) =>
    worker.fetch(
      new Request(origin + '/api/channels/instagram' + part, {
        method,
        headers: { 'X-Requested-With': 'Pazo', cookie: session, 'X-Workspace-Slug': workspace },
      }),
      env,
    );
  assert.equal(
    (await call('/connect/start', member, 'GET', 'a', 'https://equipe-a.pazo.dev')).status,
    403,
  );
  assert.equal(
    (await call('/disconnect', member, 'POST', 'a', 'https://equipe-a.pazo.dev')).status,
    403,
  );
  assert.equal((await call('/connect/start')).status, 400);
  assert.equal((await call('/connect/start?login=whatsapp')).status, 400);
  const statusBefore = (await (await call('/status')).json()) as {
    instagram: { logins: string[]; linked_page: string | null };
  };
  assert.deepEqual(statusBefore.instagram.logins, ['instagram', 'facebook']);
  assert.equal(statusBefore.instagram.linked_page, null);
  const viaFacebook = await call('/connect/start?login=facebook');
  assert.equal(
    new URL(((await viaFacebook.json()) as { url: string }).url).searchParams.get('config_id'),
    '600',
  );
  const start = await call('/connect/start?login=instagram');
  const { url } = (await start.json()) as { url: string };
  const loginUrl = new URL(url);
  assert.equal(loginUrl.searchParams.get('config_id'), '500');
  const state = loginUrl.searchParams.get('state')!;
  assert.ok(
    state && !db.sqlite.prepare('SELECT * FROM oauth_states WHERE state_hash=?').get(state),
  );
  const original = globalThis.fetch;
  const calls: string[] = [];
  let disconnectDuringSubscription = false;
  globalThis.fetch = async (input, init) => {
    const target = new URL(String(input));
    calls.push(target.pathname);
    if (target.pathname.endsWith('/oauth/access_token')) {
      assert.equal(target.searchParams.get('client_secret'), 'meta-secret');
      return Response.json({ access_token: 'portfolio-secret' });
    }
    if (target.pathname.endsWith('/debug_token')) {
      assert.equal(target.searchParams.get('input_token'), 'portfolio-secret');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer 100|meta-secret');
      return Response.json({
        data: {
          granular_scopes: [
            { scope: 'instagram_manage_messages', target_ids: ['1001'] },
            { scope: 'pages_show_list' },
          ],
        },
      });
    }
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer portfolio-secret');
    if (target.pathname.endsWith('/assigned_pages')) return Response.json({ data: [] });
    if (target.pathname.endsWith('/me')) return Response.json({ client_business_id: '77' });
    if (target.pathname.endsWith('/assigned_instagram_accounts'))
      return Response.json({ data: [{ id: '1001', username: 'pazo' }] });
    if (target.pathname.endsWith('/subscribed_apps')) {
      assert.equal(String(init?.body), 'subscribed_fields=messages');
      if (disconnectDuringSubscription) await call('/disconnect', owner, 'POST');
      return Response.json({ success: true });
    }
    assert.ok(target.pathname.endsWith('/1001'));
    return Response.json({ name: 'Pazo', username: 'pazo' });
  };
  try {
    assert.equal((await call('/callback?state=invalid&code=123')).status, 400);
    assert.equal((await call('/callback?state=' + state + '&code=123', member)).status, 401);
    assert.equal(calls.length, 0);
    const result = await call('/callback?state=' + state + '&code=123', owner, 'GET', 'b');
    assert.match(
      result.headers.get('location')!,
      /\/account\/a\/conexoes\?canal=instagram&instagram_connection=connected$/,
    );
    const account = db.sqlite
      .prepare("SELECT * FROM channel_accounts WHERE channel='instagram'")
      .get()!;
    assert.equal(account.tenant_id, 'a');
    assert.equal(account.business_portfolio_id, '77');
    assert.equal(JSON.parse(String(account.metadata_json)).linked_page, 'not_shared');
    const statusAfter = (await (await call('/status')).json()) as {
      instagram: { linked_page: string | null };
    };
    assert.equal(statusAfter.instagram.linked_page, 'not_shared');
    assert.notEqual(account.access_token_enc, 'portfolio-secret');
    assert.equal(
      await decryptEncryptedTenantTokenForEnv(String(account.access_token_enc), env),
      'portfolio-secret',
    );
    assert.equal((await call('/callback?state=' + state + '&code=123')).status, 400);
    assert.equal(calls.filter((path) => path.endsWith('/oauth/access_token')).length, 1);
    const other = await call('/connect/start?login=instagram', owner, 'GET', 'b');
    const otherState = new URL(((await other.json()) as { url: string }).url).searchParams.get(
      'state',
    );
    assert.match(
      (await call('/callback?state=' + otherState + '&code=other')).headers.get('location')!,
      /instagram_connection=conflict/,
    );
    // Quem conecta nos primeiros passos volta para o Início; outro destino não é aceito.
    const fromSetup = await call(
      '/connect/start?login=instagram&returnTo=inicio',
      owner,
      'GET',
      'b',
    );
    const setupState = new URL(((await fromSetup.json()) as { url: string }).url).searchParams.get(
      'state',
    );
    assert.match(
      (await call('/callback?state=' + setupState + '&error=denied')).headers.get('location')!,
      /\/b\/inicio\?instagram_connection=canceled$/,
    );
    assert.equal((await call('/connect/start?login=instagram&returnTo=//x.test')).status, 400);
    const stopped = await call('/disconnect', owner, 'POST');
    assert.equal(stopped.status, 200);
    assert.equal(
      db.sqlite.prepare('SELECT access_token_enc FROM channel_accounts WHERE id=?').get(account.id)
        ?.access_token_enc,
      null,
    );
    const reconnect = await call('/connect/start?login=instagram');
    const reconnectState = new URL(
      ((await reconnect.json()) as { url: string }).url,
    ).searchParams.get('state')!;
    disconnectDuringSubscription = true;
    const interrupted = await call('/callback?state=' + reconnectState + '&code=valid');
    assert.match(interrupted.headers.get('location')!, /instagram_connection=failed/);
    assert.equal(
      db.sqlite.prepare('SELECT status FROM channel_accounts WHERE id=?').get(account.id)?.status,
      'disconnected',
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('Alerta de queda identifica a conta e abre a aba correta de cada canal', async (t) => {
  const db = setup();
  const env = { DB: db, RESEND_API_KEY: 'local' } as unknown as Env;
  db.sqlite.exec(`
    INSERT INTO users(id,tenant_id,email,password_hash,name,slug) VALUES (1,'a','ana@example.test','hash','Ana','ana');
    INSERT INTO tenants(id,name,slug,owner_user_id) VALUES('a','Loja','loja',1),('b','Outro','outro',1);
    INSERT INTO channel_accounts(id,tenant_id,channel,external_account_id,username,status,access_token_enc)
    VALUES (1,'a','whatsapp','123','Wa <loja>','connected','a'),
      (2,'a','instagram','123','Ig <loja>','connected','b'),
      (3,'b','whatsapp','456','Outro','connected','c');
    UPDATE channel_accounts SET health_status='disconnected',health_updated_at=datetime('now') WHERE channel='whatsapp';
  `);
  const instagram = await connectedInstagramByExternalId(env.DB, '123');
  assert.ok(instagram);
  await invalidateInstagramCredential(env.DB, { ...instagram, connection_version: -1 });
  assert.equal(
    db.sqlite.prepare("SELECT id FROM operational_alerts WHERE channel='instagram'").get(),
    undefined,
  );
  await invalidateInstagramCredential(env.DB, instagram);
  const sent: Array<{ subject: string; html: string; to: string[]; key: string }> = [];
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    sent.push({
      ...JSON.parse(String(init.body)),
      key: new Headers(init.headers).get('idempotency-key'),
    });
    return Response.json({ id: 'accepted' });
  });
  await flushOperationalAlerts(env, 'a');
  await flushOperationalAlerts(env, 'a');
  await flushOperationalAlerts(env, 'a');
  assert.equal(sent.length, 2);
  for (const [channel, name, label] of [
    ['whatsapp', 'WhatsApp', 'Wa'],
    ['instagram', 'Instagram', 'Ig'],
  ] as const) {
    const mail = sent.find((item) => item.subject === name + ' desconectado no Pazo');
    assert.ok(mail);
    assert.deepEqual(mail.to, ['ana@example.test']);
    assert.ok(mail.key.startsWith(channel + '-health/'));
    assert.ok(mail.html.includes(name + ' ' + label + ' &lt;loja&gt;'));
    const link = 'https://pazo.dev/ana/loja/conexoes?canal=' + channel;
    assert.ok(mail.html.includes('href="' + link + '"'));
    const res = await worker.fetch(new Request(link), env);
    assert.equal(res.status, 302);
    // Sem sessão, a página pede o login em vez de responder 404.
    assert.equal(res.headers.get('location'), 'https://pazo.dev/login');
  }
  assert.deepEqual(
    db.sqlite
      .prepare('SELECT id FROM channel_accounts WHERE alert_sent_at IS NOT NULL ORDER BY id')
      .all()
      .map((row) => row.id),
    [1, 2],
  );
});
