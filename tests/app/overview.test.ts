import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../../src/index';
import {
  listOwnedWorkspaceRows,
  listTeamMemberWorkspaceRows,
} from '../../src/account/workspaces-repo';
import { createSessionToken } from '../../src/account/auth';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { finishPlanUsage, reservePlanUsage } from '../../src/billing/plans';
import { periodRange } from '../../src/app/workspace/overview';
import { aggregateMetrics } from '../../src/app/workspace/overview-repo';
import { disconnectWhatsApp } from '../../src/channels';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import {
  flushOperationalAlerts,
  observeWhatsAppSend,
  recordWhatsAppHealth,
} from '../../src/channels';
import { sendText } from '../../src/channels';
import type { Env } from '../../src/shared/types';
import { testDb } from '../helpers/fixtures';

function setup() {
  const db = testDb();
  const env: Env = {
    DB: db,
    INBOX: {} as Queue,
    AUTH_SECRET: 'overview-test-secret',
    GRAPH_VERSION: 'v26.0',
    META_APP_SECRETS: 'secret',
    WA_VERIFY_TOKEN: 'token',
    ANTHROPIC_API_KEY: 'test',
    CLAUDE_MODEL: 'test',
    CLAUDE_EFFORT: 'low',
  } as Env;
  const addUser = (id: number) =>
    db.sqlite
      .prepare('INSERT INTO users(id,tenant_id,email,password_hash,name,slug) VALUES(?,?,?,?,?,?)')
      .run(id, '', `user${id}@example.test`, 'hash', 'Conta ' + id, 'u_account' + id);
  const addWorkspace = (id: string, userId: number) =>
    db.sqlite
      .prepare('INSERT INTO tenants(id,slug,name,owner_user_id) VALUES(?,?,?,?)')
      .run(id, id, 'Negócio ' + id, userId);
  addUser(1);
  addUser(2);
  addUser(3);
  addWorkspace('clienta', 1);
  addWorkspace('clientb', 1);
  addWorkspace('other', 3);
  db.sqlite.exec(`
    INSERT INTO account_teams(id,owner_user_id,name,slug) VALUES('team-1',1,'Equipe 1','equipe-1');
    INSERT INTO team_members(id,team_id,user_id,role,all_workspaces) VALUES('tm-2','team-1',2,'admin',0);
    INSERT INTO team_member_workspaces(team_member_id,workspace_id) VALUES('tm-2','clienta');
  `);
  return { db, env, addWorkspace };
}

async function cookie(env: Env, userId: number, teamId?: string) {
  return (
    'auth_session=' +
    (await createSessionToken(
      {
        userId,
        tenantId: '',
        ...(teamId ? { teamId } : {}),
        name: 'Conta',
        email: `user${userId}@example.test`,
        role: 'user',
      },
      env.AUTH_SECRET,
    ))
  );
}

async function api(
  env: Env,
  path: string,
  headers?: HeadersInit,
  method = 'GET',
  body?: BodyInit,
  origin = 'https://pazo.test',
) {
  const normalizedHeaders = new Headers(headers);
  if (method !== 'GET' && method !== 'HEAD' && !normalizedHeaders.has('X-Requested-With')) {
    normalizedHeaders.set('X-Requested-With', 'Pazo');
  }
  return worker.fetch(
    new Request(origin + path, { headers: normalizedHeaders, method, body }),
    env,
  );
}
const json = (body: unknown) => JSON.stringify(body);
const quotaUrl = (workspace: string) => '/api/overview/workspaces/' + workspace + '/quota';

