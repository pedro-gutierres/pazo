import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import worker from '../../src/index';
import type { Env } from '../../src/shared/types';
import {
  decryptTenantToken,
  encryptTenantToken,
  encryptTenantTokenForEnv,
  hashPassword,
  resolveTenantAccessToken,
  verifySessionToken,
} from '../../src/account/auth';
import { AUTH_RATE_LIMITS, consumeRateLimit, releaseRateLimit } from '../../src/account/rate-limit';
import { createRegistrationVerification } from '../../src/account/registration-verification';
import { MockD1Database } from '../helpers/d1-mock';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'migrations');

function createAuthEnv(db: MockD1Database, overrides: Partial<Env> = {}): Env {
  return {
    DB: db as unknown as D1Database,
    INBOX: {
      send: async () => {},
      sendBatch: async () => {},
    } as unknown as Queue<any>,
    META_APP_SECRETS: 'meta-secret',
    WA_VERIFY_TOKEN: 'verify-token',
    ANTHROPIC_API_KEY: 'anthropic-key',
    AUTH_SECRET: 'test-auth-secret-32-chars-minimum',
    TOKEN_ENCRYPTION_KEY: 'test-token-encryption-key-dedicated',
    RESEND_API_KEY: 're_test_key',
    EMAIL_FROM: 'Pazo <seguranca@pazo.dev>',
    GRAPH_VERSION: 'v26.0',
    CLAUDE_MODEL: 'claude-haiku-5-5',
    CLAUDE_EFFORT: 'low',
    ...overrides,
  };
}

async function seedUser(db: MockD1Database, email: string, password: string) {
  const hash = await hashPassword(password);
  db.sqlite
    .prepare(
      `INSERT INTO tenants (id, slug, name, phone_number_id, bot_config, active)
       VALUES ('ws-sec', 'ws-sec', 'Clínica Segurança', 'pending:ws-sec', '{}', 1)`,
    )
    .run();
  db.sqlite
    .prepare(
      `INSERT INTO users (slug, tenant_id, email, password_hash, name, role, active)
       VALUES ('u-sec', 'ws-sec', ?1, ?2, 'Dra. Ana', 'user', 1)`,
    )
    .run(email, hash);
  const row = db.sqlite.prepare('SELECT id FROM users WHERE email = ?1').get(email) as {
    id: number;
  };
  db.sqlite.prepare('UPDATE tenants SET owner_user_id = ?1 WHERE id = ?2').run(row.id, 'ws-sec');
  return row.id;
}

function cookieFrom(res: Response): string {
  const raw = res.headers.get('Set-Cookie') ?? '';
  return raw.split(';')[0] ?? '';
}

function postAuth(env: Env, path: string, body: object, ip = '198.51.100.6') {
  return worker.fetch(
    new Request('https://pazo.dev/api/auth' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify(body),
    }),
    env,
  );
}

test('Autenticação aponta o campo com tipo inválido nas rotas com JSON', async (t) => {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(MIGRATIONS_DIR);
  const env = createAuthEnv(db);
  const email = 'cadastro@pazo.example';
  const send = t.mock.method(globalThis, 'fetch', () => assert.fail('Envio de e-mail indevido'));

  for (const [path, body, field] of [
    ['/login', { email: 123, password: 'Senha válida' }, 'email'],
    ['/forgot-password', { email: {} }, 'email'],
    ['/reset-password', { email, code: 123, newPassword: 'Senha válida' }, 'code'],
    ['/register/code', { email: [] }, 'email'],
    ['/register/verify', { email, code: 123 }, 'code'],
    ['/register', { email, password: {} }, 'password'],
  ] as const) {
    const response = await postAuth(env, path, body);
    assert.equal(response.status, 400, path);
    assert.deepEqual(await response.json(), {
      error: `Confira o campo “${field}”.`,
      code: 'INVALID_BODY',
    });
    assert.equal(response.headers.get('set-cookie'), null);
  }

  assert.equal(send.mock.callCount(), 0);
  for (const table of ['users', 'password_resets', 'registration_verifications']) {
    assert.equal(db.sqlite.prepare(`SELECT count(*) AS total FROM ${table}`).get()?.total, 0);
  }
  const limits = db.sqlite.prepare('SELECT bucket_key,attempts FROM auth_rate_limits').all();
  assert.equal(limits.length, 1);
  assert.match(String(limits[0].bucket_key), /^rl:forgot_ip:/);
  assert.equal(limits[0].attempts, 1);
});

