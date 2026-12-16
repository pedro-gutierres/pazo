import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createSessionToken } from '../../src/account/auth';
import worker from '../../src/index';
import { tenantAccessFixture } from '../helpers/tenant-access';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { ensureConversation } from '../helpers/conversation-fixtures';

const tracking = '/api/workspace/tracking';
const hooks = '/api/workspace/webhooks';
const capiTest = '/api/workspace/tracking/capi-test';

async function trackingFixture(t: TestContext) {
  const { db, env, owner } = await tenantAccessFixture(t);
  env.TOKEN_ENCRYPTION_KEY = 'token-key-for-tracking-input-tests';
  db.sqlite
    .prepare(`INSERT OR IGNORE INTO business_addons(tenant_id,addon) VALUES(?,'tracking')`)
    .run(owner.id);
  db.sqlite
    .prepare(
      `INSERT INTO workspace_webhooks(id,tenant_id,name,url,events_json,active)
       VALUES('hook-1',?,'CRM','https://crm.example.com/pazo','["lead.created"]',1)`,
    )
    .run(owner.id);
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
  const raw = (method: string, route: string, body: string, headers: HeadersInit = {}) =>
    worker.fetch(
      new Request('https://pazo.test' + route, {
        method,
        body,
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: 'auth_session=' + token,
          'Content-Type': 'application/json',
          'X-Workspace-Id': owner.id,
          ...headers,
        },
      }),
      env,
    );
  const call = (method: string, route: string, body: unknown, headers?: HeadersInit) =>
    raw(method, route, JSON.stringify(body), headers);
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  return {
    db,
    call,
    raw,
    conversion: `/api/channels/whatsapp/conversations/${conversation.id}/conversion`,
    conversationId: conversation.id,
    totalChanges: () => changes.get()?.total,
  };
}

test('Rastreamento indica o campo com tipo inválido sem alterar o banco', async (t) => {
  const { call, conversion, totalChanges } = await trackingFixture(t);
  const before = totalChanges();

  for (const [method, route, body, field] of [
    ['PATCH', tracking, { meta_whatsapp_enabled: 'true' }, 'meta_whatsapp_enabled'],
    ['PATCH', tracking, { custom_pixel: { dataset_id: 123 } }, 'custom_pixel.dataset_id'],
    ['PATCH', tracking, { custom_pixel: { dataset_id: '1', token: null } }, 'custom_pixel.token'],
    ['PATCH', tracking, { capi_events: { purchase_manual: 'sim' } }, 'capi_events.purchase_manual'],
    ['PATCH', tracking, { capi_events: { desconhecido: true } }, 'capi_events.desconhecido'],
    ['PATCH', tracking, { text_rules: 'regra' }, 'text_rules'],
    ['PATCH', tracking, { text_rules: [{ id: 1 }] }, 'text_rules.0.id'],
    ['POST', hooks, { name: 'CRM', url: 42 }, 'url'],
    ['PATCH', hooks + '/hook-1', { events: 'lead.created' }, 'events'],
    ['PATCH', hooks + '/hook-1', { active: 1 }, 'active'],
    ['PATCH', hooks + '/hook-1', { secret: 99 }, 'secret'],
    ['POST', capiTest, { conversation_id: 'c1', test_code: 'TEST' }, 'channel'],
    ['POST', capiTest, { channel: 'whatsapp', conversation_id: 7 }, 'conversation_id'],
    ['POST', capiTest, { channel: 'whatsapp', conversation_id: 'c1', test_code: 7 }, 'test_code'],
    ['POST', conversion, { value: '25' }, 'value'],
    ['POST', conversion, { value: 25, notes: 3 }, 'notes'],
    ['POST', conversion, { value: 25, expected_count: '1' }, 'expected_count'],
  ] as const) {
    const response = await call(method, route, body, { 'Idempotency-Key': 'venda-1' });
    assert.equal(response.status, 400, `${method} ${route} (${field})`);
    assert.deepEqual(await response.json(), {
      error: `Confira o campo “${field}”.`,
      code: 'INVALID_BODY',
    });
    assert.equal(totalChanges(), before, `${method} ${route} (${field})`);
  }
});

test('Rastreamento recusa JSON malformado, lista no lugar de objeto e corpo acima do limite', async (t) => {
  const { call, raw, conversion, totalChanges } = await trackingFixture(t);
  const before = totalChanges();

  for (const [method, route, limit] of [
    ['PATCH', tracking, 64],
    ['POST', hooks, 64],
    ['PATCH', hooks + '/hook-1', 64],
    ['POST', capiTest, 64],
    ['POST', conversion, 32],
  ] as const) {
    const malformed = await raw(method, route, '{"value":');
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

    const tooLarge = await call(method, route, { extra: 'é'.repeat(limit * 512) });
    assert.equal(tooLarge.status, 413, `${method} ${route} too large`);
    assert.deepEqual(await tooLarge.json(), {
      error: 'Conteúdo maior que o limite permitido.',
      code: 'BODY_TOO_LARGE',
    });
    assert.equal(totalChanges(), before, `${method} ${route}`);
  }
});

