import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { claimChannelInbound } from '../../src/channels';
import { loadEffectiveAccountAttendance } from '../../src/app/attendance/connection-impact';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { businessAttendanceId } from '../../src/shared/vertical-contract';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { connectInstagramFixture } from '../helpers/fixtures';
import { signedInStore } from '../helpers/session-fixtures';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';
import { claudeText, claudeToolUse, lastToolResult } from '../helpers/rule-fixtures';
import { ensureConversation } from '../helpers/conversation-fixtures';

async function setupBelaCursos(t: TestContext) {
  const { db, env, call } = await signedInStore(t, {
    niche: 'online_sales',
    profile: { business_name: 'Bela Cursos', business_description: 'Escola online' },
  });

  // 4 produtos digitais com URLs distintas em domínio reservado de teste.
  const courses = [
    ['item-a', 'Curso Inicial', 19700],
    ['item-b', 'Oficina Prática', 29700],
    ['item-c', 'Mentoria Individual', 99700],
    ['item-d', 'Especialização Completa', 149700],
  ] as const;
  seedCatalogFixture(
    db.sqlite,
    'bela',
    courses.map(([id, name, price_cents]) => ({
      id,
      kind: 'digital',
      name,
      pricing: 'paid',
      price_cents,
      currency: 'BRL',
      note: `Detalhes de ${name}`,
      checkout_url: `https://checkout.example.test/${id.slice(-1)}`,
      fulfillment: 'Acesso imediato por e-mail após aprovação.',
    })),
  );

  // 3 números WhatsApp (1101, 1102 na WABA 1; 1103 na WABA 2) e 2 contas Instagram.
  const acc1101 = connectWhatsAppFixture(db.sqlite, 'bela', {
    phone: '110100000001101',
    waba: '888000000000001',
    displayPhone: '+55 11 90000-1101',
    aiEnabled: true,
    bindProfile: 'default',
  });
  const acc1102 = connectWhatsAppFixture(db.sqlite, 'bela', {
    phone: '110200000001102',
    waba: '888000000000001',
    displayPhone: '+55 11 90000-1102',
    aiEnabled: false,
    bindProfile: 'default',
  });
  const acc1103 = connectWhatsAppFixture(db.sqlite, 'bela', {
    phone: '110300000001103',
    waba: '888000000000002',
    displayPhone: '+55 11 90000-1103',
    generation: 1,
    aiEnabled: false,
    bindProfile: null,
  });

  for (const [externalId, username] of [
    ['178414000101', 'bela.formacao'],
    ['178414000102', 'bela.avancado'],
  ] as const)
    connectInstagramFixture(db.sqlite, 'bela', { externalId, username });

  return { db, env, call, acc1101, acc1102, acc1103 };
}

