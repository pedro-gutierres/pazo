import assert from 'node:assert/strict';
import test from 'node:test';
import * as v from 'valibot';
import { classifyBusinessDescription } from '../../src/account/workspace-contract';
import { registeredAttendance } from '../../src/app/attendance-registration';
import {
  getGrowthAddon,
  getVertical,
  listRegisteredGrowthAddons,
  listVerticals,
  VERTICALS_REGISTRY,
} from '../../src/app/verticals-registry';
import { runAttendanceEngine } from '../../src/attendance/engine';
import type { Env, Tenant } from '../../src/shared/types';
import {
  businessAttendanceId,
  GROWTH_ADDON_IDS,
  getClientVertical,
  isAddonId,
  isGrowthAddonId,
  isVerticalId,
  listClientVerticals,
  listGrowthAddons,
  resolveNicheTemplate,
  VERTICAL_IDS,
  verticalCatalogSections,
  verticalUsesChannelRules,
} from '../../src/shared/vertical-contract';

test('Registro de verticais: todo tipo declarado em VERTICAL_IDS cumpre o contrato', () => {
  const registered = listVerticals();
  assert.deepEqual(
    registered.map((item) => item.id),
    [...VERTICAL_IDS],
  );

  for (const id of VERTICAL_IDS) {
    const def = getVertical(id);
    const clientDef = getClientVertical(id);
    assert.equal(def, VERTICALS_REGISTRY[id]);
    assert.equal(def.id, clientDef.id);
    assert.equal(def.name, clientDef.name);
    assert.ok(def.name.trim().length > 0);
    assert.ok(def.vocabulary.catalogLabel.trim().length > 0);
    assert.ok(def.vocabulary.operationLabel.trim().length > 0);
    assert.ok(def.catalogItemTypes.length > 0);
    assert.ok(def.menu.length > 0);
    assert.ok(def.overviewCards.length > 0);
    assert.ok(def.nicheTemplates.length > 0);
    assert.ok(def.aiTools.length > 0);
    assert.ok(def.readinessItems.length > 0);
    assert.equal(typeof def.catalog.buildDetailStatements, 'function');
    const refSql = def.catalog.referencingSql();
    assert.ok(refSql.includes('?1') && refSql.includes('?2'));
    assert.equal(typeof def.attendance.selectionSql, 'function');
    assert.equal(typeof def.attendance.configuredSql, 'function');
    assert.ok(def.attendance.configuredSql('tenants.id').includes('tenants.id'));
    assert.equal(typeof def.asksSoloOrTeam, 'boolean');

    // Esquema Valibot aceita o objeto vazio (padrões do tipo)
    const parsed = v.safeParse(def.attendanceSchema, {});
    assert.equal(parsed.success, true, `attendanceSchema de '${id}' deve aceitar defaults`);

    // Instruções da IA respondem tanto para sozinho quanto para equipe
    const soloPrompt = def.buildPromptInstructions({
      isTeam: false,
      vocabulary: def.vocabulary,
      attendanceConfig: {},
    });
    const teamPrompt = def.buildPromptInstructions({
      isTeam: true,
      vocabulary: def.vocabulary,
      attendanceConfig: {},
    });
    assert.ok(soloPrompt.trim().length > 10);
    assert.ok(teamPrompt.trim().length > 10);
  }
});

test('Registro de verticais: ferramentas de crescimento e type guards', () => {
  assert.deepEqual(
    listRegisteredGrowthAddons().map((item) => item.id),
    [...GROWTH_ADDON_IDS],
  );
  assert.deepEqual(
    listGrowthAddons().map((item) => item.id),
    [...GROWTH_ADDON_IDS],
  );
  assert.deepEqual(
    listClientVerticals().map((item) => item.id),
    [...VERTICAL_IDS],
  );

  for (const addon of GROWTH_ADDON_IDS) {
    assert.equal(getGrowthAddon(addon).id, addon);
    assert.equal(isGrowthAddonId(addon), true);
    assert.equal(isAddonId(addon), true);
  }

  for (const id of VERTICAL_IDS) {
    assert.equal(isVerticalId(id), true);
    assert.equal(isAddonId(id), true);
    assert.equal(isGrowthAddonId(id), false);
  }

  assert.equal(isVerticalId('unknown'), false);
  assert.equal(isAddonId('unknown'), false);
});

