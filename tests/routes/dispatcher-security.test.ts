import { encryptSecret } from '../../src/integrations/integration-crypto';
import { fakeIntegrationFetch, integrationFixture } from '../helpers/integration-fetch';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import worker from '../../src/index';
import { createSessionToken, hashPassword } from '../../src/account/auth';
import { ROUTE_TABLE } from '../../src/routes/dispatcher';
import { AppError } from '../../src/shared/errors';
import { handleScheduled, runNamedTasks } from '../../src/app/runtime/scheduler';
import type { Env } from '../../src/shared/types';
import { MockD1Database } from '../helpers/d1-mock';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'migrations');

function createEnv(db: MockD1Database, overrides: Partial<Env> = {}): Env {
  return {
    DB: db as unknown as D1Database,
    INBOX: { send: async () => {}, sendBatch: async () => {} } as unknown as Queue<any>,
    META_APP_SECRETS: 'meta-secret',
    WA_VERIFY_TOKEN: 'verify-token',
    ANTHROPIC_API_KEY: 'anthropic-key',
    AUTH_SECRET: 'dispatcher-contract-auth-secret-32',
    TOKEN_ENCRYPTION_KEY: 'dispatcher-contract-token-key-32',
    APP_BASE_DOMAIN: 'pazo.dev',
    GRAPH_VERSION: 'v26.0',
    CLAUDE_MODEL: 'claude-haiku-5-5',
    CLAUDE_EFFORT: 'low',
    ...overrides,
  };
}

async function seedOwnerAndTeam(db: MockD1Database) {
  const hash = await hashPassword('SenhaForte123');
  db.sqlite
    .prepare(
      `INSERT INTO tenants (id, slug, name, business_profile, active)
       VALUES ('ws-main', 'ws-main', 'Clínica Principal', '{}', 1)`,
    )
    .run();
  db.sqlite
    .prepare(
      `INSERT INTO users (slug, tenant_id, email, password_hash, name, role, active)
       VALUES ('u-owner', 'ws-main', 'owner@pazo.test', ?1, 'Titular', 'user', 1)`,
    )
    .run(hash);
  const owner = db.sqlite.prepare("SELECT id FROM users WHERE email = 'owner@pazo.test'").get() as {
    id: number;
  };
  db.sqlite.prepare("UPDATE tenants SET owner_user_id = ?1 WHERE id = 'ws-main'").run(owner.id);

  db.sqlite
    .prepare(
      `INSERT INTO account_teams (id, owner_user_id, name, slug)
       VALUES ('team-alpha', ?1, 'Equipe Alpha', 'alpha')`,
    )
    .run(owner.id);
  return { ownerId: owner.id };
}

test('Dispatcher padroniza AppError e encaminha erros inesperados ao tratamento do Worker', async (t) => {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  const env = createEnv(db);
  const accountRoute = ROUTE_TABLE.find(({ name }) => name === 'account');
  assert.ok(accountRoute);
  class ConfigurationError extends AppError {}
  t.mock.method(accountRoute, 'handle', async ({ request }: { request: Request }) => {
    if (request.method === 'GET') throw new Error('Detalhe interno');
    throw new ConfigurationError(409, 'CONFIGURATION_CHANGED', 'A configuração mudou.');
  });
  const log = t.mock.method(console, 'error', () => {});
  const route = 'https://pazo.dev/api/auth/login';
  const conflict = await worker.fetch(
    new Request(route, { method: 'POST', headers: { 'X-Requested-With': 'Pazo' } }),
    env,
  );
  assert.equal(conflict.status, 409);
  assert.deepEqual(await conflict.json(), {
    error: 'A configuração mudou.',
    code: 'CONFIGURATION_CHANGED',
  });
  assert.equal(log.mock.callCount(), 0);

  const failure = await worker.fetch(
    new Request(route, { headers: { 'cf-ray': '9f8e7d6c5b4a-GRU' } }),
    env,
  );
  assert.equal(failure.status, 500);
  assert.deepEqual(await failure.json(), {
    error: 'Erro interno temporário no servidor.',
    code: 'INTERNAL_ERROR',
  });
  assert.equal(log.mock.callCount(), 1);
  const errorEntry = JSON.parse(String(log.mock.calls[0]?.arguments[0]));
  assert.equal(errorEntry.event, 'UNHANDLED_WORKER_ERROR');
  assert.equal(errorEntry.request_id, '9f8e7d6c5b4a-GRU');
});

