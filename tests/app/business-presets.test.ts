import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  BUSINESS_PRESETS,
  OFFER_FORM_KINDS,
  OFFER_PAGE_TABS,
  OFFER_PAGES,
  PRESET_IDS,
  catalogItemPage,
  firstOfferTab,
  isPresetId,
  offerPageForm,
  offerPageVocabulary,
  presetVerticalSql,
  presetVerticals,
} from '../../src/shared/business-presets';
import { VERTICAL_CLIENT_REGISTRY, VERTICAL_IDS } from '../../src/shared/vertical-contract';

test('Modelos: receitas coerentes com o registro de tipos e com os vocabulários', () => {
  const coveredNiches = new Set<string>();
  for (const id of PRESET_IDS) {
    const recipe = BUSINESS_PRESETS[id];
    assert.equal(recipe.id, id);
    assert.ok(VERTICAL_IDS.includes(recipe.vertical));
    assert.ok(recipe.offerPages.length > 0, `${id} precisa de uma página de oferta`);
    assert.equal(presetVerticals(id)[0], recipe.vertical);
    for (const entry of recipe.offerPages) assert.ok(VERTICAL_IDS.includes(entry.vertical));
    const known = VERTICAL_CLIENT_REGISTRY[recipe.vertical].nicheTemplates.map((t) => t.id);
    for (const niche of recipe.nicheTemplates) {
      assert.ok(known.includes(niche), `${id}: vocabulário ${niche} não é de ${recipe.vertical}`);
      coveredNiches.add(`${recipe.vertical}:${niche}`);
    }
  }
  for (const vertical of VERTICAL_IDS) {
    for (const niche of VERTICAL_CLIENT_REGISTRY[vertical].nicheTemplates) {
      assert.ok(
        coveredNiches.has(`${vertical}:${niche.id}`),
        `vocabulário ${vertical}:${niche.id} não pertence a nenhum modelo`,
      );
    }
  }
  for (const id of PRESET_IDS) assert.ok(isPresetId(id));
});

test('Modelos: a coluna gerada tenants.vertical usa a mesma projeção das receitas', () => {
  const schema = fs.readFileSync('migrations/0001_schema.sql', 'utf8');
  const normalize = (sql: string) => sql.replace(/\s+/g, ' ').trim();
  assert.ok(
    normalize(schema).includes(
      `vertical TEXT GENERATED ALWAYS AS (${normalize(presetVerticalSql('preset_id'))}) VIRTUAL`,
    ),
    'atualize a coluna gerada tenants.vertical para a projeção de presetVerticalSql',
  );
  const check = `preset_id IN (${PRESET_IDS.map((id) => `'${id}'`).join(',')})`;
  assert.ok(normalize(schema).includes(check), 'CHECK de tenants.preset_id desatualizado');
});

test('Ofertas: cada item mora numa página só, e nenhuma página mostra item de outra', () => {
  const kinds = ['service', 'physical', 'digital'] as const;
  for (const id of PRESET_IDS) {
    const recipe = BUSINESS_PRESETS[id];
    // Duas páginas do mesmo modelo nunca dividem a mesma vertical: a página sai dela.
    const verticals = recipe.offerPages.map((entry) => entry.vertical);
    assert.equal(new Set(verticals).size, verticals.length, id);
    for (const vertical of VERTICAL_IDS) {
      for (const kind of kinds) {
        const page = catalogItemPage(id, { vertical, kind });
        const owner = recipe.offerPages.find((entry) => entry.vertical === vertical);
        const accepted =
          owner && (OFFER_FORM_KINDS[offerPageForm(owner)] as readonly string[]).includes(kind);
        assert.equal(page, accepted ? owner.page : undefined, `${id} ${vertical} ${kind}`);
      }
    }
  }
  // Barbearia com produtos: serviço só em Serviços, produto só em Produtos.
  assert.equal(
    catalogItemPage('agenda_services_products', { vertical: 'agenda', kind: 'service' }),
    'services',
  );
  assert.equal(
    catalogItemPage('agenda_services_products', { vertical: 'store', kind: 'digital' }),
    'products',
  );
  assert.equal(
    catalogItemPage('agenda_services_products', { vertical: 'agenda', kind: 'physical' }),
    undefined,
  );
  // Cardápio não aceita produto digital nem item da Loja.
  assert.equal(catalogItemPage('orders_menu', { vertical: 'orders', kind: 'physical' }), 'menu');
  assert.equal(catalogItemPage('orders_menu', { vertical: 'orders', kind: 'digital' }), undefined);
  assert.equal(catalogItemPage('orders_menu', { vertical: 'store', kind: 'physical' }), undefined);
  assert.equal(catalogItemPage(null, { vertical: 'agenda', kind: 'service' }), undefined);
});

test('Ofertas: endereço, campos e palavras de cada página saem do modelo', () => {
  assert.deepEqual(
    OFFER_PAGES.map((page) => OFFER_PAGE_TABS[page]),
    ['servicos', 'produtos', 'cardapio'],
  );
  assert.equal(firstOfferTab('orders_menu'), 'cardapio');
  assert.equal(firstOfferTab('orders_retail'), 'produtos');
  assert.equal(firstOfferTab('consultive_leads'), 'servicos');
  assert.equal(firstOfferTab(null), undefined);
  const forms = Object.fromEntries(
    PRESET_IDS.map((id) => [
      id,
      BUSINESS_PRESETS[id].offerPages.map((entry) => `${entry.page}:${offerPageForm(entry)}`),
    ]),
  );
  assert.deepEqual(forms, {
    agenda_services: ['services:service'],
    agenda_services_products: ['services:service', 'products:product'],
    orders_menu: ['menu:order_item'],
    orders_retail: ['products:order_item'],
    link_sales: ['products:product'],
    consultive_leads: ['services:service'],
    quotes_services: ['services:quote_service'],
  });
  // Só quem vende pelo link exige o link em todo produto.
  assert.deepEqual(
    PRESET_IDS.filter((id) =>
      BUSINESS_PRESETS[id].offerPages.some((entry) => entry.requiresCheckoutLink),
    ),
    ['link_sales'],
  );
  assert.equal(offerPageVocabulary('orders_menu', 'menu', 'pizzeria').label, 'Cardápio');
  assert.equal(offerPageVocabulary('consultive_leads', 'services', 'real_estate').label, 'Imóveis');
  assert.equal(
    offerPageVocabulary('agenda_services_products', 'services', 'health_clinic').label,
    'Consultas e procedimentos',
  );
  assert.equal(
    offerPageVocabulary('agenda_services_products', 'products', 'barbershop').label,
    'Produtos',
  );
  assert.equal(
    offerPageVocabulary('orders_retail', 'products', 'neighborhood_store').singular,
    'produto',
  );
});