test('quota guards reserve atomically with scoped limits, releases, and account precedence', async () => {
  const { db, env } = setup();
  const a = (await getTenantById(env.DB, 'clienta'))!;
  const b = (await getTenantById(env.DB, 'clientb'))!;
  db.sqlite.exec("UPDATE tenants SET monthly_responses_limit=1 WHERE id='clienta'");
  const burst = await Promise.all(
    Array.from({ length: 8 }, (_, index) => reservePlanUsage(env, a, 'responses', 'r' + index)),
  );
  assert.equal(burst.filter((value) => value === 'reserved').length, 1);
  assert.equal(burst.filter((value) => value === 'workspace_limit').length, 7);
  await finishPlanUsage(env, a.id, 'responses', 'r' + burst.indexOf('reserved'), true);
  assert.equal(await reservePlanUsage(env, a, 'responses', 'capacity'), 'reserved');
  assert.equal(await reservePlanUsage(env, b, 'responses', 'bulk', 49), 'reserved');
  assert.equal(await reservePlanUsage(env, a, 'responses', 'account-full'), 'limit');
  db.sqlite.exec("UPDATE tenants SET monthly_responses_limit=0 WHERE id='other'");
  const other = (await getTenantById(env.DB, 'other'))!;
  assert.equal(await reservePlanUsage(env, other, 'responses', 'zero'), 'workspace_limit');
  assert.equal(await reservePlanUsage(env, other, 'transcription', 'voice-input'), 'reserved');
  db.sqlite.exec("UPDATE plan_usage SET month='2000-01', reserved_at='2000-01-01T03:00:00.000Z'");
  assert.equal(await reservePlanUsage(env, a, 'responses', 'next-window'), 'reserved');
});

test('overview is account-scoped, uses a constant number of queries, and separates invited admins', async () => {
  const { db, env, addWorkspace } = setup();
  const owner = { cookie: await cookie(env, 1) };
  const admin = { cookie: await cookie(env, 2, 'team-1'), 'X-Workspace-Slug': 'clienta' };
  const teamOrigin = 'https://equipe-1.pazo.dev';
  const response = await api(
    env,
    quotaUrl('clienta'),
    owner,
    'PATCH',
    json({ monthly_responses_limit: 2 }),
  );
  assert.equal(response.status, 200);
  const tenant = (await getTenantById(env.DB, 'clienta'))!;
  assert.equal(await reservePlanUsage(env, tenant, 'responses', 'dashboard', 2), 'reserved');
  const denied = await api(
    env,
    quotaUrl('clienta'),
    admin,
    'PATCH',
    json({ monthly_responses_limit: 0 }),
    teamOrigin,
  );
  assert.equal(denied.status, 403);
  const guest = (await (
    await api(env, '/api/overview', admin, 'GET', undefined, teamOrigin)
  ).json()) as any;
  assert.deepEqual(
    guest.workspaces.map((row: any) => row.slug),
    ['clienta'],
  );
  assert.equal(guest.pool, null);
  assert.equal(guest.workspaces[0].quota.state, 'exhausted');
  const original = db.prepare.bind(db);
  let queries = 0;
  db.prepare = (sql: string) => {
    queries++;
    return original(sql);
  };
  for (const size of [5, 25, 52]) {
    const current = db.sqlite
      .prepare('SELECT count(*) AS total FROM tenants WHERE owner_user_id=1')
      .get()?.total as number;
    for (let i = current; i < size; i++) addWorkspace('extra' + i, 1);
    queries = 0;
    const payload = (await (await api(env, '/api/overview', owner)).json()) as any;
    assert.equal(queries, 7);
    assert.equal(payload.workspaces.length, size);
    assert.equal(payload.pool.allocated, 2);
    assert.equal(payload.pool.used, 2);
  }
  assert.equal(
    (await api(env, '/api/agency/overview', admin, 'GET', undefined, teamOrigin)).status,
    404,
  );
});

test('overview says whether the AI is answering; the path until there lives in the Início', async () => {
  const { db, env } = setup();
  const owner = { Cookie: await cookie(env, 1) };
  const row = async () =>
    ((await (await api(env, '/api/overview', owner)).json()) as any).workspaces.find(
      (item: any) => item.slug === 'clienta',
    );
  const before = await row();
  assert.equal(before.ai_active, false);
  assert.equal(before.setup, undefined);
  assert.equal(before.can_rebuild, undefined);
  connectWhatsAppFixture(db.sqlite, 'clienta', { phone: '12345', aiEnabled: true });
  assert.equal((await row()).ai_active, true);
});