test('Registro de verticais: soma complementos operacionais e executa ferramenta plugável no motor', async () => {
  const tenant = {
    id: 't-combo',
    name: 'Loja com Agenda',
    vertical: 'store',
    niche_template: null,
    addons: ['agenda'],
    agenda_ready_at: '2026-12-06T00:00:00Z',
    schedule_mode: 'pazo',
  } as unknown as Tenant;
  const combo = registeredAttendance(
    tenant,
    {
      id: businessAttendanceId,
      name: 'Atendimento da Loja',
      updated_at: '2026-12-06T00:00:00Z',
      professional_active: false,
      allow_catalog_actions: false,
      steps: { products: [{ id: 'p1' }] },
    },
    { business_name: 'Loja com Agenda' },
    false,
  );
  assert.ok(combo);
  assert.deepEqual(combo.activeVerticals, ['store', 'agenda']);
  assert.ok(combo.toolNames.includes('obter_link_compra'));
  assert.ok(combo.toolNames.includes('agendar_horario'));
  assert.ok(combo.silentToolNames.includes('registrar_pagamento_informado'));
  assert.equal(combo.addonInstructions?.length, 1);

  // Prova que uma futura vertical (ex.: Pedidos) pluga tool + executor + instruções no motor sem editar src/attendance/
  const executed: Array<{
    name: string;
    args: Record<string, unknown>;
    conversationId?: string;
    catalogCount?: number;
  }> = [];
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (_url, init) => {
    calls++;
    const body = JSON.parse(String(init?.body ?? '{}'));
    if (calls === 1) {
      assert.ok(body.tools.some((t: { name: string }) => t.name === 'fechar_pedido'));
      const prompt = body.system.map((part: { text: string }) => part.text).join('\n');
      assert.match(prompt, /Monte o pedido do cardápio/);
      assert.doesNotMatch(prompt, /Evite oferecer, registrar ou confirmar horários/);
      return new Response(
        JSON.stringify({
          stop_reason: 'tool_use',
          content: [
            {
              type: 'tool_use',
              id: 'order_1',
              name: 'fechar_pedido',
              input: { sabor: 'calabresa' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'Pedido anotado! Previsão de 40 minutos.' }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    const result = await runAttendanceEngine({
      env: { ANTHROPIC_API_KEY: 'test-key', CLAUDE_MODEL: 'mock', DB: {} as D1Database } as Env,
      tenantId: 't-orders',
      conversationId: 'conv-orders-1',
      mode: 'simulation',
      channel: 'whatsapp',
      config: { business_name: 'Pizzaria Teste' },
      catalog: [{ id: 'p-calabresa', name: 'Calabresa', checked: true }],
      rule: null,
      registered: {
        vertical: 'store',
        activeVerticals: ['store'],
        instructions: 'Monte o pedido do cardápio com sabores e endereço.',
        toolNames: ['fechar_pedido'],
        silentToolNames: [],
        extraTools: [
          {
            name: 'fechar_pedido',
            description: 'Fecha o pedido montado.',
            input_schema: {
              type: 'object',
              properties: { sabor: { type: 'string' } },
              required: ['sabor'],
            },
          },
        ],
        executeTool: async (name, args, ctx) => {
          if (name !== 'fechar_pedido') return null;
          executed.push({
            name,
            args,
            conversationId: ctx.conversationId,
            catalogCount: ctx.catalog?.length,
          });
          return { payload: { ok: true, order_id: 'ord-1' } };
        },
      },
      modules: { agenda: false, crm: false, followup: false, tracking: false, health: false },
      allowCatalogActions: false,
      canBookCatalog: false,
      history: [{ role: 'user', content: 'Quero uma pizza de calabresa' }],
      runtime: {
        proposeMeeting: async () => ({ ok: false, message: '' }),
        bookAppointment: async () => ({ ok: false, message: '' }),
        confirmAppointment: async () => ({ ok: false, message: '' }),
      },
    });
    assert.equal(executed.length, 1);
    assert.deepEqual(executed[0], {
      name: 'fechar_pedido',
      args: { sabor: 'calabresa' },
      conversationId: 'conv-orders-1',
      catalogCount: 1,
    });
    assert.equal(result?.reply, 'Pedido anotado! Previsão de 40 minutos.');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Registro de verticais: modelos de nicho, regras por canal e seções de catálogo são consistentes', () => {
  assert.equal(verticalUsesChannelRules('consultive'), true);
  assert.equal(verticalUsesChannelRules('agenda'), false);
  assert.equal(verticalUsesChannelRules('store'), false);
  assert.deepEqual(verticalCatalogSections('agenda'), ['service']);
  assert.deepEqual(verticalCatalogSections('store'), ['product']);
  assert.deepEqual(verticalCatalogSections('consultive'), ['product', 'service']);

  const samples = [
    'Barbearia tradicional',
    'Salão de beleza e manicure',
    'Clínica odontológica',
    'Estética e limpeza de pele',
    'Personal trainer',
    'Imobiliária de alto padrão',
    'Escritório de advocacia trabalhista',
    'Contabilidade para empresas',
    'Agência de marketing e consultoria',
    'Curso online de inglês',
    'Loja de roupas femininas',
    'Loja de cosméticos naturais',
    'Loja de eletrônicos e celular',
    'Loja online no e-commerce',
  ];
  for (const sample of samples) {
    const suggestion = classifyBusinessDescription(sample);
    assert.ok(suggestion.niche_template, `Esperado niche_template para "${sample}"`);
    assert.ok(
      resolveNicheTemplate(suggestion.vertical, suggestion.niche_template),
      `Template "${suggestion.niche_template}" de "${sample}" deve existir em VERTICAL_CLIENT_REGISTRY`,
    );
  }
});