test('Autenticação recusa corpos acima de 32 KiB em todas as operações com JSON', async (t) => {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(MIGRATIONS_DIR);
  const env = createAuthEnv(db);
  const body = { extra: 'é'.repeat(16_384) };

  for (const path of [
    '/login',
    '/forgot-password',
    '/reset-password',
    '/register/code',
    '/register/verify',
    '/register',
  ]) {
    const response = await postAuth(env, path, body);
    assert.equal(response.status, 413, path);
    assert.deepEqual(await response.json(), {
      error: 'Conteúdo maior que o limite permitido.',
      code: 'BODY_TOO_LARGE',
    });
  }
});

test('Login, recuperação e redefinição preservam o bloqueio por IP antes de ler o JSON', async (t) => {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(MIGRATIONS_DIR);
  const env = createAuthEnv(db);
  const ip = '198.51.100.6';

  for (const [path, policy] of [
    ['/login', AUTH_RATE_LIMITS.LOGIN_IP],
    ['/forgot-password', AUTH_RATE_LIMITS.FORGOT_IP],
    ['/reset-password', AUTH_RATE_LIMITS.RESET_IP],
  ] as const) {
    for (let attempt = 0; attempt < policy.maxAttempts; attempt++) {
      await consumeRateLimit(env.DB, policy, ip);
    }
    const response = await postAuth(env, path, { email: 123 }, ip);
    assert.equal(response.status, 429, path);
    const { code, retryAfterSeconds } = (await response.json()) as {
      code: string;
      retryAfterSeconds: number;
    };
    assert.equal(code, 'RATE_LIMITED');
    assert.ok(retryAfterSeconds > 0);
    assert.equal(response.headers.get('retry-after'), String(retryAfterSeconds));
  }
});

test('Login normaliza o e-mail e preserva exatamente a senha enviada', async (t) => {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(MIGRATIONS_DIR);
  const env = createAuthEnv(db);
  const email = 'ana@pazo.example';
  const password = ' Senha de teste ';
  await seedUser(db, email, password);

  const response = await postAuth(env, '/login', {
    email: '  ANA@PAZO.EXAMPLE ',
    password,
    extra: true,
  });
  assert.equal(response.status, 200);
  const cookie = cookieFrom(response);
  assert.match(cookie, /^auth_session=/);
  const session = await verifySessionToken(cookie.slice('auth_session='.length), env.AUTH_SECRET);
  assert.equal(session?.email, email);
});

test('Rate limit no D1 mantém incrementos e limita consumo concorrente', async () => {
  const db = new MockD1Database();
  db.applyMigrations(MIGRATIONS_DIR);
  const conn = db as unknown as D1Database;
  const policy = { scope: 'parallel', maxAttempts: 5, windowSeconds: 60, lockoutSeconds: 60 };
  const results = await Promise.all(
    Array.from({ length: 12 }, () => consumeRateLimit(conn, policy, 'consume', 1000)),
  );
  assert.equal(results.filter((result) => result.allowed).length, 5);
  assert.ok(
    results.filter((result) => !result.allowed).every((result) => result.retryAfterSeconds === 60),
  );

  // Devolver uma reserva desfaz o bloqueio que ela criou e libera uma tentativa.
  await releaseRateLimit(conn, policy, 'consume');
  assert.equal((await consumeRateLimit(conn, policy, 'consume', 1000)).allowed, true);
  assert.equal((await consumeRateLimit(conn, policy, 'consume', 1000)).allowed, false);
});

