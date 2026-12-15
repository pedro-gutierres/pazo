import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { tenantConfig } from '../../src/account';
import { registeredAttendance } from '../../src/app/attendance/attendance-registration';
import {
  saveMenuOptionGroup,
  saveOrdersAttendanceConfig,
  saveOrdersDeliveryZone,
} from '../../src/app/workspace/orders';
import { loadBusinessAttendance } from '../../src/attendance';
import { defaultOrdersAttendance } from '../../src/shared/orders-contract';
import {
  createBusinessFromNiche,
  createBusinessForPreset,
} from '../../src/app/workspace/business-creation';
import { accountOverview } from '../../src/app/workspace/overview-repo';
import { loadWorkspaceHome } from '../../src/app/workspace/workspace-home';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import {
  cleanNicheAnswers,
  creationNicheQuestions,
  getReadyNichePack,
  listReadyNichePacks,
  nicheFacts,
  READY_NICHE_IDS,
  resolveNichePack,
} from '../../src/shared/niche-packs';
import { BUSINESS_PRESETS } from '../../src/shared/business-presets';
import { QUOTE_NICHE_QUESTIONS } from '../../src/shared/quotes-contract';
import { MockD1Database } from '../helpers/d1-mock';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import type { Env } from '../../src/shared/types';

function setupPortfolioDb() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite.exec(`
    INSERT INTO tenants (id, slug, name, active) VALUES ('seed', 'seed', 'Seed', 1);
    INSERT INTO users (id, tenant_id, email, password_hash, name, role, active, plan_tier, plan_offer_id, commercial_status, subscription_ends_at, account_kind)
    VALUES
      (1, 'seed', 'bia@agencia.test', 'hash', 'Bia', 'user', 1, 'ultra', 'ultra-v1', 'active', '2099-01-01T00:00:00Z', 'owner'),
      (2, 'seed', 'op@agencia.test', 'hash', 'Operador', 'user', 1, 'free', 'free-v1', 'free', NULL, 'team_only'),
      (3, 'seed', 'outro@conta.test', 'hash', 'Outro', 'user', 1, 'pro', 'pro-v1', 'active', '2099-01-01T00:00:00Z', 'owner');
    UPDATE tenants SET active=0, owner_user_id=1 WHERE id='seed';
    UPDATE plan_offers SET workspaces=20 WHERE id='ultra-v1';
    INSERT INTO account_teams (id, owner_user_id, name, slug) VALUES ('team-bia', 1, 'Agência Bia', 'agencia-bia');
    INSERT INTO team_members (id, team_id, user_id, role, all_workspaces) VALUES ('tm-op', 'team-bia', 2, 'admin', 0);
  `);
  const env = { DB: db as unknown as D1Database } as unknown as Env;
  return { db, env };
}

