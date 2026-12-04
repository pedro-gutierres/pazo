import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createSessionToken } from '../../src/account/auth';
import worker from '../../src/index';
import { seedRule, triageRule } from '../helpers/rule-fixtures';
import { tenantAccessFixture } from '../helpers/tenant-access';

const rules = '/api/rules';
const faq = { faq_items: [{ question: 'Qual é o prazo?', answer: 'Dois dias.' }] };

async function ruleFixture(t: TestContext) {
  const { db, env, owner } = await tenantAccessFixture(t);
  const id = await seedRule(env.DB, owner.id, triageRule);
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
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  const stored = () =>
    db.sqlite.prepare('SELECT name, updated_at FROM rules WHERE id=?').get(id) as
      | { name: string; updated_at: string }
      | undefined;
  return {
    db,
    owner,
    raw,
    route: rules + '/' + id,
    stored,
    totalChanges: () => changes.get()?.total,
  };
}

test('Regras indicam o campo com tipo inválido ou que não se aplica sem alterar o banco', async (t) => {
  const { owner, route, totalChanges } = await ruleFixture(t);
  const before = totalChanges();

  for (const [method, path, body, field] of [
    ['POST', rules, { name: 5, objective_type: 'support_triage', steps: faq }, 'name'],
    ['POST', rules, { name: 'Dúvidas', objective_type: ['support_triage'] }, 'objective_type'],
    ['POST', rules, { name: 'Dúvidas', objective_type: 'support_triage', steps: [] }, 'steps'],
    ['POST', rules, { name: 'Dúvidas', behavior: 'calmo' }, 'behavior'],
    ['POST', rules, { name: 'Dúvidas', extra: true }, 'extra'],
    ['PATCH', route, { name: 'Dúvidas', updated_at: 1 }, 'updated_at'],
    ['PATCH', route, { name: 'Dúvidas', confirmation: false }, 'confirmation'],
    ['DELETE', route, { updated_at: '2030-01-01', name: 'Dúvidas' }, 'name'],
    ['DELETE', route, { confirmation: 1 }, 'confirmation'],
  ] as const) {
    const response = await owner.call(method, path, body);
    assert.equal(response.status, 400, `${method} ${path} (${field})`);
    assert.deepEqual(await response.json(), {
      error: `Confira o campo “${field}”.`,
      code: 'INVALID_BODY',
    });
    assert.equal(totalChanges(), before, `${method} ${path} (${field})`);
  }
});

test('Regras recusam JSON malformado, lista no lugar de objeto e corpo acima do limite', async (t) => {
  const { owner, raw, route, totalChanges } = await ruleFixture(t);
  const before = totalChanges();

  for (const [method, path] of [
    ['POST', rules],
    ['PATCH', route],
    ['DELETE', route],
  ] as const) {
    const malformed = await raw(method, path, '{"name":');
    assert.equal(malformed.status, 400, `${method} ${path} malformed`);
    assert.deepEqual(await malformed.json(), {
      error: 'Envie um corpo com JSON válido.',
      code: 'INVALID_JSON',
    });

    const list = await raw(method, path, '[]');
    assert.equal(list.status, 400, `${method} ${path} list`);
    assert.deepEqual(await list.json(), {
      error: 'O corpo da requisição tem formato inválido.',
      code: 'INVALID_BODY',
    });

    const tooLarge = await owner.call(method, path, { name: 'é'.repeat(300_001) });
    assert.equal(tooLarge.status, 413, `${method} ${path} too large`);
    assert.deepEqual(await tooLarge.json(), {
      error: 'Conteúdo maior que o limite permitido.',
      code: 'BODY_TOO_LARGE',
    });
    assert.equal(totalChanges(), before, `${method} ${path}`);
  }
});

test('Regras mantêm as conferências de cada objetivo e salvam corpos válidos', async (t) => {
  const { owner, route, stored, totalChanges } = await ruleFixture(t);

  const before = totalChanges();
  for (const [method, path, body, status, error] of [
    [
      'POST',
      rules,
      { name: 'Dúvidas', objective_type: 'outro', steps: faq },
      400,
      'Escolha um objetivo válido.',
    ],
    [
      'POST',
      rules,
      { name: 'Dúvidas', objective_type: 'support_triage', steps: { ...faq, extra: 1 } },
      400,
      'Há campos que não se aplicam a esta configuração.',
    ],
    [
      'POST',
      rules,
      {
        name: 'Dúvidas',
        objective_type: 'support_triage',
        steps: faq,
        behavior: { tone: 'bravo' },
      },
      400,
      'Tom inválido.',
    ],
    [
      'PATCH',
      route,
      { name: 'Dúvidas', updated_at: 'versão antiga' },
      409,
      'A regra ou os canais mudaram. Atualize os dados antes de salvar.',
    ],
  ] as const) {
    const response = await owner.call(method, path, body);
    assert.equal(response.status, status, `${method} ${path}`);
    assert.equal(((await response.json()) as { error: string }).error, error, `${method} ${path}`);
  }
  assert.equal(totalChanges(), before);

  const created = await owner.call('POST', rules, {
    name: ' Dúvidas ',
    objective_type: 'support_triage',
    steps: faq,
    behavior: { tone: 'acolhedor' },
  });
  assert.equal(created.status, 201);
  assert.equal(((await created.json()) as { rule: { name: string } }).rule.name, 'Dúvidas');

  const renamed = await owner.call('PATCH', route, {
    name: 'Atendimento',
    updated_at: stored()!.updated_at,
  });
  assert.equal(renamed.status, 200);
  assert.equal(stored()!.name, 'Atendimento');

  const deleted = await owner.call('DELETE', route, { updated_at: stored()!.updated_at });
  assert.equal(deleted.status, 200);
  assert.equal(stored(), undefined);
});
