import assert from 'node:assert/strict';
import test from 'node:test';
import { AUTH_RATE_LIMITS, consumeRateLimit } from '../../src/account/rate-limit';
import { tenantAccessFixture } from '../helpers/tenant-access';

const businessProfile = '/api/business/profile';
const accountEmail = '/api/account/email';
const accountPassword = '/api/account/password';

test('Perfil indica o campo com tipo inválido e preserva os dados da conta', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  const before = changes.get()?.total;
  for (const [method, route, body, field] of [
    ['PATCH', businessProfile, { name: 'Nome novo', legal_name: 123 }, 'legal_name'],
    ['PATCH', accountEmail, { email: { address: 'nova@pazo.example' } }, 'email'],
    ['PATCH', accountEmail, { email: 'nova@pazo.example', code: 123456 }, 'code'],
    ['POST', `${accountEmail}/code`, { currentPassword: 123 }, 'currentPassword'],
    [
      'POST',
      accountPassword,
      { currentPassword: 123, newPassword: 'Senha nova' },
      'currentPassword',
    ],
    ['POST', accountPassword, { currentPassword: 'Senha atual', newPassword: 123 }, 'newPassword'],
  ] as const) {
    const response = await owner.call(method, route, body);
    assert.equal(response.status, 400, `${method} ${route} (${field})`);
    assert.deepEqual(await response.json(), {
      error: `Confira o campo “${field}”.`,
      code: 'INVALID_BODY',
    });
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(changes.get()?.total, before);
  }
});

test('Nome da conta é limpo, gravado e recusado quando vazio ou longo demais', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  const stored = () =>
    db.sqlite
      .prepare('SELECT u.name FROM users u JOIN tenants t ON t.owner_user_id=u.id WHERE t.id=?')
      .get(owner.id)?.name;
  const saved = await owner.call('PATCH', '/api/account/name', { name: '  Ana   Souza ' });
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { success: true, name: 'Ana Souza' });
  for (const name of ['', ' ', 'A', 'a'.repeat(81), undefined]) {
    const refused = await owner.call('PATCH', '/api/account/name', { name });
    assert.equal(refused.status, 400);
    assert.match(((await refused.json()) as { error: string }).error, /2 a 80 letras/);
  }
  assert.equal(stored(), 'Ana Souza');
});

test('Perfil recusa corpos acima de 32 KiB antes de escrever no banco', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  const before = changes.get()?.total;
  const oversized = { extra: 'é'.repeat(16_384) };

  for (const [method, route] of [
    ['PATCH', businessProfile],
    ['PATCH', accountEmail],
    ['POST', `${accountEmail}/code`],
    ['POST', accountPassword],
  ]) {
    const response = await owner.call(method, route, oversized);
    assert.equal(response.status, 413, `${method} ${route}`);
    assert.deepEqual(await response.json(), {
      error: 'Conteúdo maior que o limite permitido.',
      code: 'BODY_TOO_LARGE',
    });
    assert.equal(changes.get()?.total, before);
  }
});

test('Perfil do negócio atualiza os campos informados e limpa dados opcionais com null', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  const update = await owner.call('PATCH', businessProfile, {
    name: '  Clínica Aurora  ',
    legal_name: '  Aurora LTDA  ',
    contact_email: '  CONTATO@pazo.example ',
    extra: true,
  });
  assert.equal(update.status, 200);
  const read = () =>
    db.sqlite
      .prepare(`SELECT name,legal_name,contact_email,json_extract(business_profile,'$.business_name') AS business_name
        FROM tenants WHERE id=?`)
      .get(owner.id);
  assert.deepEqual(
    { ...read() },
    {
      name: 'Clínica Aurora',
      legal_name: 'Aurora LTDA',
      contact_email: 'contato@pazo.example',
      business_name: 'Clínica Aurora',
    },
  );

  const clear = await owner.call('PATCH', businessProfile, {
    legal_name: null,
    contact_email: null,
  });
  assert.equal(clear.status, 200);
  assert.deepEqual(
    { ...read() },
    {
      name: 'Clínica Aurora',
      legal_name: null,
      contact_email: null,
      business_name: 'Clínica Aurora',
    },
  );
});

test('Troca de senha preserva o bloqueio de tentativas antes de validar o corpo', async (t) => {
  const { db, env, owner } = await tenantAccessFixture(t);
  const userId = db.sqlite
    .prepare('SELECT owner_user_id FROM tenants WHERE id=?')
    .get(owner.id)?.owner_user_id;
  assert.equal(typeof userId, 'number');
  const policy = AUTH_RATE_LIMITS.PASSWORD_CHANGE_USER;
  for (let attempt = 0; attempt < policy.maxAttempts; attempt++) {
    await consumeRateLimit(env.DB, policy, String(userId));
  }

  const response = await owner.call('POST', accountPassword, {
    currentPassword: 123,
    newPassword: 'Senha nova',
  });
  assert.equal(response.status, 429);
  const { code, retryAfterSeconds } = (await response.json()) as {
    code: string;
    retryAfterSeconds: number;
  };
  assert.equal(code, 'RATE_LIMITED');
  assert.ok(retryAfterSeconds > 0);
  assert.equal(response.headers.get('retry-after'), String(retryAfterSeconds));
});