test('CSRF bloqueia mutações cross-site, Origin divergente e cookie sem X-Requested-With, permitindo requisições legítimas e Bearer', async () => {
  const db = new MockD1Database();
  db.applyMigrations(MIGRATIONS_DIR);
  const env = createEnv(db);
  const { ownerId } = await seedOwnerAndTeam(db);
  const token = await createSessionToken(
    {
      userId: ownerId,
      userSlug: 'u-owner',
      tenantId: 'ws-main',
      activeWorkspaceSlug: 'ws-main',
      email: 'owner@pazo.test',
      name: 'Titular',
      role: 'user',
      sessionVersion: 1,
    },
    env.AUTH_SECRET,
  );
  const cookie = `auth_session=${token}`;

  // 1) Cookie sem X-Requested-With → 403 CSRF_HEADER_REQUIRED
  const missingHeader = await worker.fetch(
    new Request('https://pazo.dev/api/auth/logout', {
      method: 'POST',
      headers: { Cookie: cookie },
    }),
    env,
  );
  assert.equal(missingHeader.status, 403);
  assert.equal(((await missingHeader.json()) as { code: string }).code, 'CSRF_HEADER_REQUIRED');

  // 2) Origin cross-site (ou outro subdomínio) → 403 CSRF_ORIGIN_MISMATCH
  const badOrigin = await worker.fetch(
    new Request('https://pazo.dev/api/auth/logout', {
      method: 'POST',
      headers: {
        Cookie: cookie,
        Origin: 'https://evil.pazo.dev',
        'X-Requested-With': 'Pazo',
      },
    }),
    env,
  );
  assert.equal(badOrigin.status, 403);
  assert.equal(((await badOrigin.json()) as { code: string }).code, 'CSRF_ORIGIN_MISMATCH');

  // 3) Sec-Fetch-Site: cross-site → 403 CSRF_BLOCKED
  const crossSite = await worker.fetch(
    new Request('https://pazo.dev/api/auth/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'Sec-Fetch-Site': 'cross-site',
        'X-Requested-With': 'Pazo',
      },
      body: JSON.stringify({ email: 'owner@pazo.test', password: 'x' }),
    }),
    env,
  );
  assert.equal(crossSite.status, 403);
  assert.equal(((await crossSite.json()) as { code: string }).code, 'CSRF_BLOCKED');

  // 4) Same-origin + X-Requested-With: Pazo → 200 permitido
  const validSameOrigin = await worker.fetch(
    new Request('https://pazo.dev/api/auth/logout', {
      method: 'POST',
      headers: {
        Cookie: cookie,
        Origin: 'https://pazo.dev',
        'Sec-Fetch-Site': 'same-origin',
        'X-Requested-With': 'Pazo',
      },
    }),
    env,
  );
  assert.equal(validSameOrigin.status, 200);

  // 5) Authorization: Bearer puro (sem cookie) → isento da exigência de X-Requested-With
  const bearerAllowed = await worker.fetch(
    new Request('https://pazo.dev/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(bearerAllowed.status, 200);

  // 6) GET autenticado por cookie não exige X-Requested-With
  const getAllowed = await worker.fetch(
    new Request('https://pazo.dev/api/auth/me', {
      method: 'GET',
      headers: { Cookie: cookie },
    }),
    env,
  );
  assert.equal(getAllowed.status, 200);

  // 7) Webhook externo Stripe e WhatsApp são isentos de CSRF (respondem pela própria validação)
  const stripeWh = await worker.fetch(
    new Request('https://pazo.dev/api/webhooks/stripe', {
      method: 'POST',
      headers: { Origin: 'https://stripe.com', 'content-type': 'application/json' },
      body: '{}',
    }),
    env,
  );
  assert.notEqual(stripeWh.status, 403);
});