test('overview aggregates leads and sales in the selected São Paulo period', async () => {
  const { db, env } = setup();
  db.sqlite.exec(`INSERT INTO channel_accounts(tenant_id,channel,external_account_id) VALUES('clienta','whatsapp','account');
    INSERT INTO contacts(id,tenant_id,name,phone) VALUES('private-contact','clienta','Nome Confidencial','5511999998888');
    INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,contact_id,crm_entered_at,lost_reason)
    SELECT 'private-conversation','clienta','whatsapp',id,'5511999998888','private-contact','2026-03-01T03:00:00.000Z','Texto privado'
    FROM channel_accounts WHERE tenant_id='clienta';
    INSERT INTO conversation_attributions(id,tenant_id,conversation_id,source_type,source_message_id,ad_source_id,ctwa_clid,occurred_at)
    VALUES('private-attribution','clienta','private-conversation','meta_ctwa','private-message','private-campaign','private-click','2026-03-01T03:00:00.000Z');
    INSERT INTO conversation_conversions(id,tenant_id,conversation_id,actor_name,value_cents,notes,created_at)
    VALUES('private-sale','clienta','private-conversation','Nome Confidencial',12345,'Observação confidencial','2026-03-05 10:00:00'),
      ('private-sale-2','clienta','private-conversation','Nome Confidencial',500,'Observação confidencial','2026-03-05 10:10:00');
    UPDATE conversations SET crm_stage_id=(SELECT id FROM crm_stages WHERE tenant_id='clienta' AND kind='lost')
      WHERE id='private-conversation';
    INSERT INTO business_people(tenant_id,name) VALUES('clienta','Equipe');
    INSERT INTO agenda_schedules(person_id,tenant_id) SELECT id,'clienta' FROM business_people WHERE tenant_id='clienta';
    INSERT INTO appointments(tenant_id,contact_phone,contact_name,status,scheduled_at,created_at,confirmed_at,professional_id)
    SELECT 'clienta','5511999998888','Nome Confidencial','canceled','2026-03-09 18:00:00','2026-03-02 11:00:00','2026-03-03 12:00:00',id
    FROM business_people WHERE tenant_id='clienta';`);
  const range = periodRange('today', Date.parse('2026-03-02T02:00:00Z'))!;
  assert.deepEqual(range, { start: '2026-03-01T03:00:00.000Z', end: '2026-03-02T03:00:00.000Z' });
  const metrics = (await aggregateMetrics(env.DB, 1, range)).get('clienta');
  assert.equal(metrics?.leads, 1);
  assert.equal(metrics?.sales, 0);
  const month = periodRange('this_month', Date.parse('2026-03-10T03:00:00Z'))!;
  const monthly = (await aggregateMetrics(env.DB, 1, month)).get('clienta');
  assert.equal(monthly?.appointments, 1);
  assert.equal(monthly?.confirmed, 1);
  assert.equal(monthly?.sales, 2);
  assert.equal(monthly?.revenue_cents, 12845);
});

