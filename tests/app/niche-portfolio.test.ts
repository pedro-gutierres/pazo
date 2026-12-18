import assert from 'node:assert/strict';
import test from 'node:test';
import { tenantConfig } from '../../src/account';
import { registeredAttendance } from '../../src/app/attendance/attendance-registration';
import {
  saveMenuOptionGroup,
  saveOrdersAttendanceConfig,
  saveOrdersDeliveryZone,
  saveOrdersPix,
} from '../../src/app/workspace/orders';
import { loadBusinessAttendance } from '../../src/attendance';
import { defaultOrdersAttendance } from '../../src/shared/orders-contract';
import { createBusinessFromNiche } from '../../src/app/workspace/business-creation';
import { businessStatus } from '../../src/app/workspace/overview-contract';
import { accountOverview } from '../../src/app/workspace/overview-repo';
import { loadWorkspaceHome } from '../../src/app/workspace/workspace-home';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import {
  cleanNicheAnswers,
  getReadyNichePack,
  nicheFacts,
  READY_NICHE_IDS,
  resolveNichePack,
} from '../../src/shared/niche-packs';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import type { Env } from '../../src/shared/types';
import { testDb } from '../helpers/fixtures';

function setupPortfolioDb() {
  const db = testDb();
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

test('Os oito cartões criam o negócio só com nicho e nome, no modelo certo', async (t) => {
  const { db, env } = setupPortfolioDb();
  t.after(() => db.sqlite.close());

  const expected = {
    dentist: 'agenda_services',
    salon: 'agenda_services',
    aesthetics: 'agenda_services',
    restaurant: 'orders_menu',
    clothing_store: 'orders_retail',
    online_sales: 'link_sales',
    phone_repair: 'quotes_services',
    real_estate: 'consultive_leads',
  } as const;
  for (const niche of READY_NICHE_IDS) {
    const created = await createBusinessFromNiche(env, 1, {
      niche,
      name: `Negócio ${niche}`,
      requestId: crypto.randomUUID(),
    });
    const tenant = (await getTenantById(env.DB, created.workspace.id))!;
    const pack = getReadyNichePack(niche);
    assert.equal(tenant.preset_id, expected[niche]);
    assert.equal(tenant.niche_template, niche);
    assert.equal(resolveNichePack(tenant.preset_id, niche), pack);
    const home = await loadWorkspaceHome(env, tenant, Number(tenant.owner_user_id), true);
    assert.ok(home.journey.length >= 3);
    assert.deepEqual(
      home.numbers,
      pack.homeNumbers.map((id) => ({ id, value: 0 })),
    );
  }
});

test('Imobiliária só pergunta de financiamento e garantia para quem vende ou aluga', () => {
  const pack = getReadyNichePack('real_estate');
  const cleaned = cleanNicheAnswers(pack, {
    sells: false,
    financing_help: true,
    rents: true,
    rental_guarantees: 'fiador ou caução',
  });
  assert.deepEqual(cleaned, { sells: false, rents: true, rental_guarantees: 'fiador ou caução' });
  const facts = nicheFacts(pack, cleaned);
  assert.ok(facts.some((fact) => fact.includes('fiador ou caução')));
  assert.ok(!facts.some((fact) => fact.includes('financiamento')));
});

test('Restaurante e Loja de roupas executam o cálculo do atendimento e barram pedidos inválidos na simulação', async (t) => {
  const { db, env } = setupPortfolioDb();
  t.after(() => db.sqlite.close());

  for (const niche of ['restaurant', 'clothing_store'] as const) {
    const restaurant = niche === 'restaurant';
    const { workspace } = await createBusinessFromNiche(env, 1, {
      niche,
      name: restaurant ? 'Brasa Combo' : 'Loja Central',
      requestId: crypto.randomUUID(),
    });
    const itemName = restaurant ? 'Combo da casa' : 'Vestido';
    db.sqlite
      .prepare(`INSERT INTO catalog_items(id,tenant_id,vertical,kind,name,available,price_cents,currency,price_type)
      VALUES('item',?,'orders','physical',?,1,2800,'BRL','fixed'),
      ('inativo',?,'orders','physical','Item indisponível',0,9500,'BRL','fixed')`)
      .run(workspace.id, itemName, workspace.id);
    await saveOrdersAttendanceConfig(env.DB, workspace.id, {
      ...defaultOrdersAttendance(niche),
      min_order_cents: 3000,
    });
    await saveOrdersPix(env.DB, workspace.id, niche, {
      pix_key: 'pix@example.test',
      pix_recipient_name: 'Negócio de homologação',
    });
    await saveOrdersDeliveryZone(env.DB, workspace.id, {
      name: 'Centro',
      fee_cents: 900,
      estimated_minutes: 30,
      active: true,
    });
    if (restaurant) {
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
    if (restaurant) {
      const extra = await run({
        ...pickup,
        items: [{ ...item, selected_options: [cheese, { ...cheese, option_name: 'Molho' }] }],
      });
      assert.equal(extra?.isError, true);
    }
    const items = [restaurant ? { ...item, selected_options: [cheese] } : { ...item, quantity: 2 }];
    const subtotal = restaurant ? 3350 : 5600;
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

test('Carteira operacional com dez clientes, homônimos, estado parcial/falha e operador restrito', async (t) => {
  const { db, env } = setupPortfolioDb();
  t.after(() => db.sqlite.close());

  const createdIds: string[] = [];
  const specs: Array<{
    niche: (typeof READY_NICHE_IDS)[number];
    name: string;
  }> = [
    { niche: 'salon', name: 'Studio Bela Unidade Centro' },
    { niche: 'salon', name: 'Studio Bela Unidade Jardins' },
    { niche: 'online_sales', name: 'Bela Cursos' },
    { niche: 'dentist', name: 'Clínica Sorriso' },
    { niche: 'aesthetics', name: 'Clínica Pele' },
    { niche: 'real_estate', name: 'Imobiliária Horizonte' },
    { niche: 'phone_repair', name: 'Central do Celular' },
    { niche: 'restaurant', name: 'Pizzaria da Praça' },
    { niche: 'restaurant', name: 'Brasa Burger' },
    { niche: 'clothing_store', name: 'Ateliê Aurora' },
  ];
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i]!;
    const res = await createBusinessFromNiche(env, 1, {
      niche: spec.niche,
      name: spec.name,
      requestId: `30000000-0000-4000-8000-0000000000${String(i + 1).padStart(2, '0')}`,
    });
    createdIds.push(res.workspace.id);
  }
  // Negócio de outro titular não pode aparecer na carteira da Conta A.
  await createBusinessFromNiche(env, 3, {
    niche: 'salon',
    name: 'Studio Bela Unidade Centro',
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
  assert.equal(businessStatus(ownerView.workspaces[0]!), 'attention');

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