test('Contrato do dispatcher: isola rotas main-only do portal de equipe e rejeita subdomínios desconhecidos', async () => {
  const db = new MockD1Database();
  db.applyMigrations(MIGRATIONS_DIR);
  const env = createEnv(db);
  const { ownerId } = await seedOwnerAndTeam(db);
  const mainToken = await createSessionToken(
    {
      userId: ownerId,
      userSlug: 'u-owner',
      tenantId: 'ws-main',
      activeWorkspaceSlug: 'ws-main',
      email: 'owner@pazo.test',
      name: 'Titular',
      role: 'user',
      sessionVersion: 1,
    },
    env.AUTH_SECRET,
  );
  const teamToken = await createSessionToken(
    {
      userId: ownerId,
      userSlug: 'u-owner',
      tenantId: 'ws-main',
      activeWorkspaceSlug: 'ws-main',
      teamId: 'team-alpha',
      email: 'owner@pazo.test',
      name: 'Titular',
      role: 'user',
      sessionVersion: 1,
    },
    env.AUTH_SECRET,
  );

  // Garante que a tabela declarativa cobre os domínios críticos
  const names = ROUTE_TABLE.map((r) => r.name);
  for (const expected of [
    'admin_main_only',
    'support',
    'billing',
    'simulation',
    'onboarding',
    'conversations',
    'crm',
    'tracking',
    'register_main_only',
    'agenda',
    'catalog',
    'rules',
    'config',
    'media',
  ]) {
    assert.ok(names.includes(expected), `Grupo de rota ausente na ROUTE_TABLE: ${expected}`);
  }

  // Rotas exclusivas do portal principal retornam 404 em alpha.pazo.dev
  const mainOnlyCases: Array<[string, string]> = [
    ['/api/admin/overview', 'GET'],
    ['/api/auth/register', 'POST'],
    ['/api/auth/register/code', 'POST'],
    ['/webhook', 'GET'],
  ];
  for (const [routePath, method] of mainOnlyCases) {
    const res = await worker.fetch(
      new Request(`https://alpha.pazo.dev${routePath}`, {
        method,
        headers: {
          Cookie: `auth_session=${teamToken}`,
          'X-Requested-With': 'Pazo',
          'content-type': 'application/json',
        },
        ...(method === 'POST' ? { body: '{}' } : {}),
      }),
      env,
    );
    assert.equal(res.status, 404, `${method} ${routePath} deve retornar 404 no portal de equipe`);
  }

  // Sessão do portal principal (sem teamId) nunca é aceita nas rotas propagadas com portal em alpha.pazo.dev
  const portalPropagatedRoutes = [
    '/api/professionals',
    '/api/appointments',
    '/api/catalog',
    '/api/rules',
    '/api/business/config',
    '/api/time',
  ];
  for (const routePath of portalPropagatedRoutes) {
    const res = await worker.fetch(
      new Request(`https://alpha.pazo.dev${routePath}`, {
        method: 'GET',
        headers: { Cookie: `auth_session=${mainToken}` },
      }),
      env,
    );
    assert.equal(
      res.status,
      401,
      `GET ${routePath} no portal de equipe deve rejeitar sessão do portal principal`,
    );
  }

  // Subdomínio inexistente sempre retorna 404 TEAM_NOT_FOUND em APIs
  const unknown = await worker.fetch(
    new Request('https://naoexiste.pazo.dev/api/rules', {
      method: 'GET',
      headers: { Cookie: `auth_session=${teamToken}` },
    }),
    env,
  );
  assert.equal(unknown.status, 404);
  assert.equal(((await unknown.json()) as { code: string }).code, 'TEAM_NOT_FOUND');
});

test('Scheduler nomeado isola falhas não críticas, propaga falhas críticas e grava checkpoint horário auto-recuperável', async () => {
  // 1) runNamedTasks não falha quando apenas tarefa não crítica falha
  const nonCritical = await runNamedTasks([
    {
      name: 'non_critical_fail',
      critical: false,
      run: () => {
        throw new Error('transient');
      },
    },
    { name: 'ok_task', run: async () => 'done' },
  ]);
  assert.equal(nonCritical[0].status, 'rejected');
  assert.equal(nonCritical[1].status, 'fulfilled');

  // 2) runNamedTasks propaga erro quando tarefa crítica falha
  await assert.rejects(
    () =>
      runNamedTasks([
        { name: 'ok_task', run: async () => 'done' },
        {
          name: 'critical_fail',
          critical: true,
          run: async () => {
            throw new Error('critical_boom');
          },
        },
      ]),
    /critical_boom/,
  );

  // 3) Cron horário (0 * * * *) grava checkpoint e purga password_resets expirados
  const db = new MockD1Database();
  db.applyMigrations(MIGRATIONS_DIR);
  const env = createEnv(db);
  db.sqlite
    .prepare(
      `INSERT INTO password_resets (email, code_hash, token_hash, attempts, expires_at)
       VALUES ('old@pazo.test', 'h1', 'h2', 0, '2020-01-01T00:00:00.000Z')`,
    )
    .run();

  const t1 = Date.parse('2026-11-27T12:00:00.000Z');
  await handleScheduled({ cron: '0 * * * *', scheduledTime: t1 }, env);

  const remainingResets = db.sqlite.prepare('SELECT COUNT(*) AS n FROM password_resets').get() as {
    n: number;
  };
  assert.equal(remainingResets.n, 0);

  const checkpoint = db.sqlite
    .prepare(
      "SELECT last_run_at, last_status FROM maintenance_checkpoints WHERE task_name = 'hourly_maintenance'",
    )
    .get() as { last_run_at: number; last_status: string };
  assert.equal(checkpoint.last_run_at, t1);
  assert.equal(checkpoint.last_status, 'ok');

  // 4) Se o cron horário atrasar >65 min, o cron * * * * * aciona catch-up e atualiza o checkpoint
  const t2 = t1 + 70 * 60 * 1000;
  await handleScheduled({ cron: '* * * * *', scheduledTime: t2 }, env);
  const updatedCheckpoint = db.sqlite
    .prepare(
      "SELECT last_run_at, last_status FROM maintenance_checkpoints WHERE task_name = 'hourly_maintenance'",
    )
    .get() as { last_run_at: number; last_status: string };
  assert.equal(updatedCheckpoint.last_run_at, t2);
  assert.equal(updatedCheckpoint.last_status, 'ok');
});

