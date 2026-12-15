import assert from 'node:assert/strict';
import test from 'node:test';
import { attendanceBehavior } from '../../src/attendance';
import {
  buildAttendanceTools,
  executeCatalogLookup,
  executeGetCheckoutLink,
} from '../../src/attendance/engine/tools';
import { buildCatalogSection } from '../../src/attendance/prompt/prompt-catalog';
import type { AttendanceSettings } from '../../src/attendance/profiles/attendance-settings-contract';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { runAttendanceEngine } from '../../src/attendance/engine/engine';
import { tenantNichePack } from '../../src/attendance/prompt';
import { listCatalogItems } from '../../src/catalog/catalog-repo';
import { parseWorkspaceModules, tenantConfig } from '../../src/account';
import worker from '../../src/index';
import type { AttendanceDefinition } from '../../src/rules';
import type { CatalogItem, Env } from '../../src/shared/types';
import { tenantAccessFixture } from '../helpers/tenant-access';

test('T14: precedência de comportamento entre regra e preferência geral, e zero explícito nunca vira padrão', () => {
  const ruleBehavior = {
    tone: 'tecnico' as const,
    response_delay_seconds: 45,
    split_messages: true,
  };
  const generalSettings: AttendanceSettings = {
    updated_at: '2030-01-01T00:00:00.000Z',
    behavior: {
      tone: 'acolhedor',
      response_delay_seconds: 0,
      split_messages: false,
    },
    faq_items: [],
    objections: [],
    escalation: undefined,
  };

  // Preferência geral definida prevalece sobre regra; zero e false explícitos valem
  const resolved = attendanceBehavior(generalSettings, ruleBehavior);
  assert.equal(resolved.tone, 'acolhedor');
  assert.equal(resolved.response_delay_seconds, 0, 'zero explícito nunca vira 45 ou 90');
  assert.equal(resolved.split_messages, false, 'false explícito nunca vira true');

  // Quando preferência geral omite campo, herda o valor da regra
  const partialSettings: AttendanceSettings = {
    updated_at: '2030-01-01T00:00:00.000Z',
    behavior: {
      response_delay_seconds: 0,
    },
    faq_items: [],
    objections: [],
    escalation: undefined,
  };
  const inherited = attendanceBehavior(partialSettings, ruleBehavior);
  assert.equal(inherited.tone, 'tecnico', 'ausente nas preferências gerais herda da regra');
  assert.equal(inherited.response_delay_seconds, 0);

  // Override explícito (usado por perfil no lote 07) prevalece sobre geral e regra
  const overridden = attendanceBehavior(generalSettings, ruleBehavior, {
    tone: 'sofisticado',
    response_delay_seconds: 15,
  });
  assert.equal(overridden.tone, 'sofisticado');
  assert.equal(overridden.response_delay_seconds, 15);
});

