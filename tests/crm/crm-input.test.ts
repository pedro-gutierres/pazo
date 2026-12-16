import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createSessionToken } from '../../src/account/auth';
import { crmStages } from '../../src/crm';
import { recordInformedCharge } from '../../src/payments';
import worker from '../../src/index';
import { tenantAccessFixture } from '../helpers/tenant-access';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { ensureConversation } from '../helpers/conversation-fixtures';

const stagesRoute = '/api/workspace/crm/stages';
const reasonsRoute = '/api/workspace/crm/lost-reasons';
const claimsRoute = '/api/payments/charges';
const followupRoute = '/api/workspace/followup/config';

const step = {
  enabled: true,
  delay_minutes: 120,
  window_mode: 'within_24h',
  message_mode: 'fixed',
  message_body: 'Oi {{nome}}, posso ajudar?',
  template_name: null,
  template_language: null,
  template_params: [],
  active_hours_start: '09:00',
  active_hours_end: '18:00',
  active_days: [1, 2, 3, 4, 5],
  allowed_stage_ids: [],
};

async function crmFixture(t: TestContext) {
  const { db, env, owner } = await tenantAccessFixture(t);
  db.sqlite
    .prepare(
      `INSERT OR IGNORE INTO business_addons(tenant_id,addon) VALUES(?,'crm'),(?,'followup')`,
    )
    .run(owner.id, owner.id);
  connectWhatsAppFixture(db.sqlite, owner.id, { phone: '100200300' });
  const conversation = await ensureConversation(
    env.DB,
    owner.id,
    'whatsapp',
    '100200300',
    '5511999990000',
  );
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
  return {
    db,
    env,
    owner,
    raw,
    conversationId: conversation.id,
    cardRoute: `/api/channels/whatsapp/conversations/${conversation.id}/crm`,
    totalChanges: () => changes.get()?.total,
  };
}

test('Funil e Follow-up indicam o campo com tipo inválido sem alterar o banco', async (t) => {
  const { owner, cardRoute, totalChanges } = await crmFixture(t);
  const before = totalChanges();

  for (const [method, route, body, field] of [
    ['PUT', stagesRoute, { revision: 1 }, 'revision'],
    [
      'PUT',
      stagesRoute,
      { stages: [{ name: 'Novo', is_default_initial: 'sim' }] },
      'stages.0.is_default_initial',
    ],
    ['PUT', stagesRoute, { target_stage_ids: [] }, 'target_stage_ids'],
    ['PUT', stagesRoute, { target_stage_ids: { velho: 5 } }, 'target_stage_ids.velho'],
    ['PUT', reasonsRoute, { lost_reasons: 'Preço' }, 'lost_reasons'],
    ['PUT', reasonsRoute, { lost_reasons: ['Preço', 3] }, 'lost_reasons.1'],
    ['POST', claimsRoute, { id: 'pagamento', confirm: 'sim' }, 'confirm'],
    ['POST', claimsRoute, { id: 'pagamento', confirm: true, value: '15' }, 'value'],
    ['PATCH', cardRoute, { tags: 'vip' }, 'tags'],
    ['PATCH', cardRoute, { deal_value_cents: '1000' }, 'deal_value_cents'],
    ['PATCH', cardRoute, { record_sale: 'true' }, 'record_sale'],
    ['PATCH', cardRoute, { followup_paused: 1 }, 'followup_paused'],
    ['PUT', followupRoute, { steps: {} }, 'steps'],
    ['PUT', followupRoute, { steps: [{ ...step, delay_minutes: '120' }] }, 'steps.0.delay_minutes'],
    ['PUT', followupRoute, { steps: [{ ...step, active_days: ['1'] }] }, 'steps.0.active_days.0'],
    [
      'PUT',
      followupRoute,
      { steps: [{ ...step, template_params: [{ position: '1' }] }] },
      'steps.0.template_params.0.position',
    ],
  ] as const) {
    const response = await owner.call(method, route, body);
    assert.equal(response.status, 400, `${method} ${route} (${field})`);
    assert.deepEqual(await response.json(), {
      error: `Confira o campo “${field}”.`,
      code: 'INVALID_BODY',
    });
    assert.equal(totalChanges(), before, `${method} ${route} (${field})`);
  }
});