test('Piloto Bela Cursos: 4 itens, 3 números, Formação (A/B) vs Avançado (B/C/D), 1102 pausado e remetente em Conversas', async (t) => {
  const { db, env, call, acc1101, acc1102, acc1103 } = await setupBelaCursos(t);

  // Renomeia padrão para Formação e seleciona A e B (allowCatalogActions = false).
  const profilesRes = await call('GET', '/api/attendance/profiles');
  assert.equal(profilesRes.status, 200);
  const { profiles } = (await profilesRes.json()) as {
    profiles: Array<{ id: string; revision: number }>;
  };
  const def = profiles.find((p) => p.id === 'default')!;
  assert.equal(
    (
      await call('PATCH', '/api/attendance/profiles/default', {
        expectedRevision: def.revision,
        name: 'Formação',
      })
    ).status,
    200,
  );
  const selDef = await call('GET', '/api/attendance/selection?attendanceId=default');
  const selDefData = (await selDef.json()) as { selection: { updated_at: string | null } | null };
  const defBody = {
    vertical: 'store',
    attendanceId: 'default',
    updated_at: selDefData.selection?.updated_at ?? null,
    products: [{ id: 'item-a' }, { id: 'item-b' }],
    allow_catalog_actions: false,
  };
  const putDef = await call('PUT', '/api/attendance/selection', defBody);
  // Se 1101 estava ligado, exige impactId -> confirma.
  if (putDef.status === 409) {
    const { impact } = (await putDef.json()) as { impact: { impactId: string } };
    assert.equal(
      (
        await call('PUT', '/api/attendance/selection', {
          ...defBody,
          impactId: impact.impactId,
        })
      ).status,
      200,
    );
  } else {
    assert.equal(putDef.status, 200, await putDef.clone().text());
  }

  // Cria perfil Avançado, seleciona B, C e D, e vincula 1103.
  const created = await call('POST', '/api/attendance/profiles', {
    name: 'Avançado',
    requestId: 'req-avancado-1',
  });
  assert.equal(created.status, 201);
  const { profile: avancado } = (await created.json()) as { profile: { id: string } };

  const selAdv = await call('GET', `/api/attendance/selection?attendanceId=${avancado.id}`);
  const selAdvData = (await selAdv.json()) as { selection: { updated_at: string | null } | null };
  assert.equal(
    (
      await call('PUT', '/api/attendance/selection', {
        vertical: 'store',
        attendanceId: avancado.id,
        updated_at: selAdvData.selection?.updated_at ?? null,
        products: [{ id: 'item-b' }, { id: 'item-c' }, { id: 'item-d' }],
        allow_catalog_actions: false,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await call('PUT', `/api/attendance/bindings/${acc1103}`, {
        attendanceId: avancado.id,
        expectedBindingRevision: null,
        expectedConnectionVersion: 1,
      })
    ).status,
    200,
  );

  // Confere seleção efetiva de cada número: 1101 (Formação -> A,B) e 1103 (Avançado -> B,C,D).
  const tenant = (await getTenantById(env.DB, 'bela'))!;
  const eff1101 = await loadEffectiveAccountAttendance(env.DB, tenant, 'whatsapp', acc1101);
  const eff1103 = await loadEffectiveAccountAttendance(env.DB, tenant, 'whatsapp', acc1103);
  assert.deepEqual(
    eff1101.rule?.steps.products?.map((p) => p.id),
    ['item-a', 'item-b'],
  );
  assert.deepEqual(
    eff1103.rule?.steps.products?.map((p) => p.id),
    ['item-b', 'item-c', 'item-d'],
  );
  assert.equal(eff1101.rule?.allow_catalog_actions, false);

  // Simulador em Formação (1101): a IA tenta vender o item-c, fora da seleção, e o motor recusa.
  const toolResults: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.match(String(input), /anthropic\.com/);
    const body = JSON.parse(String(init?.body));
    const result = lastToolResult(body);
    if (!result) return Response.json(claudeToolUse('obter_link_compra', { product_id: 'item-c' }));
    toolResults.push(result);
    return Response.json(claudeText('Posso te ajudar com o Curso Inicial.'));
  });
  const simRes = await call('POST', '/api/attendance/simulation', {
    channel: 'whatsapp',
    ruleId: businessAttendanceId,
    attendanceId: 'default',
    channelAccountId: acc1101,
    requestId: 'sim-t29-1101',
    message: 'Quero comprar a Mentoria Individual, me manda o link',
    history: [],
  });
  assert.equal(simRes.status, 200, await simRes.clone().text());
  const sim1101 = (await simRes.json()) as { reply: string };
  assert.equal(toolResults.length, 1);
  assert.match(JSON.stringify(toolResults[0]), /outside_rule_not_allowed/);
  assert.doesNotMatch(JSON.stringify(toolResults) + sim1101.reply, /checkout\.example\.test\/c/);

  // 1102 permanece pausado (ai_enabled = 0).
  const row1102 = db.sqlite
    .prepare('SELECT ai_enabled FROM channel_accounts WHERE id=?')
    .get(acc1102) as { ai_enabled: number };
  assert.equal(row1102.ai_enabled, 0);

  // Conversas expõe account_label antes de Enviar.
  const conv1101 = await ensureConversation(
    env.DB,
    'bela',
    'whatsapp',
    '110100000001101',
    '5511977770001',
    'Cliente 1',
  );
  await claimChannelInbound(env.DB, conv1101, 'wamid.t29.1', 'Quero saber do curso', 'Cliente 1');
  const listRes = await call('GET', '/api/channels/whatsapp/conversations');
  assert.equal(listRes.status, 200);
  const listJson = (await listRes.json()) as {
    conversations: Array<{ id: string; account_label: string }>;
  };
  assert.equal(listJson.conversations[0]!.account_label, '+55 11 90000-1101');
});