test('T15: Infoprodutor cria loja digital por link, valida link ausente/inválido/inativo/correto e envio de link não gera venda', async (t) => {
  const fixture = await tenantAccessFixture(t);
  fixture.db.sqlite.prepare('UPDATE tenants SET active=0 WHERE id=?').run(fixture.owner.id);

  // 1. Criar negócio Infoprodutor via criação curta
  const createRes = await fixture.owner.call('POST', '/api/workspaces', {
    niche: 'infoproduct',
    name: 'Bela Cursos',
    answers: {},
    requestId: crypto.randomUUID(),
  });
  assert.equal(createRes.status, 201, await createRes.clone().text());
  const { workspace } = (await createRes.json()) as {
    workspace: { id: string; preset_id: string };
  };
  assert.equal(workspace.preset_id, 'link_sales');

  const userRow = fixture.db.sqlite
    .prepare(
      'SELECT id, email, name FROM users WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?)',
    )
    .get(workspace.id) as { id: number; email: string; name: string };
  const { createSessionToken } = await import('../../src/account/auth');
  const token = await createSessionToken(
    {
      userId: userRow.id,
      tenantId: workspace.id,
      email: userRow.email,
      name: userRow.name,
      role: 'user',
    },
    fixture.env.AUTH_SECRET,
  );
  const callInfo = (method: string, route: string, body?: object) =>
    worker.fetch(
      new Request(`https://pazo.test${route}`, {
        method,
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: `auth_session=${token}`,
          'X-Workspace-Id': workspace.id,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
      fixture.env,
    );

  // 2. Link com protocolo inválido (javascript:) é rejeitado pelo servidor
  const cat1 = (await (await callInfo('GET', '/api/catalog')).json()) as { revision: string };
  const badUrl = await callInfo('POST', '/api/catalog', {
    page: 'products',
    kind: 'digital',
    name: 'Curso Inválido',
    pricing: 'paid',
    price: '197,00',
    currency: 'BRL',
    checkout_url: 'javascript:alert(1)',
    fulfillment: 'Acesso por e-mail.',
    revision: cat1.revision,
  });
  assert.equal(badUrl.status, 400);

  // 3. Produto sem link (confirm_incomplete: true) fica inelegível e nunca libera venda
  const noLinkRes = await callInfo('POST', '/api/catalog', {
    page: 'products',
    kind: 'digital',
    name: 'Curso Sem Link',
    pricing: 'paid',
    price: '197,00',
    currency: 'BRL',
    fulfillment: 'Acesso por e-mail.',
    confirm_incomplete: true,
    revision: cat1.revision,
  });
  assert.equal(noLinkRes.status, 201, await noLinkRes.clone().text());
  const noLink = (await noLinkRes.json()) as {
    item: { id: string; eligible: boolean };
    revision: string;
  };
  assert.equal(noLink.item.eligible, false);

  // 4. Produto inativo (checked: false) mesmo com link válido nunca é vendido
  const inactiveRes = await callInfo('POST', '/api/catalog', {
    page: 'products',
    kind: 'digital',
    name: 'Curso Inativo',
    note: 'Turma encerrada.',
    pricing: 'paid',
    price: '297,00',
    currency: 'BRL',
    checkout_url: 'https://pay.example.test/curso-inativo',
    fulfillment: 'Acesso por e-mail.',
    checked: false,
    revision: noLink.revision,
  });
  assert.equal(inactiveRes.status, 201, await inactiveRes.clone().text());
  const inactive = (await inactiveRes.json()) as { item: { id: string }; revision: string };

  // 5. Produto elegível com link válido
  const validRes = await callInfo('POST', '/api/catalog', {
    page: 'products',
    kind: 'digital',
    name: 'A Curso inicial',
    note: 'Aulas gravadas + apostila em PDF.',
    pricing: 'paid',
    price: '197,00',
    currency: 'BRL',
    checkout_url: 'https://pay.example.test/curso-inicial',
    fulfillment: 'Acesso imediato por e-mail após aprovação.',
    revision: inactive.revision,
  });
  assert.equal(validRes.status, 201, await validRes.clone().text());
  const valid = (await validRes.json()) as { item: { id: string; eligible: boolean } };
  assert.equal(valid.item.eligible, true);

  const tenant = (await getTenantById(fixture.env.DB, workspace.id))!;
  const catalog = await listCatalogItems(fixture.env.DB, workspace.id);
  const rule: AttendanceDefinition = {
    steps: { products: [{ id: valid.item.id }] },
    behavior: { price_strategy: 'direto' },
  };

  // Ferramenta obter_link_compra recusa sem link, recusa inativo e entrega SOMENTE o link autorizado
  assert.equal(
    executeGetCheckoutLink(catalog, rule, true, { product_id: noLink.item.id }).ok,
    false,
    'produto sem link não pode ser vendido',
  );
  assert.equal(
    executeGetCheckoutLink(catalog, rule, true, { product_id: inactive.item.id }).ok,
    false,
    'produto inativo não pode ser vendido',
  );
  const goodLink = executeGetCheckoutLink(catalog, rule, false, { product_id: valid.item.id });
  assert.equal(goodLink.ok, true);
  if (goodLink.ok && goodLink.mode === 'checkout_link') {
    assert.equal(goodLink.checkout_url, 'https://pay.example.test/curso-inicial');
  }

  // Motor com dublê: envia o link oficial, não inventa garantia e não grava conversão/venda
  const original = globalThis.fetch;
  let call = 0;
  let capturedSystem = '';
  globalThis.fetch = (async (_url, init) => {
    call += 1;
    const body = JSON.parse(String(init?.body ?? '{}'));
    if (call === 1) {
      capturedSystem = (body.system as Array<{ text: string }>).map((b) => b.text).join('\n');
      return Response.json({
        stop_reason: 'tool_use',
        content: [
          {
            type: 'tool_use',
            id: 'lnk1',
            name: 'obter_link_compra',
            input: { product_id: valid.item.id },
          },
        ],
      });
    }
    return Response.json({
      stop_reason: 'end_turn',
      content: [
        {
          type: 'text',
          text: 'O Curso inicial inclui aulas gravadas e apostila em PDF por R$ 197,00. Segue o link oficial: https://pay.example.test/curso-inicial',
        },
      ],
    });
  }) as typeof fetch;
  try {
    const result = await runAttendanceEngine({
      env: { ...fixture.env, ANTHROPIC_API_KEY: 'test-key', CLAUDE_MODEL: 'mock' } as Env,
      tenantId: workspace.id,
      mode: 'simulation',
      channel: 'whatsapp',
      config: tenantConfig(tenant),
      catalog,
      rule,
      modules: parseWorkspaceModules(tenant),
      allowCatalogActions: false,
      canBookCatalog: false,
      nichePack: tenantNichePack(tenant),
      history: [{ role: 'user', content: 'O que está incluído e como faço para comprar?' }],
      runtime: {
        proposeMeeting: async () => ({ ok: false, message: '' }),
        bookAppointment: async () => ({ ok: false, message: '' }),
        confirmAppointment: async () => ({ ok: false, message: '' }),
      },
    });
    assert.match(result.reply, /https:\/\/pay\.example\.test\/curso-inicial/);
    assert.match(capturedSystem, /Nunca invente garantia/);
    assert.match(capturedSystem, /Enviar o link de compra não confirma pagamento/);

    // Enviar link não registra conversão nem cobrança
    const convCount = fixture.db.sqlite
      .prepare('SELECT count(*) AS n FROM conversation_conversions WHERE tenant_id=?')
      .get(workspace.id) as { n: number };
    assert.equal(convCount.n, 0, 'enviar link nunca registra venda');
  } finally {
    globalThis.fetch = original;
  }
});

test('T16: produto fora da seleção permanece informativo mas bloqueia link com permissão desligada; ligada libera ativo e recusa inativo', () => {
  const catalog: CatalogItem[] = [
    {
      id: 'prod-a',
      kind: 'digital',
      name: 'A Curso inicial',
      note: 'Curso base',
      pricing: 'paid',
      price: '197.00',
      price_cents: 19700,
      currency: 'BRL',
      checkout_url: 'https://pay.example.test/a',
      fulfillment: 'Acesso por e-mail',
      checked: true,
    },
    {
      id: 'prod-c',
      kind: 'digital',
      name: 'C Mentoria',
      note: 'Mentoria avançada em grupo',
      pricing: 'paid',
      price: '997.00',
      price_cents: 99700,
      currency: 'BRL',
      checkout_url: 'https://pay.example.test/c',
      fulfillment: 'Encontros ao vivo semanais',
      checked: true,
    },
    {
      id: 'prod-inativo',
      kind: 'digital',
      name: 'D Especialização',
      note: 'Turma encerrada',
      pricing: 'paid',
      price: '1497.00',
      price_cents: 149700,
      currency: 'BRL',
      checkout_url: 'https://pay.example.test/d',
      fulfillment: 'Portal do aluno',
      checked: false,
    },
  ];
  const rule: AttendanceDefinition = {
    steps: { products: [{ id: 'prod-a' }] },
    behavior: { price_strategy: 'direto' },
  };

  // 1. Prompt informativo inclui produto fora da regra SEM expor seu link de checkout
  const promptLines = buildCatalogSection(
    catalog,
    { rule, allowCatalogActions: false },
    false,
    false,
  ).join('\n');
  assert.match(promptLines, /A Curso inicial.*https:\/\/pay\.example\.test\/a/);
  assert.match(promptLines, /C Mentoria/);
  assert.doesNotMatch(
    promptLines,
    /https:\/\/pay\.example\.test\/c/,
    'link de produto fora da seleção nunca aparece no contexto informativo',
  );

  // 2. Com permissão extra DESLIGADA: consultar_catalogo responde info, mas obter_link_compra recusa C
  const infoLookup = executeCatalogLookup(catalog, rule, false, { query: 'Mentoria' });
  assert.equal(infoLookup.ok, true);
  assert.equal(infoLookup.found, 1);
  assert.equal(infoLookup.items[0]?.name, 'C Mentoria');
  assert.equal(infoLookup.items[0]?.can_act, false);
  assert.equal('checkout_url' in (infoLookup.items[0] ?? {}), false);

  const blockedLink = executeGetCheckoutLink(catalog, rule, false, {
    product_id: 'prod-c',
    product_name: 'C Mentoria',
  });
  assert.equal(blockedLink.ok, false);
  if (!blockedLink.ok) assert.equal(blockedLink.error, 'outside_rule_not_allowed');

  // 3. Com permissão extra LIGADA: obter_link_compra libera C ativo, mas ainda recusa D inativo
  const allowedLink = executeGetCheckoutLink(catalog, rule, true, { product_id: 'prod-c' });
  assert.equal(allowedLink.ok, true);
  if (allowedLink.ok && allowedLink.mode === 'checkout_link') {
    assert.equal(allowedLink.checkout_url, 'https://pay.example.test/c');
  }

  const inactiveLink = executeGetCheckoutLink(catalog, rule, true, { product_id: 'prod-inativo' });
  assert.equal(inactiveLink.ok, false);
  if (!inactiveLink.ok) assert.equal(inactiveLink.error, 'product_not_found');

  // Ferramentas disponíveis incluem consultar_catalogo e obter_link_compra
  const tools = buildAttendanceTools({
    catalog,
    rule,
    modules: { agenda: false, crm: true, followup: false, tracking: false, health: false },
    allowCatalogActions: false,
    canBookCatalog: false,
    simulation: true,
  });
  assert.ok(tools.some((t) => t.name === 'consultar_catalogo'));
  assert.ok(tools.some((t) => t.name === 'obter_link_compra'));
});