test('WhatsApp health handles credential revocation, retries email once per incident and rejects stale connection results', async (t) => {
  const { db, env } = setup();
  env.RESEND_API_KEY = 'resend-test';
  connectWhatsAppFixture(db.sqlite, 'clienta', { phone: '12345', token: 'a', health: 'connected' });
  const health = async () => (await getTenantById(env.DB, 'clienta'))?.whatsapp?.health_status;
  const metaCalls: string[] = [];
  const emailKeys: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    if (String(input).includes('resend.com')) {
      emailKeys.push(new Headers(init.headers).get('idempotency-key')!);
      return emailKeys.length === 1
        ? new Response('temporarily unavailable', { status: 503 })
        : Response.json({ id: 'accepted' });
    }
    metaCalls.push(input);
    return Response.json({ error: { code: 190 } }, { status: 401 });
  });
  const connection = (await getTenantById(env.DB, 'clienta'))!.whatsapp!;
  const attempt = () =>
    observeWhatsAppSend(env, connection, () => sendText(env, '12345', 'a', '100000', 'teste'));
  await Promise.all([assert.rejects(attempt()), assert.rejects(attempt())]);
  assert.equal(metaCalls.length, 2);
  assert.equal(emailKeys.length, 1);
  assert.equal(await health(), 'disconnected');
  await recordWhatsAppHealth(env, connection, 'inbound');
  assert.equal(await health(), 'disconnected');
  db.sqlite.exec('UPDATE operational_alerts SET next_attempt_at=0');
  await Promise.all([flushOperationalAlerts(env), flushOperationalAlerts(env)]);
  assert.equal(emailKeys.length, 2);
  assert.equal(emailKeys[0], emailKeys[1]);
  await observeWhatsAppSend(env, connection, async () => 'accepted-message');
  assert.equal(await health(), 'connected');
  db.sqlite.exec("UPDATE channel_accounts SET access_token_enc='b' WHERE tenant_id='clienta'");
  await assert.rejects(attempt());
  assert.equal(await health(), 'connected');
  await disconnectWhatsApp(env.DB, 'clienta');
  await flushOperationalAlerts(env);
  assert.equal(emailKeys.length, 2, 'Desconexão manual não gera alerta');
  assert.equal((await getTenantById(env.DB, 'clienta'))?.whatsapp, null);
  const owner = { cookie: await cookie(env, 1), 'X-Workspace-Slug': 'clienta' };
  const overview = (await (await api(env, '/api/overview?period=30d', owner)).json()) as any;
  assert.equal(
    overview.workspaces.find((row: any) => row.slug === 'clienta').whatsapp,
    'disconnected',
  );
});

test('overview aggregates workspace metrics and channel health independently of the session workspace', async () => {
  const { db, env } = setup();
  db.sqlite.exec(`INSERT INTO channel_accounts(tenant_id,channel,external_account_id,status,updated_at)
    VALUES ('clienta','instagram','ig-one','error',datetime('now')),('clientb','instagram','ig-two','connected',datetime('now'));
    INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,crm_entered_at)
    SELECT 'conversation-'||tenant_id,tenant_id,channel,id,'contact',datetime('now') FROM channel_accounts WHERE channel='instagram';
    UPDATE tenants SET monthly_responses_limit=7 WHERE id='clienta';`);
  const owner = { cookie: await cookie(env, 1), 'X-Workspace-Slug': 'clientb' };
  const admin = { cookie: await cookie(env, 2, 'team-1'), 'X-Workspace-Slug': 'clientb' };
  const teamOrigin = 'https://equipe-1.pazo.dev';
  const overviewPath = '/api/overview';
  const global = (await (await api(env, overviewPath + '?period=30d', owner)).json()) as any;
  assert.equal(
    global.workspaces.reduce((sum: number, row: any) => sum + row.metrics.leads, 0),
    2,
  );
  assert.deepEqual(
    global.workspaces.map((row: any) => row.slug),
    ['clienta', 'clientb'],
  );
  assert.deepEqual(
    global.workspaces.map((row: any) => row.instagram),
    ['error', 'connected'],
  );

  const guest = await api(env, overviewPath + '?period=30d', admin, 'GET', undefined, teamOrigin);
  assert.equal(guest.status, 200);
  const overview = (await guest.json()) as any;
  assert.equal(overview.workspaces[0].metrics.leads, 1);
  assert.equal(overview.pool, null);
  assert.deepEqual(
    overview.workspaces.map((row: any) => row.slug),
    ['clienta'],
  );
  assert.equal(overview.workspaces[0].quota.limit, 7);
  assert.equal(overview.workspaces[0].instagram, 'error');
  assert.equal(overview.workspaces[0].whatsapp, 'unconfigured');
  assert.equal(global.workspaces.find((row: any) => row.slug === 'clientb').instagram, 'connected');
  for (const slug of ['clienta', 'clientb', 'other', 'missing']) {
    assert.equal(
      (await api(env, '/api/overview/workspaces/' + slug + '/overview', owner)).status,
      404,
    );
    assert.equal(
      (
        await api(
          env,
          '/api/overview/workspaces/' + slug + '/overview',
          admin,
          'GET',
          undefined,
          teamOrigin,
        )
      ).status,
      404,
    );
  }
  assert.equal((await api(env, overviewPath + '?period=bad', owner)).status, 400);
});