test('Funil e Follow-up recusam JSON malformado, lista no lugar de objeto e corpo acima do limite', async (t) => {
  const { owner, raw, cardRoute, totalChanges } = await crmFixture(t);
  const before = totalChanges();

  for (const [method, route, limit] of [
    ['PUT', stagesRoute, 32],
    ['PUT', reasonsRoute, 32],
    ['POST', claimsRoute, 32],
    ['PATCH', cardRoute, 32],
    ['PUT', followupRoute, 64],
  ] as const) {
    const malformed = await raw(method, route, '{"stages":');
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

    const tooLarge = await owner.call(method, route, { extra: 'é'.repeat(limit * 512) });
    assert.equal(tooLarge.status, 413, `${method} ${route} too large`);
    assert.deepEqual(await tooLarge.json(), {
      error: 'Conteúdo maior que o limite permitido.',
      code: 'BODY_TOO_LARGE',
    });
    assert.equal(totalChanges(), before, `${method} ${route}`);
  }
});

test('Funil e Follow-up mantêm as regras de cada operação e salvam corpos válidos', async (t) => {
  const { db, env, owner, cardRoute, conversationId, totalChanges } = await crmFixture(t);
  const stages = await crmStages(env.DB, owner.id);
  const open = stages.find((stage) => stage.kind === 'open' && !stage.is_default_initial)!;
  const lost = stages.find((stage) => stage.kind === 'lost')!;

  const before = totalChanges();
  for (const [method, route, body, error] of [
    ['PUT', stagesRoute, { stages: [] }, 'Informe entre 3 e 30 estágios e a revisão do funil.'],
    ['PUT', reasonsRoute, { lost_reasons: ['Preço', 'preço'] }, 'Remova os motivos repetidos.'],
    ['POST', claimsRoute, { id: 'pagamento' }, 'Confirmação inválida.'],
    ['PATCH', cardRoute, { tags: ['ok', '!!'] }, 'Tag inválida.'],
    [
      'PATCH',
      cardRoute,
      { stage_id: lost.id, lost_reason: 'Inventado' },
      'Selecione um motivo de perda.',
    ],
    [
      'PUT',
      followupRoute,
      { steps: Array(6).fill(step) },
      'Informe até cinco passos de follow-up.',
    ],
    [
      'PUT',
      followupRoute,
      { steps: [{ ...step, active_hours_start: '18:00', active_hours_end: '09:00' }] },
      'O horário final precisa ser posterior ao inicial, no mesmo dia.',
    ],
    [
      'PUT',
      followupRoute,
      { steps: [{ ...step, message_body: 'Oi {{cidade}}' }] },
      'Use apenas {{nome}} e {{negocio}}.',
    ],
  ] as const) {
    const response = await owner.call(method, route, body);
    assert.equal(response.status, 400, `${method} ${route}`);
    assert.equal(((await response.json()) as { error: string }).error, error, `${method} ${route}`);
  }
  assert.equal(totalChanges(), before);

  const card = await owner.call('PATCH', cardRoute, {
    stage_id: open.id,
    deal_value_cents: 25_000,
    tags: [' VIP ', 'vip'],
    extra: 'ignorado',
  });
  assert.equal(card.status, 200);
  assert.deepEqual(
    {
      ...db.sqlite
        .prepare('SELECT crm_stage_id, deal_value_cents FROM conversations WHERE id=?')
        .get(conversationId),
    },
    { crm_stage_id: open.id, deal_value_cents: 25_000 },
  );

  const reasons = await owner.call('PUT', reasonsRoute, { lost_reasons: [' Preço ', 'Prazo'] });
  assert.equal(reasons.status, 200);
  assert.deepEqual(await reasons.json(), { lost_reasons: ['Preço', 'Prazo'] });

  const saved = await owner.call('PUT', followupRoute, {
    steps: [{ ...step, position: 0, extra: true }],
  });
  assert.equal(saved.status, 200);
  const { steps } = (await saved.json()) as { steps: { delay_minutes: number }[] };
  assert.deepEqual(
    steps.map((item) => item.delay_minutes),
    [120],
  );

  await recordInformedCharge(env.DB, {
    tenantId: owner.id,
    conversationId,
    subjectId: 'guia',
    subjectName: 'Guia',
    amountCents: 1500,
  });
  const claim = db.sqlite.prepare('SELECT id FROM charges WHERE tenant_id=?').get(owner.id) as {
    id: string;
  };
  const resolved = await owner.call('POST', claimsRoute, {
    id: claim.id,
    confirm: false,
    value: null,
  });
  assert.equal(resolved.status, 200);
});