test('T32 · Os nove cartões produzem modelos permitidos, termos corretos, resposta condicional negativa e preservam modelos anteriores', async (t) => {
  const { db, env } = setupPortfolioDb();
  t.after(() => db.sqlite.close());

  const packs = listReadyNichePacks();
  assert.equal(packs.length, 9);
  assert.deepEqual(
    packs.map((p) => p.id),
    [...READY_NICHE_IDS],
  );

  // Negativa de pergunta condicional remove fato dependente (ex.: Pizzaria sem meio a meio, Consultor sem reunião).
  const pizzeria = getReadyNichePack('pizzeria');
  const pizzaCleaned = cleanNicheAnswers(pizzeria, {
    half_and_half: false,
    half_price_rule: 'highest',
    stuffed_crust: true,
  });
  assert.equal('half_price_rule' in pizzaCleaned, false);
  const pizzaFacts = nicheFacts(pizzeria, pizzaCleaned);
  assert.ok(pizzaFacts.some((f) => f.includes('não')));
  assert.ok(!pizzaFacts.some((f) => f.includes('sabor mais caro')));

  const consulting = getReadyNichePack('consulting');
  const consultCleaned = cleanNicheAnswers(consulting, {
    offers_meeting: false,
    meeting_format: 'online',
    shares_investment: false,
    investment_note: 'A partir de R$ 2.000',
  });
  assert.equal('meeting_format' in consultCleaned, false);
  assert.equal('investment_note' in consultCleaned, false);

  // Criação por cada um dos 9 cartões (com checkout_mode para Loja de produtos) gera preset permitido e home coerente.
  for (let i = 0; i < READY_NICHE_IDS.length; i++) {
    const niche = READY_NICHE_IDS[i]!;
    const answers = niche === 'neighborhood_store' ? { checkout_mode: 'conversation' } : {};
    const created = await createBusinessFromNiche(env, 1, {
      niche,
      name: `Negócio ${niche}`,
      answers,
      requestId: `00000000-0000-4000-8000-00000000000${i + 1}`,
    });
    const tenant = (await getTenantById(env.DB, created.workspace.id))!;
    const pack = getReadyNichePack(niche);
    assert.ok(pack.presets.includes(tenant.preset_id));
    assert.ok(
      BUSINESS_PRESETS[tenant.preset_id].nicheTemplates.includes(tenant.niche_template ?? ''),
    );
    const home = await loadWorkspaceHome(env, tenant);
    assert.ok(home.journey.length >= 3);
    assert.deepEqual(
      home.numbers,
      pack.homeNumbers.map((id) => ({ id, value: 0 })),
    );
  }

  // Modelo anterior sem pacote pronto (ex.: barbershop) permanece acessível.
  const legacy = await createBusinessForPreset(env, 1, {
    name: 'Barbearia Clássica',
    preset_id: 'agenda_services',
    niche_template: 'barbershop',
  });
  assert.equal(legacy.workspace.preset_id, 'agenda_services');
  assert.equal(resolveNichePack('agenda_services', 'barbershop').ready, false);
});

test('T33 · Consultor (repasse vs reunião) e Prestador de serviços (foto e orçamento sem inventar preço)', async (t) => {
  const { db, env } = setupPortfolioDb();
  t.after(() => db.sqlite.close());

  // Consultor nasce em consultive_leads (sem exigir agenda quando faz repasse) e com instruções de segurança.
  const consult = await createBusinessFromNiche(env, 1, {
    niche: 'consulting',
    name: 'Mentoria Horizonte',
    answers: {},
    requestId: '10000000-0000-4000-8000-000000000001',
  });
  assert.equal(consult.workspace.preset_id, 'consultive_leads');
  const consultPack = resolveNichePack('consultive_leads', consult.workspace.niche_template);
  assert.equal(consultPack.id, 'consulting');
  assert.ok(
    consultPack.aiInstructions.some((line) => line.includes('sem exigir escolha de horário')),
  );
  assert.ok(consultPack.aiInstructions.some((line) => line.includes('profissional ativo')));

  // Prestador de serviços usa vocabulário próprio `service_provider` (nunca assistência técnica) e nunca inventa preço.
  const provider = await createBusinessFromNiche(env, 1, {
    niche: 'service_provider',
    name: 'Alfa Serviços',
    answers: {},
    requestId: '10000000-0000-4000-8000-000000000002',
  });
  assert.equal(provider.workspace.preset_id, 'quotes_services');
  assert.equal(provider.workspace.niche_template, 'service_provider');
  assert.ok(QUOTE_NICHE_QUESTIONS.service_provider!.some((q) => q.includes('foto')));
  const providerPack = resolveNichePack('quotes_services', provider.workspace.niche_template);
  assert.equal(providerPack.label, 'Prestador de serviços');
  assert.ok(providerPack.aiInstructions.some((line) => line.includes('Nunca invente')));
});