test('overview is served at the account home and clears the session workspace', async () => {
  const { env } = setup();
  const session = await createSessionToken(
    {
      userId: 1,
      tenantId: 'clientb',
      activeWorkspaceSlug: 'clientb',
      name: 'Conta',
      email: 'user1@example.test',
      role: 'user',
    },
    env.AUTH_SECRET,
  );
  const headers = { cookie: 'auth_session=' + session };
  const path = '/u_account1/negocios';
  const old = await api(env, '/u_account1/dashboard?origem=atalho', headers);
  assert.equal(old.status, 302);
  assert.equal(old.headers.get('location'), `https://pazo.test${path}?origem=atalho`);
  const page = await api(env, path, headers);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  const accountCookie = page.headers.get('set-cookie');
  assert.ok(accountCookie);
  const html = await page.text();
  assert.match(html, /"workspaceSlug":""/);
  assert.match(html, /<title>Meus negócios \| Pazo<\/title>/);
  assert.match(html, /<div id="dashboardRoot"[^>]*><\/div>/);
  const account = (await (await api(env, '/api/auth/me', { cookie: accountCookie })).json()) as any;
  assert.equal(account.user.tenantId, '');
  assert.equal(account.user.canManageBilling, false);
  assert.equal(account.access, null);
  assert.equal(
    ((await (await api(env, '/api/auth/me', headers)).json()) as any).user.tenantId,
    'clientb',
  );
  const wrongUser = await api(env, '/u_account2/negocios', headers);
  assert.equal(wrongUser.status, 302);
  assert.equal(wrongUser.headers.get('location'), 'https://pazo.test' + path);
  assert.equal((await api(env, '/u_account1/home', headers)).status, 404);
  assert.equal((await api(env, '/u_account1/home/torre-de-controle', headers)).status, 404);
  assert.equal((await api(env, path + '/inbox', headers)).status, 404);
});

test('Teto mensal confere o formato do corpo e mantém a regra de número inteiro', async () => {
  const { db, env } = setup();
  const owner = { cookie: await cookie(env, 1), 'Content-Type': 'application/json' };
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  const before = changes.get()?.total;
  const patch = (body: string) => api(env, quotaUrl('clienta'), owner, 'PATCH', body);

  for (const [body, status, expected] of [
    [
      json({ monthly_responses_limit: '10' }),
      400,
      { error: 'Confira o campo “monthly_responses_limit”.', code: 'INVALID_BODY' },
    ],
    [json({}), 400, { error: 'Confira o campo “monthly_responses_limit”.', code: 'INVALID_BODY' }],
    [
      '{"monthly_responses_limit":',
      400,
      { error: 'Envie um corpo com JSON válido.', code: 'INVALID_JSON' },
    ],
    ['[]', 400, { error: 'O corpo da requisição tem formato inválido.', code: 'INVALID_BODY' }],
    [
      json({ monthly_responses_limit: 1, extra: 'é'.repeat(16_384) }),
      413,
      { error: 'Conteúdo maior que o limite permitido.', code: 'BODY_TOO_LARGE' },
    ],
    [
      json({ monthly_responses_limit: 1.5 }),
      400,
      { error: 'Use um número inteiro, de zero para cima, ou deixe em branco.' },
    ],
    [
      json({ monthly_responses_limit: -1 }),
      400,
      { error: 'Use um número inteiro, de zero para cima, ou deixe em branco.' },
    ],
  ] as const) {
    const response = await patch(body);
    assert.equal(response.status, status, body.slice(0, 40));
    assert.deepEqual(await response.json(), expected);
    assert.equal(changes.get()?.total, before);
  }

  const saved = await patch(json({ monthly_responses_limit: 5, extra: true }));
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { monthly_responses_limit: 5 });
  const removed = await patch(json({ monthly_responses_limit: null }));
  assert.equal(removed.status, 200);
  assert.equal((await getTenantById(env.DB, 'clienta'))!.monthly_responses_limit, null);
});

