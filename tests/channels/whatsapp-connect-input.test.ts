import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createSessionToken } from '../../src/account/auth';
import worker from '../../src/index';
import { tenantAccessFixture } from '../helpers/tenant-access';

const signup = '/api/channels/whatsapp/embedded-signup';
const pin = '/api/channels/whatsapp/registration-pin';

async function connectFixture(t: TestContext) {
  const { db, env, owner } = await tenantAccessFixture(t);
  const user = db.sqlite
    .prepare('SELECT id, email, name FROM users WHERE tenant_id=?')
    .get(owner.id) as { id: number; email: string; name: string };
  const token = await createSessionToken(
    { userId: user.id, tenantId: owner.id, email: user.email, name: user.name, role: 'user' },
    env.AUTH_SECRET,
  );
  const send = (route: string, body: string) =>
    worker.fetch(
      new Request('https://pazo.test' + route, {
        method: 'POST',
        body,
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: 'auth_session=' + token,
          'Content-Type': 'application/json',
          'X-Workspace-Id': owner.id,
        },
      }),
      env,
    );
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  return { send, totalChanges: () => changes.get()?.total };
}

test('Conexão do WhatsApp indica o campo com tipo inválido, sem cache e sem alterar o banco', async (t) => {
  const { send, totalChanges } = await connectFixture(t);
  const before = totalChanges();

  for (const [route, body, field] of [
    [signup, { attempt_id: 7 }, 'attempt_id'],
    [signup, { attempt_id: 'a', code: ['x'] }, 'code'],
    [signup, { attempt_id: 'a', messaging_account_ids: [123] }, 'messaging_account_ids.0'],
    [signup, { attempt_id: 'a', is_on_biz_app: 'false' }, 'is_on_biz_app'],
    [pin, { currentPassword: 123456 }, 'currentPassword'],
  ] as const) {
    const response = await send(route, JSON.stringify(body));
    assert.equal(response.status, 400, `${route} (${field})`);
    assert.equal(response.headers.get('cache-control'), 'no-store', `${route} (${field})`);
    assert.deepEqual(await response.json(), {
      error: `Confira o campo “${field}”.`,
      code: 'INVALID_BODY',
    });
  }
  assert.equal(totalChanges(), before);
});

test('Conexão do WhatsApp recusa JSON malformado, lista e corpo acima de 16 KiB', async (t) => {
  const { send, totalChanges } = await connectFixture(t);
  const before = totalChanges();

  for (const route of [signup, pin]) {
    for (const [body, status, expected] of [
      ['{"code":', 400, { error: 'Envie um corpo com JSON válido.', code: 'INVALID_JSON' }],
      ['[]', 400, { error: 'O corpo da requisição tem formato inválido.', code: 'INVALID_BODY' }],
      [
        JSON.stringify({ code: 'é'.repeat(8_192) }),
        413,
        { error: 'Conteúdo maior que o limite permitido.', code: 'BODY_TOO_LARGE' },
      ],
    ] as const) {
      const response = await send(route, body);
      assert.equal(response.status, status, `${route} ${body.slice(0, 10)}`);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await response.json(), expected);
    }
  }
  assert.equal(totalChanges(), before);
});

test('Conexão do WhatsApp mantém os códigos de erro do fluxo com a Meta', async (t) => {
  const { send } = await connectFixture(t);

  for (const body of [{}, { attempt_id: 'tentativa-inexistente', extra: true }]) {
    const response = await send(signup, JSON.stringify(body));
    assert.equal(response.status, 409);
    const data = (await response.json()) as { error: string; code: string };
    assert.deepEqual(
      [data.error, data.code],
      ['Abra a janela da Meta para iniciar uma nova conexão.', 'SIGNUP_EXPIRED'],
    );
  }

  const response = await send(pin, JSON.stringify({ currentPassword: 'secret123' }));
  assert.equal(response.status, 404);
  assert.equal(((await response.json()) as { code: string }).code, 'PIN_NOT_FOUND');
});