test('Login aplica rate limit por conta em D1 (lockout na 5ª falha) e limpa após login válido', async () => {
  const db = new MockD1Database();
  db.applyMigrations(MIGRATIONS_DIR);
  const env = createAuthEnv(db);
  await seedUser(db, 'ana@clinica.com', 'SenhaForte123');

  const attemptLogin = (password: string, ip = '203.0.113.10') =>
    worker.fetch(
      new Request('https://pazo.dev/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'CF-Connecting-IP': ip },
        body: JSON.stringify({ email: 'ana@clinica.com', password }),
      }),
      env,
    );

  // 5 falhas consecutivas → 401
  for (let i = 0; i < 5; i++) {
    const res = await attemptLogin('errada');
    assert.equal(res.status, 401);
  }

  // 6ª tentativa (mesmo com senha correta!) → bloqueada com 429 e Retry-After
  const blocked = await attemptLogin('SenhaForte123');
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('Retry-After')) > 0);

  // Avança o relógio 16 minutos → lockout expira e login válido funciona
  db.sqlite.exec('UPDATE auth_rate_limits SET window_ends_at=0, locked_until=0');
  const okRes = await attemptLogin('SenhaForte123');
  assert.equal(okRes.status, 200);
  const sessionCookie = cookieFrom(okRes);
  assert.match(sessionCookie, /^auth_session=/);
  const session = await verifySessionToken(
    sessionCookie.slice('auth_session='.length),
    env.AUTH_SECRET,
  );
  assert.equal(session?.sessionVersion, 1);
});

