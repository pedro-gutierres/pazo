import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createSessionToken } from '../../src/account/auth';
import worker from '../../src/index';
import { tenantAccessFixture } from '../helpers/tenant-access';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { signTestDecision } from '../helpers/workspace-create';

const workspaces = '/api/workspaces';
const settings = '/api/workspace/settings';
const operational = '/api/workspace/operational';

async function workspaceFixture(t: TestContext) {
  const { db, env, owner } = await tenantAccessFixture(t);
  const user = db.sqlite
    .prepare('SELECT id, email, name FROM users WHERE tenant_id=?')
    .get(owner.id) as { id: number; email: string; name: string };
  const token = await createSessionToken(
    { userId: user.id, tenantId: owner.id, email: user.email, name: user.name, role: 'user' },
    env.AUTH_SECRET,
  );
  const raw = (method: string, route: string, body: string) =>
    worker.fetch(
      new Request('https://pazo.test' + route, {
        method,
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
  const call = (method: string, route: string, body: unknown) =>
    raw(method, route, JSON.stringify(body));
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  const tenant = () => {
    const row = {
      ...db.sqlite
        .prepare('SELECT name, vertical, niche_template FROM tenants WHERE id=?')
        .get(owner.id),
    } as { name: string; vertical: string; niche_template: string | null };
    const addons = (
      db.sqlite
        .prepare('SELECT addon FROM business_addons WHERE tenant_id=? ORDER BY addon')
        .all(owner.id) as { addon: string }[]
    ).map((r) => r.addon);
    return { ...row, addons };
  };
  const decision = (
    overrides: Partial<Parameters<typeof signTestDecision>[1]> = {},
    secret = env.AUTH_SECRET!,
  ) => ({
    decision: signTestDecision(secret, {
      preset_id: 'agenda_services',
      niche_template: null,
      name: 'Clínica',
      team_structure: null,
      profile: {},
      options: { delivery: null, pickup: null, preorder: null },
      ...overrides,
    }),
  });
  return {
    db,
    owner,
    call,
    raw,
    tenant,
    decision,
    totalChanges: () => changes.get()?.total,
  };
}

test('Negócios indicam o campo com tipo inválido sem alterar o banco', async (t) => {
  const { call, totalChanges } = await workspaceFixture(t);
  const before = totalChanges();

  for (const [method, route, body, field] of [
    ['POST', workspaces, { decision: 123 }, 'decision'],
    // O modelo nunca vem escolhido pelo painel: só a decisão assinada das perguntas cria.
    ['POST', workspaces, { name: 'Clínica', preset_id: 'agenda_services' }, 'decision'],
    ['PATCH', settings, { name: null }, 'name'],
    ['PATCH', settings, { addons: 'crm' }, 'addons'],
    ['POST', operational, { channel: 'whatsapp', enabled: 'false' }, 'enabled'],
    ['POST', operational, { channel: 1, enabled: false }, 'channel'],
    ['POST', operational, { channel: 'whatsapp', enabled: true, reviewId: 9 }, 'reviewId'],
  ] as const) {
    const response = await call(method, route, body);
    assert.equal(response.status, 400, `${method} ${route} (${field})`);
    assert.deepEqual(await response.json(), {
      error: `Confira o campo “${field}”.`,
      code: 'INVALID_BODY',
    });
    assert.equal(totalChanges(), before, `${method} ${route} (${field})`);
  }
});

test('Negócios recusam JSON malformado, lista no lugar de objeto e corpo acima de 32 KiB', async (t) => {
  const { call, raw, totalChanges } = await workspaceFixture(t);
  const before = totalChanges();

  for (const [method, route] of [
    ['POST', workspaces],
    ['PATCH', settings],
    ['POST', operational],
  ] as const) {
    const malformed = await raw(method, route, '{"name":');
    assert.equal(malformed.status, 400, `${method} ${route} malformed`);
    assert.deepEqual(await malformed.json(), {
      error: 'Envie um corpo com JSON válido.',
      code: 'INVALID_JSON',
    });

    const list = await raw(method, route, '[]');
    assert.equal(list.status, 400, `${method} ${route} list`);
    assert.deepEqual(await list.json(), {
      error: 'O corpo da requisição tem formato inválido.',
      code: 'INVALID_BODY',
    });

    const tooLarge = await call(method, route, { extra: 'é'.repeat(16_384) });
    assert.equal(tooLarge.status, 413, `${method} ${route} too large`);
    assert.deepEqual(await tooLarge.json(), {
      error: 'Conteúdo maior que o limite permitido.',
      code: 'BODY_TOO_LARGE',
    });
    assert.equal(totalChanges(), before, `${method} ${route}`);
  }
});

test('Criação só aceita a decisão assinada, inteira e dentro do prazo', async (t) => {
  const { call, decision, totalChanges } = await workspaceFixture(t);
  const before = totalChanges();
  const valid = decision().decision;
  const [payload] = valid.split('.');
  const forgedPayload = Buffer.from(
    JSON.stringify({
      ...JSON.parse(Buffer.from(payload!, 'base64url').toString()),
      name: 'Outro',
    }),
  ).toString('base64url');
  for (const [label, body] of [
    ['assinada com outro segredo', decision({}, 'outro-segredo-qualquer-com-32-chars')],
    ['conteúdo trocado', { decision: `${forgedPayload}.${valid.split('.')[1]}` }],
    ['expirada', decision({ exp: Date.now() - 1000 })],
    ['sem assinatura', { decision: payload + 'xxxxxxxxxx' }],
  ] as const) {
    const response = await call('POST', workspaces, body);
    assert.equal(response.status, 400, label);
    assert.equal(
      ((await response.json()) as { code: string }).code,
      'CREATION_DECISION_INVALID',
      label,
    );
  }
  assert.equal(totalChanges(), before);
});

test('Negócios mantêm as regras de nome, módulos e ativação de canal', async (t) => {
  const { db, owner, call, tenant, decision, totalChanges } = await workspaceFixture(t);

  const before = totalChanges();
  for (const [method, route, body, error] of [
    [
      'POST',
      workspaces,
      decision({ name: ' X ' }),
      'O nome do negócio deve ter entre 2 e 120 caracteres.',
    ],
    [
      'POST',
      workspaces,
      decision({ name: 'Pizzaria', niche_template: 'pizzeria' }),
      'Esse tipo de negócio não combina com o que foi montado.',
    ],
    [
      'PATCH',
      settings,
      { name: 'x'.repeat(121) },
      'O nome do negócio deve ter entre 2 e 120 caracteres.',
    ],
    [
      'POST',
      operational,
      { channel: 'sms', enabled: true },
      'Informe um canal e uma ação válidos.',
    ],
    ['POST', operational, { channel: 'whatsapp' }, 'Informe um canal e uma ação válidos.'],
  ] as const) {
    const response = await call(method, route, body);
    assert.equal(response.status, 400, `${method} ${route}`);
    assert.equal(((await response.json()) as { error: string }).error, error, `${method} ${route}`);
  }
  assert.equal(totalChanges(), before);

  const renamed = await call('PATCH', settings, {
    name: ' Negócio Renomeado ',
    addons: ['crm', 'followup'],
    preset_id: 'orders_menu',
    extra: 'ignorado',
  });
  assert.equal(renamed.status, 200);
  assert.equal(tenant().name, 'Negócio Renomeado');
  assert.deepEqual(tenant().addons, ['crm', 'followup']);
  // O modelo é travado na criação: a edição ignora qualquer tentativa de trocar.
  assert.equal(tenant().vertical, 'agenda');

  connectWhatsAppFixture(db.sqlite, owner.id, { phone: '5511999990000', aiEnabled: true });
  const disabled = await call('POST', operational, { channel: 'whatsapp', enabled: false });
  assert.equal(disabled.status, 200);
  assert.deepEqual(
    {
      ...db.sqlite
        .prepare('SELECT ai_enabled FROM whatsapp_accounts WHERE tenant_id=?')
        .get(owner.id),
    },
    { ai_enabled: 0 },
  );
});