test('Rastreamento mantém as regras de cada campo e as atualizações parciais', async (t) => {
  const { db, call, conversion, totalChanges } = await trackingFixture(t);

  const before = totalChanges();
  for (const [method, route, body, error] of [
    [
      'PATCH',
      tracking,
      { custom_pixel: { dataset_id: 'abc', token: 'chave' } },
      'Número do pixel deve conter somente números.',
    ],
    [
      'PATCH',
      tracking,
      { custom_pixel: { dataset_id: '123' } },
      'Cole a chave de acesso desse pixel.',
    ],
    [
      'PATCH',
      tracking,
      {
        text_rules: Array.from({ length: 31 }, (_, n) => ({
          id: 'r' + n,
          matchText: 'Frase ' + n,
          sourceLabel: 'Origem',
          campaignLabel: 'Campanha',
        })),
      },
      'Informe até 30 regras de rastreamento.',
    ],
    [
      'PATCH',
      tracking,
      {
        text_rules: [
          { id: 'r1', matchText: ' ', sourceLabel: 'Origem', campaignLabel: 'Campanha' },
        ],
      },
      'Frase da regra inválido.',
    ],
    [
      'PATCH',
      hooks + '/hook-1',
      { events: ['evento.falso'] },
      'Selecione pelo menos um evento válido.',
    ],
    ['POST', capiTest, { channel: 'sms', conversation_id: 'c1' }, 'Canal inválido.'],
    [
      'POST',
      capiTest,
      { channel: 'whatsapp', conversation_id: 'c1' },
      'Cole o código de teste da Meta.',
    ],
    [
      'POST',
      conversion,
      { value: 25.001 },
      'Informe um valor positivo em reais com até duas casas decimais.',
    ],
    [
      'POST',
      conversion,
      { value: 25, notes: 'x'.repeat(1001) },
      'A observação deve ter até 1.000 caracteres.',
    ],
    ['POST', conversion, { value: 25, expected_count: -1 }, 'Contagem de vendas inválida.'],
  ] as const) {
    const response = await call(method, route, body, { 'Idempotency-Key': 'venda-1' });
    assert.equal(response.status, 400, `${method} ${route}`);
    assert.equal(((await response.json()) as { error: string }).error, error, `${method} ${route}`);
  }
  assert.equal(totalChanges(), before);

  const missing = await call('PATCH', tracking, {
    meta_instagram_enabled: false,
    capi_events: { purchase_manual: false },
  });
  assert.equal(missing.status, 409);
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT json_extract(capi_events_json,'$.purchase_manual') AS active FROM workspace_tracking_configs WHERE tenant_id=(SELECT tenant_id FROM workspace_webhooks WHERE id='hook-1')",
      )
      .get()?.active,
    1,
  );
  db.sqlite.exec(`INSERT INTO channel_accounts(tenant_id,channel,external_account_id)
    SELECT tenant_id,'instagram','321' FROM workspace_webhooks WHERE id='hook-1'`);
  const saved = await call('PATCH', tracking, {
    meta_instagram_enabled: false,
    capi_events: { purchase_manual: false },
    text_rules: [
      { id: 'r1', matchText: ' CÓDIGO 42 ', sourceLabel: 'Busca', campaignLabel: 'Maio', extra: 1 },
    ],
    extra: true,
  });
  assert.equal(saved.status, 200);
  const state = (await saved.json()) as {
    channels: Record<string, { enabled: boolean; status: string }>;
    custom_pixel: unknown;
    capi_events: Record<string, boolean>;
    text_rules: unknown;
  };
  assert.deepEqual(state.channels.instagram, { enabled: false, status: 'off' });
  assert.equal(state.channels.whatsapp.enabled, true);
  assert.equal(state.custom_pixel, null);
  assert.equal(state.capi_events.purchase_manual, false);
  assert.equal(state.capi_events.lead_on_ad_message, true);
  assert.deepEqual(state.text_rules, [
    { id: 'r1', matchText: 'CÓDIGO 42', sourceLabel: 'Busca', campaignLabel: 'Maio' },
  ]);

  const cleared = await call('PATCH', tracking, { custom_pixel: null });
  assert.equal(cleared.status, 200);
  assert.equal(((await cleared.json()) as { custom_pixel: null }).custom_pixel, null);

  const paused = await call('PATCH', hooks + '/hook-1', { active: false });
  assert.equal(paused.status, 200);
  assert.deepEqual(
    {
      ...db.sqlite.prepare('SELECT name, active FROM workspace_webhooks WHERE id=?').get('hook-1'),
    },
    { name: 'CRM', active: 0 },
  );

  const sale = await call(
    'POST',
    conversion,
    { value: 25.5, notes: null },
    {
      'Idempotency-Key': 'venda-1',
    },
  );
  assert.equal(sale.status, 201);
  const { conversion: recorded } = (await sale.json()) as {
    conversion: { value_cents: number; notes: string };
  };
  assert.equal(recorded.value_cents, 2550);
  assert.equal(recorded.notes, '');
});