test('Forgot-password impõe cooldown de 60s, armazena hashes no D1, usa token no link e limita reset a 5 tentativas', async () => {
  const db = new MockD1Database();
  db.applyMigrations(MIGRATIONS_DIR);
  const env = createAuthEnv(db);
  await seedUser(db, 'reset@clinica.com', 'SenhaInicial123');

  const originalFetch = globalThis.fetch;
  let capturedEmailHtml = '';
  let capturedEmailText = '';
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body ?? '{}')) as { html?: string; text?: string };
    capturedEmailHtml = payload.html ?? '';
    capturedEmailText = payload.text ?? '';
    return new Response(JSON.stringify({ id: 'email_1' }), { status: 200 });
  }) as typeof fetch;

  try {
    // 1) Solicita recuperação
    const first = await worker.fetch(
      new Request('https://pazo.dev/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '198.51.100.5' },
        body: JSON.stringify({ email: 'reset@clinica.com' }),
      }),
      env,
    );
    assert.equal(first.status, 200);

    // 2) Segunda solicitação imediata → 429 cooldown
    const tooFast = await worker.fetch(
      new Request('https://pazo.dev/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '198.51.100.5' },
        body: JSON.stringify({ email: 'reset@clinica.com' }),
      }),
      env,
    );
    assert.equal(tooFast.status, 429);

    // 3) Confirma que o link usa token UUID (não o code) e que o banco guarda apenas hashes
    const tokenMatch = capturedEmailHtml.match(/[?&]token=([0-9a-f-]{36})/i);
    assert.ok(tokenMatch, 'Link do e-mail deve conter token UUID');
    assert.doesNotMatch(capturedEmailHtml, /[?&]code=\d{6}/, 'Link não deve expor o code na URL');
    const resetToken = tokenMatch[1];

    const storedRow = db.sqlite
      .prepare('SELECT code_hash, token_hash, attempts FROM password_resets WHERE email = ?1')
      .get('reset@clinica.com') as { code_hash: string; token_hash: string; attempts: number };
    assert.equal(storedRow.attempts, 0);
    assert.notEqual(storedRow.token_hash, resetToken);
    assert.equal(storedRow.token_hash.length, 64);
    assert.equal(storedRow.code_hash.length, 64);

    // 4) E-mail inexistente devolve mesma resposta genérica (sem enumeração)
    const unknownReset = await worker.fetch(
      new Request('https://pazo.dev/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '198.51.100.8' },
        body: JSON.stringify({
          email: 'naoexiste@clinica.com',
          code: '000000',
          newPassword: 'NovaSenhaForte123',
        }),
      }),
      env,
    );
    assert.equal(unknownReset.status, 400);
    const unknownBody = (await unknownReset.json()) as { error: string };
    assert.doesNotMatch(unknownBody.error, /não encontrada/i);

    // 5) 4 tentativas erradas → 400; 5ª tentativa errada → 429 e invalida o registro
    for (let i = 0; i < 4; i++) {
      const bad = await worker.fetch(
        new Request('https://pazo.dev/api/auth/reset-password', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '198.51.100.5' },
          body: JSON.stringify({
            email: 'reset@clinica.com',
            code: '111111',
            newPassword: 'NovaSenhaForte123',
          }),
        }),
        env,
      );
      assert.equal(bad.status, 400);
    }

    const fifthBad = await worker.fetch(
      new Request('https://pazo.dev/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '198.51.100.5' },
        body: JSON.stringify({
          email: 'reset@clinica.com',
          code: '111111',
          newPassword: 'NovaSenhaForte123',
        }),
      }),
      env,
    );
    assert.equal(fifthBad.status, 429);

    // Mesmo enviando o token correto agora, o reset já foi invalidado
    const afterLock = await worker.fetch(
      new Request('https://pazo.dev/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '198.51.100.5' },
        body: JSON.stringify({
          email: 'reset@clinica.com',
          token: resetToken,
          newPassword: 'NovaSenhaForte123',
        }),
      }),
      env,
    );
    assert.equal(afterLock.status, 400);

    // 6) Após expirar o cooldown no D1, solicita novo reset e redefine com sucesso usando o token do link
    db.sqlite.exec('UPDATE auth_rate_limits SET window_ends_at=0, locked_until=0');
    const secondReq = await worker.fetch(
      new Request('https://pazo.dev/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '198.51.100.9' },
        body: JSON.stringify({ email: 'reset@clinica.com' }),
      }),
      env,
    );
    assert.equal(secondReq.status, 200);
    const secondTokenMatch = capturedEmailHtml.match(/[?&]token=([0-9a-f-]{36})/i);
    assert.ok(secondTokenMatch);
    assert.match(capturedEmailText, /\d{6}/);

    const resetOk = await worker.fetch(
      new Request('https://pazo.dev/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '198.51.100.9' },
        body: JSON.stringify({
          email: 'reset@clinica.com',
          token: secondTokenMatch[1],
          newPassword: 'NovaSenhaSegura99',
        }),
      }),
      env,
    );
    assert.equal(resetOk.status, 200);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('session_version revoga sessões antigas após troca de senha, reset e logout-all', async () => {
  const db = new MockD1Database();
  db.applyMigrations(MIGRATIONS_DIR);
  const env = createAuthEnv(db);
  await seedUser(db, 'sessao@clinica.com', 'SenhaOriginal123');

  // Abre duas sessões (Dispositivo A e Dispositivo B)
  const loginA = await worker.fetch(
    new Request('https://pazo.dev/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'sessao@clinica.com', password: 'SenhaOriginal123' }),
    }),
    env,
  );
  const loginB = await worker.fetch(
    new Request('https://pazo.dev/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'sessao@clinica.com', password: 'SenhaOriginal123' }),
    }),
    env,
  );
  const cookieA = cookieFrom(loginA);
  const cookieB = cookieFrom(loginB);

  // Senha curta (<8 chars) é recusada em /api/account/password
  const shortPwd = await worker.fetch(
    new Request('https://pazo.dev/api/account/password', {
      method: 'POST',
      headers: { 'X-Requested-With': 'Pazo', 'content-type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ currentPassword: 'SenhaOriginal123', newPassword: 'curta' }),
    }),
    env,
  );
  assert.equal(shortPwd.status, 400);

  // Dispositivo A troca a senha → recebe cookie atualizado, Dispositivo B é revogado imediatamente
  const changeRes = await worker.fetch(
    new Request('https://pazo.dev/api/account/password', {
      method: 'POST',
      headers: { 'X-Requested-With': 'Pazo', 'content-type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        currentPassword: 'SenhaOriginal123',
        newPassword: 'NovaSenhaForte99',
      }),
    }),
    env,
  );
  assert.equal(changeRes.status, 200);
  const refreshedCookieA = cookieFrom(changeRes);
  assert.match(refreshedCookieA, /^auth_session=/);

  const checkB = await worker.fetch(
    new Request('https://pazo.dev/api/auth/me', {
      headers: { 'X-Requested-With': 'Pazo', Cookie: cookieB },
    }),
    env,
  );
  assert.equal(checkB.status, 401);

  const checkOldA = await worker.fetch(
    new Request('https://pazo.dev/api/auth/me', {
      headers: { 'X-Requested-With': 'Pazo', Cookie: cookieA },
    }),
    env,
  );
  assert.equal(checkOldA.status, 401);

  const checkNewA = await worker.fetch(
    new Request('https://pazo.dev/api/auth/me', {
      headers: { 'X-Requested-With': 'Pazo', Cookie: refreshedCookieA },
    }),
    env,
  );
  assert.equal(checkNewA.status, 200);

  // POST /api/auth/logout-all revoga também o novo cookie
  const logoutAll = await worker.fetch(
    new Request('https://pazo.dev/api/auth/logout-all', {
      method: 'POST',
      headers: { 'X-Requested-With': 'Pazo', Cookie: refreshedCookieA },
    }),
    env,
  );
  assert.equal(logoutAll.status, 200);

  const checkAfterLogoutAll = await worker.fetch(
    new Request('https://pazo.dev/api/auth/me', {
      headers: { 'X-Requested-With': 'Pazo', Cookie: refreshedCookieA },
    }),
    env,
  );
  assert.equal(checkAfterLogoutAll.status, 401);
});

