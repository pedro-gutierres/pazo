import assert from 'node:assert/strict';
import test from 'node:test';
import { claudeText, claudeToolUse, lastToolResult } from '../helpers/rule-fixtures';
import { api, setup } from '../helpers/account-fixtures';
import {
  baseCatalog,
  createRule,
  createWorkspace,
  mockExternal,
  runInbound,
  setChannelFunnel,
  switchAttendanceType,
} from '../helpers/attendance-fixtures';

test('Contato diz que pagou: a IA avisa sem confirmar e a venda só entra quando o Funil confirma', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Loja Pagamento',
      hours: 'Segunda a sexta, 08h às 18h',
      catalog_items: baseCatalog(),
    },
  });
  switchAttendanceType(db, ws.id, 'store');
  const rule = await createRule(env, ws.cookie, 'Venda do Guia', {
    steps: { products: [{ id: 'guia' }] },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id, allow_catalog_actions: false });

  const mock = mockExternal((body) => {
    const names = (body.tools ?? []).map((tool: any) => tool.name);
    assert.ok(names.includes('registrar_pagamento_informado'));
    assert.match(JSON.stringify(body.system), /Nunca afirme que o pagamento foi confirmado/);
    const result = lastToolResult(body);
    if (!result)
      return claudeToolUse('registrar_pagamento_informado', { product_name: 'Guia Digital' });
    assert.equal(result.ok, true);
    assert.match(result.message, /Não diga que o pagamento foi confirmado/);
    return claudeText('Obrigado! A equipe vai conferir o pagamento e te avisa.');
  });
  try {
    await runInbound(env, ws.id, 'Paguei o guia, segue o comprovante');
    await runInbound(env, ws.id, 'Já paguei, viu?');
  } finally {
    mock.restore();
  }
  assert.match(mock.whatsappMessages[0], /equipe vai conferir/);

  const list = await api(env, '/api/payments/charges', ws.cookie);
  assert.equal(list.status, 200);
  const { claims } = (await list.json()) as { claims: any[] };
  assert.deepEqual(
    claims.map((claim) => [claim.product_name, claim.value_cents]),
    [['Guia Digital', 2900]],
    'repetir "paguei" não duplica o aviso',
  );
  const sales = () =>
    db
      .prepare('SELECT value_cents,notes FROM conversation_conversions WHERE tenant_id=?1')
      .bind(ws.id)
      .all<{ value_cents: number; notes: string }>();
  assert.deepEqual((await sales()).results, []);

  const conversation = await api(
    env,
    `/api/channels/whatsapp/conversations/${claims[0].conversation_id}/messages`,
    ws.cookie,
  );
  const detail = (await conversation.json()) as any;
  assert.deepEqual(detail.crm.reported_payments, [
    { product_name: 'Guia Digital', value_cents: 2900 },
  ]);

  const confirm = await api(env, '/api/payments/charges', ws.cookie, {
    id: claims[0].id,
    confirm: true,
    value: 29,
  });
  assert.equal(confirm.status, 200);
  assert.equal(((await confirm.json()) as any).sale, true);
  assert.deepEqual(
    (await sales()).results.map((row) => ({ ...row })),
    [{ value_cents: 2900, notes: 'Guia Digital' }],
  );
  const stage = await db
    .prepare('SELECT s.kind FROM crm_effective_stages s WHERE s.conversation_id=?1')
    .bind(claims[0].conversation_id)
    .first<{ kind: string }>();
  assert.equal(stage?.kind, 'won');

  const again = await api(env, '/api/payments/charges', ws.cookie, {
    id: claims[0].id,
    confirm: true,
  });
  assert.equal(again.status, 409);
  assert.equal((await sales()).results.length, 1);
});
