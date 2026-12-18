import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import worker from '../../src/index';
import { loginAndGetCookie, seedWorkspacesAndUsers } from '../helpers/clinic-fixtures';
import { testDb } from '../helpers/fixtures';
import { createTestEnv } from '../helpers/registration-fixtures';

/** Duas contas e a caixa de saída: `codes` guarda o último código enviado a cada e-mail. */
async function emailFixture(t: TestContext) {
  const db = testDb(t);
  await seedWorkspacesAndUsers(db);
  const env = createTestEnv(db, { RESEND_API_KEY: 'chave-de-teste' });
  const codes = new Map<string, string>();
  const outbox = { fails: false };
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    if (outbox.fails) return new Response('fora do ar', { status: 500 });
    const mail = JSON.parse(String(init.body));
    codes.set(mail.to[0], /\d{6}/.exec(mail.subject)![0]);
    return Response.json({ id: 'email' });
  });
  const send =
    (method: string, path: string) =>
    (cookie: string, body: unknown, origin = 'https://pazo.test') =>
      worker.fetch(
        new Request(`${origin}${path}`, {
          method,
          headers: { 'X-Requested-With': 'Pazo', cookie, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
        env,
      );
  return {
    db,
    env,
    codes,
    outbox,
    ask: send('POST', '/api/account/email/code'),
    confirm: send('PATCH', '/api/account/email'),
    stored: (tenantId: string) =>
      db.sqlite
        .prepare('SELECT u.email FROM users u JOIN tenants t ON t.owner_user_id=u.id WHERE t.id=?')
        .get(tenantId)?.email,
  };
}

test('Trocar o e-mail pede a senha e só vale com o código enviado ao endereço novo', async (t) => {
  const { env, codes, ask, confirm, stored } = await emailFixture(t);
  const admin = await loginAndGetCookie(env, 'admin@alpha.com', 'secret123');
  const other = await loginAndGetCookie(env, 'admin@alpha.com', 'secret123');
  const email = 'new@example.com';

  for (const [body, status] of [
    [{ email, currentPassword: 'errada' }, 400],
    [{ email }, 400],
    [{ email: 'bad-email', currentPassword: 'secret123' }, 400],
    [{ email: 'admin@alpha.com', currentPassword: 'secret123' }, 400],
    [{ email: 'admin@beta.com', currentPassword: 'secret123' }, 409],
  ] as const)
    assert.equal((await ask(admin, body)).status, status, JSON.stringify(body));
  assert.equal(codes.size, 0, 'nenhum código sai antes de tudo conferir');

  const sent = await ask(admin, { email: ' New@Example.com ', currentPassword: 'secret123' });
  assert.equal(sent.status, 200);
  assert.deepEqual(await sent.json(), { success: true, email });
  assert.equal(stored('clinica-a'), 'admin@alpha.com', 'pedir o código não troca nada');

  const code = codes.get(email)!;
  assert.equal((await confirm(admin, { email })).status, 400);
  const wrong = code === '999999' ? '888888' : '999999';
  assert.equal((await confirm(admin, { email, code: wrong })).status, 400);
  assert.equal((await confirm(admin, { email: 'outro@example.com', code })).status, 400);
  assert.equal(stored('clinica-a'), 'admin@alpha.com');

  const changed = await confirm(admin, { email, code });
  assert.equal(changed.status, 200);
  assert.equal(stored('clinica-a'), email);
  assert.equal(stored('clinica-b'), 'admin@beta.com');
  const cookie = changed.headers.get('set-cookie')!.split(';')[0]!;
  const session = (token: string) =>
    worker.fetch(
      new Request('https://pazo.test/api/auth/me', {
        headers: { cookie: token, 'X-Workspace-Slug': '' },
      }),
      env,
    );
  const current = await session(cookie);
  assert.equal(current.status, 200, 'quem trocou continua dentro');
  assert.ok(((await current.json()) as any).user.createdAt);
  assert.equal((await session(other)).status, 401, 'os outros acessos caem');
  await loginAndGetCookie(env, email, 'secret123');
  assert.equal((await confirm(cookie, { email, code })).status, 400, 'o código vale uma vez');
});

test('Código da troca de e-mail só serve à conta que pediu e não serve ao cadastro', async (t) => {
  const { env, codes, ask, confirm, stored } = await emailFixture(t);
  const alpha = await loginAndGetCookie(env, 'admin@alpha.com', 'secret123');
  const beta = await loginAndGetCookie(env, 'admin@beta.com', 'other123');
  const email = 'new@example.com';
  assert.equal((await ask(alpha, { email, currentPassword: 'secret123' })).status, 200);
  const code = codes.get(email)!;
  assert.equal((await confirm(beta, { email, code })).status, 400);
  assert.equal(stored('clinica-b'), 'admin@beta.com');
  const register = await worker.fetch(
    new Request('https://pazo.test/api/auth/register/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, code }),
    }),
    env,
  );
  assert.equal(register.status, 400);
  assert.equal((await ask(alpha, { email, currentPassword: 'secret123' })).status, 429);
});

test('Falha no envio deixa pedir de novo na hora, e a equipe não troca o e-mail', async (t) => {
  const { env, outbox, ask, confirm } = await emailFixture(t);
  const admin = await loginAndGetCookie(env, 'admin@alpha.com', 'secret123');
  const body = { email: 'new@example.com', currentPassword: 'secret123' };
  outbox.fails = true;
  assert.equal((await ask(admin, body)).status, 503);
  outbox.fails = false;
  assert.equal((await ask(admin, body)).status, 200);

  const origin = 'https://alpha.pazo.dev';
  const staff = await loginAndGetCookie(env, 'recepcao@alpha.com', 'staff123', origin);
  const asked = { email: 'staff@example.com', currentPassword: 'staff123' };
  assert.equal((await ask(staff, asked, origin)).status, 403);
  assert.equal((await confirm(staff, { email: asked.email, code: '123456' }, origin)).status, 403);
});