test('Criptografia de tokens rejeita plaintext silencioso e exige TOKEN_ENCRYPTION_KEY dedicada', async () => {
  const db = new MockD1Database();
  const envWithKey = createAuthEnv(db);
  const envWithoutKey = createAuthEnv(db, { TOKEN_ENCRYPTION_KEY: undefined });

  // decryptTenantToken rejeita texto puro (sem prefixo enc:v1:)
  assert.equal(
    await decryptTenantToken('EAAG_PLAINTEXT_TOKEN', envWithKey.TOKEN_ENCRYPTION_KEY!),
    null,
  );

  // encryptTenantTokenForEnv exige TOKEN_ENCRYPTION_KEY (não cai em AUTH_SECRET)
  await assert.rejects(
    () => encryptTenantTokenForEnv('EAAG_SECRET', envWithoutKey),
    /TOKEN_ENCRYPTION_KEY_MISSING/,
  );

  // resolveTenantAccessToken rejeita token plaintext gravado no banco (não devolve raw nem mascara com WA_LAB_TOKEN)
  const envWithLab = createAuthEnv(db, { WA_LAB_TOKEN: 'lab-token' });
  assert.equal(
    await resolveTenantAccessToken({ access_token_enc: 'plain-legacy-token' }, envWithLab),
    null,
  );

  // Quando criptografado corretamente com enc:v1:, descriptografa normalmente
  const encrypted = await encryptTenantToken('EAAG_VALID_TOKEN', envWithKey.TOKEN_ENCRYPTION_KEY!);
  assert.equal(
    await resolveTenantAccessToken({ access_token_enc: encrypted }, envWithKey),
    'EAAG_VALID_TOKEN',
  );

  // Quando access_token_enc é null, permite WA_LAB_TOKEN
  assert.equal(await resolveTenantAccessToken({ access_token_enc: null }, envWithLab), 'lab-token');
});

const statusCount = (responses: Response[]) =>
  responses.reduce<Record<number, number>>((count, response) => {
    count[response.status] = (count[response.status] ?? 0) + 1;
    return count;
  }, {});