test('Carteira ordena por urgência/falha, busca sem acento, filtra, pagina no servidor e oculta cobrança para equipe', async () => {
  const { db, env } = setup();
  const addCustom = (id: string, name: string, publicName: string) =>
    db.sqlite
      .prepare(`INSERT INTO tenants(id,slug,name,owner_user_id,business_profile) VALUES(?,?,?,?,?)`)
      .run(id, id, name, 1, JSON.stringify({ business_name: publicName }));

  // Total de 10 negócios para o titular 1 (clienta, clientb + 8)
  addCustom('ws-acai', 'Açaí da Praça', 'Açaí Artesanal');
  addCustom('ws-erro', 'Zebra Falha', 'Zebra Oficial');
  addCustom('ws-live', 'Alfa Atendendo', 'Alfa Oficial');
  addCustom('ws-pausa', 'Beta Pausada', 'Beta Oficial');
  addCustom('ws-hom1', 'Studio Beleza Unidade', 'Unidade Norte');
  addCustom('ws-hom2', 'Studio Beleza Unidade', 'Unidade Sul');
  addCustom('ws-extra1', 'Clinica Extra 1', 'Clinica Extra 1');
  addCustom('ws-extra2', 'Clinica Extra 2', 'Clinica Extra 2');

  // Conecta canais: ws-erro com falha, ws-live atendendo, ws-pausa pausada
  connectWhatsAppFixture(db.sqlite, 'ws-erro', {
    phone: 'pn-erro',
    health: 'error',
    aiEnabled: false,
  });
  connectWhatsAppFixture(db.sqlite, 'ws-live', {
    phone: 'pn-live',
    health: 'connected',
    aiEnabled: true,
  });
  connectWhatsAppFixture(db.sqlite, 'ws-pausa', {
    phone: 'pn-pausa',
    health: 'connected',
    aiEnabled: false,
  });

  const owner = { cookie: await cookie(env, 1) };
  // 1) Ordenação prioritária + paginação no servidor
  const page1 = await api(env, '/api/overview?period=today&page=1&page_size=4', owner);
  assert.equal(page1.status, 200);
  const body1 = (await page1.json()) as {
    total: number;
    filtered_total: number;
    page: number;
    page_size: number;
    workspaces: Array<{ slug: string }>;
    workspace_limit?: number | null;
  };
  assert.equal(body1.total, 10);
  assert.equal(body1.filtered_total, 10);
  assert.equal(body1.workspaces.length, 4);
  // Falha de conexão tem prioridade máxima mesmo começando com 'Z'
  assert.equal(body1.workspaces[0]!.slug, 'ws-erro');

  // 2) Busca sem acento encontra Açaí
  const search = await api(env, '/api/overview?period=today&q=acai', owner);
  const searchBody = (await search.json()) as { workspaces: Array<{ slug: string }> };
  assert.deepEqual(
    searchBody.workspaces.map((w) => w.slug),
    ['ws-acai'],
  );

  // 3) Busca pelo endereço diferencia homônimos
  const homSearch = await api(env, '/api/overview?period=today&q=ws-hom2', owner);
  const homBody = (await homSearch.json()) as { workspaces: Array<{ slug: string }> };
  assert.deepEqual(
    homBody.workspaces.map((w) => w.slug),
    ['ws-hom2'],
  );

  // 4) Depois de quem precisa de atenção, a ordem é só o nome, qualquer que seja o estado.
  const all = await api(env, '/api/overview?period=today', owner);
  const names = ((await all.json()) as { workspaces: Array<{ name: string }> }).workspaces.map(
    (w) => w.name,
  );
  assert.deepEqual(
    names.slice(1),
    names.slice(1).sort((a, b) => a.localeCompare(b, 'pt-BR')),
  );

  // 5) Admin delegado não recebe dados reservados de cobrança
  const admin = { cookie: await cookie(env, 2, 'team-1') };
  const teamOverview = await api(
    env,
    '/api/overview?period=today',
    admin,
    'GET',
    undefined,
    'https://equipe-1.pazo.dev',
  );
  assert.equal(teamOverview.status, 200);
  const teamBody = (await teamOverview.json()) as {
    pool: unknown;
    workspace_limit?: unknown;
    can_manage_billing?: boolean;
  };
  assert.equal(teamBody.pool, null);
  assert.equal(teamBody.workspace_limit, undefined);
  assert.equal(teamBody.can_manage_billing, false);
});

