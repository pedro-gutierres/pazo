import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import worker from '../../src/index';
import { createSessionToken, hashPassword } from '../../src/account/auth';
import { ROUTE_TABLE } from '../../src/routes/dispatcher';
import { AppError } from '../../src/shared/errors';
import { handleScheduled, runNamedTasks } from '../../src/app/scheduler';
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
      `INSERT INTO tenants (id, slug, name, phone_number_id, bot_config, active)
       VALUES ('ws-main', 'ws-main', 'Clínica Principal', 'pending:ws-main', '{}', 1)`,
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