test('T34 · Pizzaria, Fast-food e Loja de produtos nas duas modalidades (conversa vs site) sem décimo cartão', async (t) => {
  const { db, env } = setupPortfolioDb();
  t.after(() => db.sqlite.close());

  // Loja exige checkout_mode na criação.
  const storePack = getReadyNichePack('neighborhood_store');
  assert.deepEqual(
    creationNicheQuestions(storePack, {}).map((q) => q.id),
    ['checkout_mode'],
  );
  await assert.rejects(
    () =>
      createBusinessFromNiche(env, 1, {
        niche: 'neighborhood_store',
        name: 'Loja Sem Modo',
        answers: {},
        requestId: '20000000-0000-4000-8000-000000000001',
      }),
    /Como o cliente conclui a compra/,
  );

  // Modalidade 1: pedido na conversa -> orders_retail + neighborhood_store (mostra pergunta de entrega).
  const lojaConversa = await createBusinessFromNiche(env, 1, {
    niche: 'neighborhood_store',
    name: 'Loja Central',
    answers: { checkout_mode: 'conversation' },
    requestId: '20000000-0000-4000-8000-000000000002',
  });
  assert.equal(lojaConversa.workspace.preset_id, 'orders_retail');
  assert.equal(lojaConversa.workspace.niche_template, 'neighborhood_store');
  assert.equal(resolveNichePack('orders_retail', 'neighborhood_store').id, 'neighborhood_store');

  // Modalidade 2: vai para o site -> link_sales + online_store (mesmo pacote visual, sem pergunta de entrega local).
  const lojaSite = await createBusinessFromNiche(env, 1, {
    niche: 'neighborhood_store',
    name: 'Loja Online',
    answers: { checkout_mode: 'website' },
    requestId: '20000000-0000-4000-8000-000000000003',
  });
  assert.equal(lojaSite.workspace.preset_id, 'link_sales');
  assert.equal(lojaSite.workspace.niche_template, 'online_store');
  assert.equal(resolveNichePack('link_sales', 'online_store').id, 'neighborhood_store');
  const websiteCleaned = cleanNicheAnswers(storePack, {
    checkout_mode: 'website',
    local_delivery: true,
  });
  assert.equal('local_delivery' in websiteCleaned, false);

  // Pizzaria e Fast-food nascem em orders_menu com regras de cálculo do cardápio.
  const pizza = await createBusinessFromNiche(env, 1, {
    niche: 'pizzeria',
    name: 'Pizzaria da Praça',
    answers: {},
    requestId: '20000000-0000-4000-8000-000000000004',
  });
  const burger = await createBusinessFromNiche(env, 1, {
    niche: 'burger_shop',
    name: 'Brasa Burger',
    answers: {},
    requestId: '20000000-0000-4000-8000-000000000005',
  });
  assert.equal(pizza.workspace.preset_id, 'orders_menu');
  assert.equal(burger.workspace.preset_id, 'orders_menu');
  assert.ok(getReadyNichePack('pizzeria').aiInstructions.some((l) => l.includes('meio a meio')));
  assert.ok(
    getReadyNichePack('burger_shop').aiInstructions.some((l) => l.includes('mínimos e máximos')),
  );
});