test('Duas conexões preservam cartões, cota, escopo da equipe e IA do primeiro número', async (t) => {
  const { db, env } = setup();
  t.after(() => db.sqlite.close());
  const tenant = (await getTenantById(env.DB, 'clienta'))!;
  await reservePlanUsage(env, tenant, 'responses', 't27');
  const owner = { Cookie: await cookie(env, 1) };
  const overview = async () =>
    (
      (await (await api(env, '/api/overview', owner)).json()) as {
        workspaces: { slug: string; quota: { used: number }; ai_active: boolean }[];
      }
    ).workspaces;
  const before = (await overview()).find((row) => row.slug === 'clienta')!;
  assert.equal(before.quota.used, 1);
  connectWhatsAppFixture(db.sqlite, 'clienta', { phone: '10101', aiEnabled: true });
  connectWhatsAppFixture(db.sqlite, 'clienta', { phone: '20202', aiEnabled: false });
  const owned = await listOwnedWorkspaceRows(env.DB, 1);
  assert.equal(owned.length, 2);
  assert.equal(owned.find((row) => row.id === 'clienta')?.phone_number_id, null);
  const team = await listTeamMemberWorkspaceRows(env.DB, 2, 'team-1', 1);
  assert.deepEqual(
    team.map((row) => row.id),
    ['clienta'],
  );
  const after = (await overview()).filter((row) => row.slug === 'clienta');
  assert.equal(after.length, 1);
  assert.deepEqual(after[0].quota, before.quota);
  assert.equal(after[0].ai_active, true);
});