test('Respostas HTML das páginas críticas enviam CSP estrita (sem unsafe-inline em script-src) e Permissions-Policy', async () => {
  const db = new MockD1Database();
  db.applyMigrations(MIGRATIONS_DIR);
  const env = createEnv(db);
  const { ownerId } = await seedOwnerAndTeam(db);
  const token = await createSessionToken(
    {
      userId: ownerId,
      userSlug: 'u-owner',
      tenantId: 'ws-main',
      activeWorkspaceSlug: 'ws-main',
      email: 'owner@pazo.test',
      name: 'Titular',
      role: 'user',
      sessionVersion: 1,
    },
    env.AUTH_SECRET,
  );

  const pages: Array<[string, Record<string, string>?]> = [
    ['/'],
    ['/login'],
    ['/register'],
    ['/termos'],
    ['/u-owner/dashboard', { Cookie: `auth_session=${token}` }],
  ];

  for (const [pagePath, headers] of pages) {
    const res = await worker.fetch(new Request(`https://pazo.dev${pagePath}`, { headers }), env);
    assert.equal(res.status, 200, `${pagePath} deve retornar 200`);
    const csp = res.headers.get('Content-Security-Policy') || '';
    assert.ok(csp.includes("default-src 'self'"), `${pagePath}: default-src ausente`);
    const scriptSrc = csp
      .split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith('script-src '));
    assert.ok(scriptSrc, `${pagePath}: script-src ausente`);
    assert.ok(scriptSrc.includes("'self'"), `${pagePath}: script-src deve incluir 'self'`);
    assert.ok(
      !scriptSrc.includes("'unsafe-inline'"),
      `${pagePath}: script-src não pode conter 'unsafe-inline'`,
    );
    assert.ok(
      (res.headers.get('Permissions-Policy') || '').includes('camera=()'),
      `${pagePath}: Permissions-Policy ausente`,
    );
  }
});