test('T34 · Fast-food e Loja executam o cálculo do atendimento e barram pedidos inválidos na simulação', async (t) => {
  const { db, env } = setupPortfolioDb();
  t.after(() => db.sqlite.close());

  for (const niche of ['burger_shop', 'neighborhood_store'] as const) {
    const burger = niche === 'burger_shop';
    const { workspace } = await createBusinessFromNiche(env, 1, {
      niche,
      name: burger ? 'Brasa Combo' : 'Loja Central',
      answers: burger ? {} : { checkout_mode: 'conversation' },
      requestId: crypto.randomUUID(),
    });
    const itemName = burger ? 'Combo da casa' : 'Cafeteira';
    db.sqlite
      .prepare(`INSERT INTO catalog_items(id,tenant_id,vertical,kind,name,available,price_cents,currency,price_type)
      VALUES('item',?,'orders','physical',?,1,2800,'BRL','fixed'),
      ('inativo',?,'orders','physical','Item indisponível',0,9500,'BRL','fixed')`)
      .run(workspace.id, itemName, workspace.id);
    await saveOrdersAttendanceConfig(env.DB, workspace.id, {
      ...defaultOrdersAttendance(niche),
      min_order_cents: 3000,
      pix_key: 'pix@example.test',
      pix_recipient_name: 'Negócio de homologação',
    });
    await saveOrdersDeliveryZone(env.DB, workspace.id, {
      name: 'Centro',
      fee_cents: 900,
      estimated_minutes: 30,
      active: true,
    });
    if (burger) {
      await saveMenuOptionGroup(env.DB, workspace.id, {
        catalog_item_id: 'item',
        name: 'Adicionais',
        min_select: 0,
        max_select: 1,
        allow_half_and_half: false,
        pricing_rule: 'sum',
        options: [
          { name: 'Queijo', price_cents: 550, available: true },
          { name: 'Molho', price_cents: 300, available: true },
        ],
      });
    }
    const tenant = (await getTenantById(env.DB, workspace.id))!;
    const rule = await loadBusinessAttendance(env.DB, tenant);
    const reg = registeredAttendance(tenant, rule, tenantConfig(tenant), true);
    assert.ok(reg?.executeTool);
    const run = (args: Record<string, unknown>) =>
      reg.executeTool!('fechar_pedido', args, {
        db: env.DB,
        tenantId: tenant.id,
        channel: 'whatsapp',
        mode: 'simulation',
        catalog: tenant.catalog,
        allowCatalogActions: true,
      });
    const item = { item_name: itemName, quantity: 1 };
    const pickup = { fulfillment_type: 'pickup', payment_method: 'pix' };
    const below = await run({ ...pickup, items: [item] });
    assert.equal(below?.payload.error, 'below_minimum_order');
    const inactive = await run({ ...pickup, items: [{ ...item, item_name: 'Item indisponível' }] });
    assert.equal(inactive?.isError, true);
    const cheese = { group_name: 'Adicionais', option_name: 'Queijo' };
    if (burger) {
      const extra = await run({
        ...pickup,
        items: [{ ...item, selected_options: [cheese, { ...cheese, option_name: 'Molho' }] }],
      });
      assert.equal(extra?.isError, true);
    }
    const items = [burger ? { ...item, selected_options: [cheese] } : { ...item, quantity: 2 }];
    const subtotal = burger ? 3350 : 5600;
    const pickupResult = await run({ ...pickup, items });
    assert.equal(pickupResult?.payload.total_cents, subtotal);
    const delivery = {
      fulfillment_type: 'delivery',
      payment_method: 'card_on_delivery',
      delivery_address_text: 'Rua de teste 100',
      items,
    };
    const outside = await run({ ...delivery, delivery_zone: 'Sem cobertura' });
    assert.equal(outside?.payload.error, 'delivery_zone_required');
    const delivered = await run({ ...delivery, delivery_zone: 'Centro' });
    assert.equal(delivered?.payload.total_cents, subtotal + 900);
    assert.equal(
      db.sqlite.prepare('SELECT COUNT(*) AS n FROM orders WHERE tenant_id=?').get(tenant.id)?.n,
      0,
    );
  }
});