test('Arquivar guarda o negócio, exige canais desligados e é só de quem é dono', async () => {
  const { db, env } = setup();
  const owner = { cookie: await cookie(env, 1) };
  const act = (slug: string, action: string, headers: HeadersInit = owner, origin?: string) =>
    api(env, `/api/overview/workspaces/${slug}/${action}`, headers, 'POST', undefined, origin);
  const list = async () =>
    (await (await api(env, '/api/overview', owner)).json()) as {
      workspaces: { slug: string }[];
      archived: { slug: string; name: string }[];
    };
  const active = (id: string) =>
    db.sqlite.prepare('SELECT active FROM tenants WHERE id=?').get(id)?.active;

  db.sqlite.exec(`INSERT INTO channel_accounts(tenant_id,channel,external_account_id,status)
    VALUES('clienta','instagram','ig-1','connected')`);
  const connected = await act('clienta', 'archive');
  assert.equal(connected.status, 409);
  assert.match(((await connected.json()) as { error: string }).error, /Desconecte o WhatsApp/);
  assert.equal(active('clienta'), 1);

  db.sqlite.exec("UPDATE channel_accounts SET status='disconnected' WHERE tenant_id='clienta'");
  assert.equal((await act('clienta', 'archive', { cookie: await cookie(env, 3) })).status, 403);
  const teamAdmin = { cookie: await cookie(env, 2, 'team-1') };
  assert.equal(
    (await act('clienta', 'archive', teamAdmin, 'https://equipe-1.pazo.dev')).status,
    403,
  );
  assert.equal(active('clienta'), 1);

  assert.equal((await act('clienta', 'archive')).status, 200);
  const after = await list();
  assert.deepEqual(
    after.workspaces.map((row) => row.slug),
    ['clientb'],
  );
  assert.deepEqual(after.archived, [{ slug: 'clienta', name: 'Negócio clienta' }]);
  assert.equal((await act('clienta', 'archive')).status, 404, 'já arquivado');
  assert.equal((await act('clienta', 'restore', { cookie: await cookie(env, 3) })).status, 404);
});

test('O único negócio de um plano que ainda renova não é arquivado', async () => {
  const { db, env } = setup();
  const headers = { cookie: await cookie(env, 3) };
  const archive = () => api(env, '/api/overview/workspaces/other/archive', headers, 'POST');
  db.sqlite.exec(`UPDATE users SET stripe_subscription_id='sub_1',billing_status='active',
    auto_renew=1,renewal_canceled_at=NULL WHERE id=3`);
  const refused = await archive();
  assert.equal(refused.status, 409);
  assert.match(((await refused.json()) as { error: string }).error, /Plano e cobrança/);
  db.sqlite.exec("UPDATE users SET renewal_canceled_at=datetime('now') WHERE id=3");
  assert.equal((await archive()).status, 200);
});

test('Trazer de volta respeita o limite do plano, mesmo com dois pedidos juntos', async () => {
  const { db, env } = setup();
  const headers = { cookie: await cookie(env, 1) };
  const restore = (slug: string) =>
    api(env, `/api/overview/workspaces/${slug}/restore`, headers, 'POST');
  db.sqlite.exec("UPDATE tenants SET active=0 WHERE id IN ('clienta','clientb')");
  db.sqlite.exec("UPDATE plan_offers SET workspaces=1 WHERE id='free-v1'");
  const answers = await Promise.all([restore('clienta'), restore('clientb')]);
  assert.deepEqual(answers.map((response) => response.status).sort(), [200, 403]);
  const refused = answers.find((response) => response.status === 403)!;
  assert.equal(((await refused.json()) as { code: string }).code, 'WORKSPACE_LIMIT_REACHED');
  assert.equal(
    db.sqlite.prepare('SELECT count(*) AS n FROM tenants WHERE owner_user_id=1 AND active=1').get()
      ?.n,
    1,
  );
});

test('Meus negócios mostra as equipes de outras contas, com os negócios liberados', async () => {
  const { env } = setup();
  const overview = async (userId: number, teamId?: string, origin = 'https://pazo.test') =>
    (await (
      await api(
        env,
        '/api/overview',
        { cookie: await cookie(env, userId, teamId) },
        'GET',
        undefined,
        origin,
      )
    ).json()) as { other_accounts?: unknown; archived?: unknown };
  assert.deepEqual((await overview(2)).other_accounts, [
    { name: 'Equipe 1', url: 'https://equipe-1.pazo.dev', workspaces: ['Negócio clienta'] },
  ]);
  assert.deepEqual((await overview(1)).other_accounts, [], 'a própria equipe não é outra conta');
  const inTeam = await overview(2, 'team-1', 'https://equipe-1.pazo.dev');
  assert.equal(inTeam.other_accounts, undefined);
  assert.equal(inTeam.archived, undefined);
});