test('Portal de equipe separa operação, administração e titular por endpoint', async (t) => {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(MIGRATIONS_DIR);
  const env = createEnv(db, {
    MP_CLIENT_ID: 'app',
    MP_CLIENT_SECRET: 'teste',
    MP_WEBHOOK_SECRET: 'teste',
    MP_PLATFORM_ID: 'pazo',
  });
  await seedOwnerAndTeam(db);
  db.sqlite.exec(`
 INSERT INTO users(tenant_id,id,slug,email,password_hash,name,role) VALUES('ws-main',2,'u-member','member@pazo.test','hash','Ana','user');
 INSERT INTO team_members(id,team_id,user_id,role,all_workspaces) VALUES('tm','team-alpha',2,'member',1);
 INSERT INTO business_addons(tenant_id,addon) VALUES('ws-main','crm');
 INSERT INTO orders(id,tenant_id,order_number,status,total_cents,subtotal_cents,payment_method) VALUES('o1','ws-main',1,'awaiting_payment',4590,4590,'link');
 INSERT INTO quotes(id,tenant_id,quote_number,service_name,status) VALUES('q1','ws-main',1,'Arte','waiting');
 INSERT INTO charges(id,tenant_id,subject_type,subject_id,subject_name,status) VALUES('c1','ws-main','order','o1','Pedido','informed');
 INSERT INTO business_people(id,tenant_id,name,active) VALUES(1,'ws-main','Bia',1);
 INSERT INTO appointments(professional_id,id,tenant_id,contact_name,service_name,scheduled_at,ends_at,status) VALUES(1,1,'ws-main','Ana','Corte',datetime('now','-8 hours'),datetime('now','-7 hours'),'scheduled');
 `);
  const now = Date.now();
  db.sqlite
    .prepare(`INSERT INTO integration_connections(tenant_id,provider,external_account_id,status,access_token_enc,refresh_token_enc,token_expires_at,created_at,updated_at)
 VALUES('ws-main','mercadopago','3916312280','connected',?,?,?,?,?)`)
    .run(
      await encryptSecret('teste', env),
      await encryptSecret('teste', env),
      now + 3600000,
      now,
      now,
    );
  const fake = fakeIntegrationFetch([
    {
      method: 'POST',
      url: 'https://api.mercadopago.com/v1/orders',
      respond: integrationFixture('mercadopago', 'order-created'),
    },
  ]);
  t.mock.method(globalThis, 'fetch', fake.fetch);
  const token = await createSessionToken(
    {
      userId: 2,
      teamId: 'team-alpha',
      tenantId: 'ws-main',
      email: 'member@pazo.test',
      name: 'Ana',
      role: 'user',
      sessionVersion: 1,
    },
    env.AUTH_SECRET,
  );
  const preset = (id: string) =>
    db.sqlite.prepare("UPDATE tenants SET preset_id=? WHERE id='ws-main'").run(id);
  async function check(method: string, route: string, status = 200, body?: object) {
    const response = await worker.fetch(
      new Request('https://alpha.pazo.dev/api/' + route, {
        method,
        headers: {
          Cookie: 'auth_session=' + token,
          'X-Requested-With': 'Pazo',
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
      env,
    );
    const result = await response.json();
    assert.equal(response.status, status, method + ' ' + route + ' ' + JSON.stringify(result));
    return result;
  }
  await t.test('Pedidos', async () => {
    preset('orders_menu');
    await check('GET', 'orders');
    await check('GET', 'orders/zones');
    const created = (await check('POST', 'orders', 201, {
      fulfillment_type: 'pickup',
      payment_method: 'cash',
      items: [{ name: 'Pizza', quantity: 1, unit_price_cents: 4590 }],
    })) as { order: { id: string } };
    await check('PATCH', 'orders/' + created.order.id + '/status', 200, { status: 'preparing' });
  });
  await t.test('Cobranças', async () => {
    preset('orders_menu');
    await check('GET', 'payments/charges');
    await check('POST', 'payments/charges', 200, { id: 'c1', confirm: false });
    await check('POST', 'payments/link', 200, { subject_type: 'order', subject_id: 'o1' });
    fake.assertDone();
  });
  await t.test('Orçamentos', async () => {
    preset('quotes_services');
    await check('GET', 'quotes');
    await check('PATCH', 'quotes/q1', 200, { action: 'decline', reason: 'Indisponível' });
  });
  await t.test('Agenda', async () => {
    preset('agenda_services');
    await check('GET', 'appointments/attendance');
    await check('GET', 'agenda/blocks');
    await check('DELETE', 'agenda/blocks', 403);
    await check('POST', 'appointments/attendance', 200, { id: 1, outcome: 'no_show' });
    await check('GET', 'workspace/crm/pipeline');
    await check('GET', 'onboarding');
  });
  await t.test('Gestão', async () => {
    preset('orders_menu');
    await check('PUT', 'orders/attendance', 403);
    for (const collection of ['orders/options', 'orders/zones']) {
      await check('POST', collection, 403);
      await check('PATCH', collection + '/z1', 403);
      await check('PATCH', collection + '/status', 403);
      await check('DELETE', collection + '/z1', 403);
    }
    preset('quotes_services');
    await check('PUT', 'quotes/attendance', 403);
    preset('agenda_services');
    for (const path of [
      'appointments/run-confirmations',
      'onboarding/agenda',
      'catalog',
      'owner-questions/q1/answer',
      'agenda/blocks',
      'attendance/simulation',
      'workspaces',
    ])
      await check('POST', path, 403);
    for (const path of [
      'workspace/home',
      'workspace/settings',
      'billing/summary',
      'catalog',
      'rules',
      'business/config',
      'workspace/followup/config',
      'workspace/tracking',
      'workspace/webhooks',
      'business/profile',
      'channels/whatsapp/status',
      'billing',
    ])
      await check('GET', path, 403);
    for (const path of ['workspace/crm/stages', 'workspace/crm/lost-reasons'])
      await check('PUT', path, 403);
    db.sqlite.exec("UPDATE team_members SET role='admin' WHERE id='tm'");
    await check('GET', 'workspace/settings');
    for (const path of ['workspace/rebuild', 'workspace/grow', 'workspaces'])
      await check('POST', path, 403);
    await check('GET', 'billing/summary', 403);
    preset('orders_menu');
    assert.equal(
      ((await check('GET', 'appointments/attendance', 403)) as { code: string }).code,
      'MODULE_DISABLED',
    );
  });
});