test('Tentativas simultâneas de login respeitam os limites por conta e por IP', async (t) => {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(MIGRATIONS_DIR);
  const env = createAuthEnv(db);
  await seedUser(db, 'paralelo@pazo.example', 'SenhaCerta123');

  // Dez senhas erradas ao mesmo tempo para a mesma conta: só cinco são conferidas.
  const sameAccount = await Promise.all(
    Array.from({ length: 10 }, () =>
      postAuth(
        env,
        '/login',
        { email: 'paralelo@pazo.example', password: 'errada' },
        '203.0.113.20',
      ),
    ),
  );
  assert.deepEqual(statusCount(sameAccount), { 401: 5, 429: 5 });

  // Vinte e cinco contas diferentes do mesmo IP ao mesmo tempo: o limite do IP é 20.
  const sameIp = await Promise.all(
    Array.from({ length: 25 }, (_, index) =>
      postAuth(
        env,
        '/login',
        { email: `conta${index}@pazo.example`, password: 'x' },
        '203.0.113.21',
      ),
    ),
  );
  assert.deepEqual(statusCount(sameIp), { 401: 20, 429: 5 });

  // Um login certo devolve a reserva: não gasta a cota do IP.
  for (let i = 0; i < 3; i++) {
    const ok = await postAuth(
      env,
      '/login',
      { email: 'paralelo@pazo.example', password: 'SenhaCerta123' },
      '203.0.113.22',
    );
    assert.equal(ok.status, 200);
  }
  const ipBucket = db.sqlite
    .prepare('SELECT max(attempts) AS attempts FROM auth_rate_limits')
    .get();
  assert.ok(Number(ipBucket?.attempts) <= 20);
});

test('Troca de senha e código do cadastro limitam tentativas simultâneas', async (t) => {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(MIGRATIONS_DIR);
  const env = createAuthEnv(db);
  await seedUser(db, 'troca@pazo.example', 'SenhaAtual123');
  const cookie = cookieFrom(
    await postAuth(env, '/login', { email: 'troca@pazo.example', password: 'SenhaAtual123' }),
  );
  const change = () =>
    worker.fetch(
      new Request('https://pazo.dev/api/account/password', {
        method: 'POST',
        headers: { 'X-Requested-With': 'Pazo', 'content-type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ currentPassword: 'errada', newPassword: 'NovaSenha123' }),
      }),
      env,
    );
  assert.deepEqual(statusCount(await Promise.all(Array.from({ length: 10 }, change))), {
    400: 5,
    429: 5,
  });

  await createRegistrationVerification(env.DB, 'novo@pazo.example', env.AUTH_SECRET!);
  const guesses = await Promise.all(
    Array.from({ length: 10 }, (_, index) =>
      postAuth(env, '/register/verify', {
        email: 'novo@pazo.example',
        code: String(100000 + index),
      }),
    ),
  );
  assert.deepEqual(statusCount(guesses), { 400: 5, 429: 5 });
});

test('Recuperação de senha: limite por IP e código de uso único sob pedidos simultâneos', async (t) => {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(MIGRATIONS_DIR);
  const env = createAuthEnv(db);
  await seedUser(db, 'recupera@pazo.example', 'SenhaInicial123');

  const unknown = await Promise.all(
    Array.from({ length: 20 }, () =>
      postAuth(
        env,
        '/reset-password',
        { email: 'ninguem@pazo.example', code: '123456', newPassword: 'NovaSenha123' },
        '198.51.100.30',
      ),
    ),
  );
  assert.deepEqual(statusCount(unknown), { 400: 15, 429: 5 });

  const originalFetch = globalThis.fetch;
  let sentText = '';
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    sentText = String(JSON.parse(String(init?.body ?? '{}')).text ?? '');
    return new Response(JSON.stringify({ id: 'email_1' }), { status: 200 });
  }) as typeof fetch;
  try {
    const forgot = await postAuth(env, '/forgot-password', { email: 'recupera@pazo.example' });
    assert.equal(forgot.status, 200);
  } finally {
    globalThis.fetch = originalFetch;
  }
  const code = sentText.match(/\b\d{6}\b/)?.[0];
  assert.ok(code);

  // O mesmo código enviado três vezes ao mesmo tempo troca a senha uma vez só.
  const uses = await Promise.all(
    ['Primeira123', 'Segunda123', 'Terceira123'].map((newPassword) =>
      postAuth(
        env,
        '/reset-password',
        { email: 'recupera@pazo.example', code, newPassword },
        '198.51.100.31',
      ),
    ),
  );
  assert.equal(statusCount(uses)[200], 1);
  const { session_version } = db.sqlite
    .prepare('SELECT session_version FROM users WHERE email=?')
    .get('recupera@pazo.example') as { session_version: number };
  assert.equal(session_version, 2, 'a senha mudou uma vez só');
});