test('T35 · Carteira operacional com dez clientes, homônimos, estado parcial/falha e operador restrito', async (t) => {
  const { db, env } = setupPortfolioDb();
  t.after(() => db.sqlite.close());

  const createdIds: string[] = [];
  const specs: Array<{
    niche: (typeof READY_NICHE_IDS)[number];
    name: string;
    answers?: Record<string, string>;
  }> = [
    { niche: 'salon', name: 'Studio Bela Unidade Centro' },
    { niche: 'salon', name: 'Studio Bela Unidade Jardins' },
    { niche: 'infoproduct', name: 'Bela Cursos' },
    { niche: 'dentist', name: 'Clínica Sorriso' },
    { niche: 'aesthetics', name: 'Clínica Pele' },
    { niche: 'consulting', name: 'Mentoria Horizonte' },
    { niche: 'service_provider', name: 'Alfa Serviços' },
    { niche: 'pizzeria', name: 'Pizzaria da Praça' },
    { niche: 'burger_shop', name: 'Brasa Burger' },
    {
      niche: 'neighborhood_store',
      name: 'Loja Central',
      answers: { checkout_mode: 'conversation' },
    },
  ];
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i]!;
    const res = await createBusinessFromNiche(env, 1, {
      niche: spec.niche,
      name: spec.name,
      answers: spec.answers ?? {},
      requestId: `30000000-0000-4000-8000-0000000000${String(i + 1).padStart(2, '0')}`,
    });
    createdIds.push(res.workspace.id);
  }
  // Negócio de outro titular não pode aparecer na carteira da Conta A.
  await createBusinessFromNiche(env, 3, {
    niche: 'salon',
    name: 'Studio Bela Unidade Centro',
    answers: {},
    requestId: '40000000-0000-4000-8000-000000000001',
  });

  // Bela Cursos (índice 2): 3 conexões, 2 com IA ligada (estado parcial: 2 de 3 com IA ligada).
  const belaId = createdIds[2]!;
  connectWhatsAppFixture(db.sqlite, belaId, { phone: '55110001', aiEnabled: true });
  connectWhatsAppFixture(db.sqlite, belaId, { phone: '55110002', aiEnabled: true });
  connectWhatsAppFixture(db.sqlite, belaId, { phone: '55110003', aiEnabled: false });

  // Clínica Sorriso (índice 3): 1 conexão saudável e 1 com falha -> sobe para atenção.
  const dentistId = createdIds[3]!;
  connectWhatsAppFixture(db.sqlite, dentistId, {
    phone: '55110004',
    aiEnabled: true,
    health: 'connected',
  });
  connectWhatsAppFixture(db.sqlite, dentistId, {
    phone: '55110005',
    aiEnabled: false,
    health: 'error',
  });

  // Operador (usuário 2) tem acesso apenas a Bela Cursos.
  db.sqlite
    .prepare('INSERT INTO team_member_workspaces (team_member_id, workspace_id) VALUES (?, ?)')
    .run('tm-op', belaId);

  const now = Date.parse('2026-12-13T15:00:00Z');
  const period = { start: '2026-12-01T00:00:00Z', end: '2026-12-31T23:59:59Z' };

  const ownerView = await accountOverview(env.DB, 1, period, now);
  assert.equal(ownerView.total, 10);
  // Negócio com falha aparece antes dos negócios normais (prioridade 0).
  assert.equal(ownerView.workspaces[0]!.name, 'Clínica Sorriso');
  assert.equal(ownerView.workspaces[0]!.connections?.attention, 1);
  assert.equal(ownerView.workspaces[0]!.status_group, 'attention');

  const belaRow = ownerView.workspaces.find((w) => w.name === 'Bela Cursos')!;
  assert.equal(belaRow.connections?.connected, 3);
  assert.equal(belaRow.connections?.ai_enabled, 2);
  assert.equal(belaRow.connections?.attention, 0);
  assert.equal(belaRow.ai_active, true);

  // Busca sem acento diferencia os dois homônimos com prefixo longo idêntico.
  const searchHomonyms = await accountOverview(env.DB, 1, period, now, undefined, {
    q: 'studio bela',
  });
  assert.equal(searchHomonyms.filtered_total, 2);

  // Operador restrito vê somente o negócio permitido, sem pool de cobrança nem criação.
  const opView = await accountOverview(env.DB, 2, period, now, {
    kind: 'team',
    team: { id: 'team-bia', owner_user_id: 1, name: 'Agência Bia', slug: 'agencia-bia' },
  } as any);
  assert.equal(opView.total, 1);
  assert.equal(opView.workspaces[0]!.name, 'Bela Cursos');
  assert.equal(opView.pool, null);
  assert.equal(opView.can_manage_billing, false);
});