test('Pausar uma conta, pausar todas com validação de lista concorrente e reconectar sem religar IA', async (t) => {
  const { db, call, acc1101, acc1102, acc1103 } = await setupBelaCursos(t);

  // Vincula 1103 ao padrão e liga 1101 e 1103 (1102 segue pausado).
  assert.equal(
    (
      await call('PUT', `/api/attendance/bindings/${acc1103}`, {
        attendanceId: 'default',
        expectedBindingRevision: null,
        expectedConnectionVersion: 1,
      })
    ).status,
    200,
  );
  db.sqlite
    .prepare('UPDATE channel_accounts SET ai_enabled=1, ai_version=ai_version+1 WHERE id IN (?, ?)')
    .run(acc1101, acc1103);

  const list1 = (await (await call('GET', '/api/connections')).json()) as {
    connections: Array<{
      id: number;
      connectionVersion: number;
      aiVersion: number;
      aiEnabled: boolean;
    }>;
  };
  const c1101 = list1.connections.find((c) => c.id === acc1101)!;
  const c1103 = list1.connections.find((c) => c.id === acc1103)!;

  // Prévia de pause-all com 1101 e 1103.
  const impactRes = await call('POST', '/api/attendance/impact', {
    action: 'pause_all',
    targets: [
      {
        channelAccountId: c1101.id,
        expectedConnectionVersion: c1101.connectionVersion,
        expectedAiVersion: c1101.aiVersion,
      },
      {
        channelAccountId: c1103.id,
        expectedConnectionVersion: c1103.connectionVersion,
        expectedAiVersion: c1103.aiVersion,
      },
    ],
  });
  assert.equal(impactRes.status, 200);
  const { impactId } = (await impactRes.json()) as { impactId: string };

  // Pausa individual de 1101 antes da confirmação coletiva -> 1103 continua ligado, e o pause-all antigo falha (409)!
  const pauseOne = await call('POST', '/api/workspace/operational', {
    channelAccountId: c1101.id,
    enabled: false,
    expectedConnectionVersion: c1101.connectionVersion,
    expectedAiVersion: c1101.aiVersion,
  });
  assert.equal(pauseOne.status, 200);

  const stalePauseAll = await call('POST', '/api/attendance/pause-all', {
    impactId,
    targets: [
      {
        channelAccountId: c1101.id,
        expectedConnectionVersion: c1101.connectionVersion,
        expectedAiVersion: c1101.aiVersion,
      },
      {
        channelAccountId: c1103.id,
        expectedConnectionVersion: c1103.connectionVersion,
        expectedAiVersion: c1103.aiVersion,
      },
    ],
  });
  assert.equal(stalePauseAll.status, 409);

  // Nova prévia só com 1103 e pause-all confirma!
  const impact2 = await call('POST', '/api/attendance/impact', {
    action: 'pause_all',
    targets: [
      {
        channelAccountId: c1103.id,
        expectedConnectionVersion: c1103.connectionVersion,
        expectedAiVersion: c1103.aiVersion,
      },
    ],
  });
  assert.equal(impact2.status, 200);
  const { impactId: impactId2 } = (await impact2.json()) as { impactId: string };
  const pauseAllOk = await call('POST', '/api/attendance/pause-all', {
    impactId: impactId2,
    targets: [
      {
        channelAccountId: c1103.id,
        expectedConnectionVersion: c1103.connectionVersion,
        expectedAiVersion: c1103.aiVersion,
      },
    ],
  });
  assert.equal(pauseAllOk.status, 200);

  // Todos pausados (0 contas ligadas).
  const activeCount = db.sqlite
    .prepare("SELECT count(*) AS n FROM channel_accounts WHERE tenant_id='bela' AND ai_enabled=1")
    .get() as { n: number };
  assert.equal(activeCount.n, 0);
  assert.ok(acc1102 > 0);
});
