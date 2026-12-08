import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  BUSINESS_PRESETS,
  CREATABLE_PRESET_IDS,
  PRESET_IDS,
  isCreatablePresetId,
  presetCatalogVerticals,
  presetVerticalSql,
  presetVerticals,
  type PresetId,
} from '../../src/shared/business-presets';
import {
  choosePreset,
  emptyBusinessSheet,
  type BusinessSheet,
  type DecisiveField,
  type OutReason,
  type SheetCertainty,
} from '../../src/shared/business-sheet';
import { VERTICAL_CLIENT_REGISTRY, VERTICAL_IDS } from '../../src/shared/vertical-contract';

// Casos de ~/Documents/pazo-nichos/casos-da-criacao.md (camada sem IA: ficha → modelo).
// Cada caso descreve o que a primeira resposta já deixou claro (`first`), as respostas às
// perguntas seguintes (`answers`) e o resultado esperado. O teste confere que só campos com
// resposta são perguntados e que os campos que o documento manda perguntar são perguntados.

type Short = {
  c?: BusinessSheet['closes_by']['value'];
  o?: BusinessSheet['offer']['value'];
  f?: boolean;
  p?: boolean;
  n?: string;
  t?: 'solo' | 'team';
};

type Expected = PresetId | `out:${OutReason}`;

interface CreationCase {
  id: string;
  phrase: string;
  first: Short;
  /** Campos da ficha que a primeira resposta deixou em dúvida (certeza média). */
  doubtful?: readonly (keyof Short)[];
  answers?: Short;
  docAsks?: readonly DecisiveField[];
  expect: Expected;
}

const KEYS = {
  c: 'closes_by',
  o: 'offer',
  f: 'fixed_price',
  p: 'sells_products',
  n: 'name',
  t: 'team',
} as const satisfies Record<keyof Short, DecisiveField>;

function sheetFrom(
  short: Short,
  doubtful: readonly (keyof Short)[] = [],
  base = emptyBusinessSheet(),
): BusinessSheet {
  const sheet = { ...base };
  for (const [key, value] of Object.entries(short) as [keyof Short, Short[keyof Short]][]) {
    if (value === undefined) continue;
    const certainty: SheetCertainty = doubtful.includes(key) ? 'medium' : 'high';
    (sheet as Record<string, unknown>)[KEYS[key]] = { value, certainty };
  }
  return sheet;
}

const CASES: readonly CreationCase[] = [
  // Beleza e bem-estar
  {
    id: '1',
    phrase: 'Barbearia Navalha, eu e mais 2',
    first: { c: 'appointment', f: true, n: 'Navalha', t: 'team' },
    answers: { p: false },
    docAsks: ['sells_products'],
    expect: 'agenda_services',
  },
  {
    id: '1b',
    phrase: 'Barbearia Navalha, vende pomada',
    first: { c: 'appointment', f: true, n: 'Navalha', t: 'team' },
    answers: { p: true },
    docAsks: ['sells_products'],
    expect: 'agenda_services_products',
  },
  {
    id: '2',
    phrase: 'sou manicure',
    first: { c: 'appointment', f: true, t: 'solo' },
    answers: { n: 'Unhas da Bia', p: false },
    docAsks: ['name', 'sells_products'],
    expect: 'agenda_services',
  },
  {
    id: '3',
    phrase: 'Studio de sobrancelha, vendo sérum',
    first: { c: 'appointment', f: true, p: true, t: 'solo' },
    answers: { n: 'Studio Olhar' },
    docAsks: ['name'],
    expect: 'agenda_services_products',
  },
  {
    id: '4',
    phrase: 'salão de beleza',
    first: { c: 'appointment', f: true },
    answers: { n: 'Salão Bela', t: 'team', p: false },
    docAsks: ['name', 'team', 'sells_products'],
    expect: 'agenda_services',
  },
  {
    id: '5',
    phrase: 'Clínica de estética com dermocosméticos',
    first: { c: 'appointment', f: true, p: true },
    answers: { n: 'Pele', t: 'team' },
    docAsks: ['name', 'team'],
    expect: 'agenda_services_products',
  },
  {
    id: '6',
    phrase: 'tatuador, faço orçamento pelo direct',
    first: { c: 'quote', t: 'solo' },
    answers: { n: 'Tinta Preta' },
    docAsks: ['name'],
    expect: 'quotes_services',
  },
  {
    id: '7',
    phrase: 'massoterapeuta em domicílio',
    first: { c: 'appointment', f: true, p: false, t: 'solo' },
    answers: { n: 'Mãos Leves' },
    docAsks: ['name'],
    expect: 'agenda_services',
  },
  {
    id: '8',
    phrase: 'Pet shop com banho e tosa e ração',
    first: { c: 'appointment', f: true, p: true },
    answers: { n: 'Pet Feliz', t: 'team' },
    docAsks: ['name', 'team'],
    expect: 'agenda_services_products',
  },
  {
    id: '9',
    phrase: 'Banho e tosa só',
    first: { c: 'appointment', f: true, p: false },
    answers: { n: 'Tosa Fina', t: 'solo' },
    docAsks: ['name', 'team'],
    expect: 'agenda_services',
  },
  {
    id: '10',
    phrase: 'Personal trainer',
    first: { c: 'appointment', f: true, p: false, t: 'solo' },
    answers: { n: 'Treino Já' },
    docAsks: ['name'],
    expect: 'agenda_services',
  },
  {
    id: '11',
    phrase: 'Barbearia que agenda pela Trinks',
    first: { c: 'elsewhere', f: true, p: false },
    doubtful: ['c'],
    answers: { c: 'elsewhere' },
    docAsks: ['closes_by'],
    expect: 'out:closes_elsewhere',
  },
  // Saúde
  {
    id: '12',
    phrase: 'Consultório odontológico Dr. Paulo',
    first: { c: 'appointment', f: true, p: false, n: 'Dr. Paulo', t: 'team' },
    expect: 'agenda_services',
  },
  {
    id: '13',
    phrase: 'sou psicóloga',
    first: { c: 'appointment', f: true, p: false, t: 'solo' },
    answers: { n: 'Ana Psicologia' },
    docAsks: ['name'],
    expect: 'agenda_services',
  },
  {
    id: '14',
    phrase: 'Nutricionista com e-book',
    first: { c: 'appointment', f: true, p: true, t: 'solo' },
    answers: { n: 'Nutri Leve' },
    docAsks: ['name'],
    expect: 'agenda_services_products',
  },
  {
    id: '15',
    phrase: 'Clínica de fisioterapia com 5 fisios',
    first: { c: 'appointment', f: true, p: false, t: 'team' },
    answers: { n: 'Movimento' },
    docAsks: ['name'],
    expect: 'agenda_services',
  },
  {
    id: '16',
    phrase: 'Clínica veterinária',
    first: { c: 'appointment', f: true, t: 'team' },
    answers: { n: 'Vet Amigo', p: false },
    docAsks: ['name', 'sells_products'],
    expect: 'agenda_services',
  },
  {
    id: '17a',
    phrase: 'Harmonização, IA marca avaliação',
    first: { f: true, p: false, t: 'team' },
    answers: { c: 'appointment', n: 'Face' },
    docAsks: ['closes_by'],
    expect: 'agenda_services',
  },
  {
    id: '17b',
    phrase: 'Harmonização, passa para consultora',
    first: { f: true, p: false, t: 'team' },
    answers: { c: 'human', n: 'Face' },
    docAsks: ['closes_by'],
    expect: 'consultive_leads',
  },
  {
    id: '18',
    phrase: 'Clínica de implante com consultora',
    first: { c: 'human', t: 'team' },
    answers: { n: 'Implantar' },
    docAsks: ['name'],
    expect: 'consultive_leads',
  },
  {
    id: '19',
    phrase: 'Hospital com 200 leitos',
    first: { c: 'unsupported' },
    expect: 'out:unsupported',
  },
  {
    id: '20',
    phrase: 'Médico que usa Doctoralia',
    first: { c: 'elsewhere' },
    doubtful: ['c'],
    answers: { c: 'elsewhere' },
    docAsks: ['closes_by'],
    expect: 'out:closes_elsewhere',
  },
  // Comida
  {
    id: '21',
    phrase: 'Pizzaria Bella Massa, delivery, somos 3',
    first: { c: 'order', o: 'food', n: 'Bella Massa', t: 'team' },
    expect: 'orders_menu',
  },
  {
    id: '22',
    phrase: 'hamburgueria',
    first: { c: 'order', o: 'food' },
    doubtful: ['c'],
    answers: { c: 'order', n: 'Burger do Zé' },
    docAsks: ['name', 'closes_by'],
    expect: 'orders_menu',
  },
  {
    id: '23',
    phrase: 'Marmitaria para empresas',
    first: { c: 'order', o: 'food' },
    answers: { n: 'Marmita Boa' },
    docAsks: ['name'],
    expect: 'orders_menu',
  },
  {
    id: '24',
    phrase: 'Açaí, só retirada',
    first: { c: 'order', o: 'food' },
    answers: { n: 'Açaí da Praça' },
    docAsks: ['name'],
    expect: 'orders_menu',
  },
  {
    id: '25',
    phrase: 'Bolos sob encomenda com sinal',
    first: { c: 'order', o: 'food' },
    answers: { n: 'Doces Ana' },
    docAsks: ['name'],
    expect: 'orders_menu',
  },
  {
    id: '26',
    phrase: 'Confeitaria com vitrine e encomenda',
    first: { c: 'order', o: 'food' },
    answers: { n: 'Confeitaria Mel' },
    docAsks: ['name'],
    expect: 'orders_menu',
  },
  {
    id: '27',
    phrase: 'Salgados para festa',
    first: { c: 'order', o: 'food' },
    answers: { n: 'Salgados da Lu' },
    docAsks: ['name'],
    expect: 'orders_menu',
  },
  {
    id: '28',
    phrase: 'Restaurante com delivery à noite',
    first: { c: 'order', o: 'food' },
    answers: { n: 'Sabor Caseiro' },
    docAsks: ['name'],
    expect: 'orders_menu',
  },
  {
    id: '29a',
    phrase: 'Restaurante (pedidos)',
    first: { o: 'food' },
    answers: { c: 'order', n: 'Cantina' },
    docAsks: ['closes_by'],
    expect: 'orders_menu',
  },
  {
    id: '29b',
    phrase: 'Restaurante (só dúvidas)',
    first: { o: 'food' },
    answers: { c: 'elsewhere' },
    docAsks: ['closes_by'],
    expect: 'out:closes_elsewhere',
  },
  {
    id: '30',
    phrase: 'Restaurante só salão com GetIn',
    first: { c: 'elsewhere', o: 'food' },
    expect: 'out:closes_elsewhere',
  },
  {
    id: '31',
    phrase: 'Hamburgueria só iFood',
    first: { c: 'elsewhere', o: 'food' },
    doubtful: ['c'],
    answers: { c: 'elsewhere' },
    docAsks: ['closes_by'],
    expect: 'out:closes_elsewhere',
  },
  {
    id: '32',
    phrase: 'Comida japonesa delivery',
    first: { c: 'order', o: 'food' },
    answers: { n: 'Sushi Ya' },
    docAsks: ['name'],
    expect: 'orders_menu',
  },
  {
    id: '33',
    phrase: 'Cestas de café da manhã',
    first: { c: 'order', o: 'food' },
    answers: { n: 'Cesta Feliz' },
    docAsks: ['name'],
    expect: 'orders_menu',
  },
  // Varejo
  {
    id: '34',
    phrase: 'Loja de roupa no Instagram',
    first: { c: 'order', o: 'products' },
    answers: { n: 'Lumi Moda' },
    docAsks: ['name'],
    expect: 'orders_retail',
  },
  {
    id: '35a',
    phrase: 'Ótica (fecha na conversa)',
    first: { o: 'products' },
    answers: { c: 'order', n: 'Ótica Visão' },
    docAsks: ['name', 'closes_by'],
    expect: 'orders_retail',
  },
  {
    id: '35b',
    phrase: 'Ótica (só tira dúvida)',
    first: { o: 'products' },
    answers: { c: 'elsewhere' },
    docAsks: ['closes_by'],
    expect: 'out:closes_elsewhere',
  },
  {
    id: '36',
    phrase: 'Floricultura',
    first: { c: 'order', o: 'products' },
    answers: { n: 'Flor de Lis' },
    docAsks: ['name'],
    expect: 'orders_retail',
  },
  {
    id: '37',
    phrase: 'Adega com delivery',
    first: { c: 'order', o: 'products' },
    answers: { n: 'Adega 24h' },
    docAsks: ['name'],
    expect: 'orders_retail',
  },
  {
    id: '38',
    phrase: 'Açougue com retirada',
    first: { c: 'order', o: 'products' },
    answers: { n: 'Casa de Carnes' },
    docAsks: ['name'],
    expect: 'orders_retail',
  },
  {
    id: '39a',
    phrase: 'Cosméticos (fecha na conversa)',
    first: { o: 'products' },
    answers: { c: 'order', n: 'Bela Pele' },
    docAsks: ['closes_by'],
    expect: 'orders_retail',
  },
  {
    id: '39b',
    phrase: 'Cosméticos (manda link)',
    first: { o: 'products' },
    answers: { c: 'link', n: 'Bela Pele' },
    docAsks: ['closes_by'],
    expect: 'link_sales',
  },
  {
    id: '40',
    phrase: 'Supermercado com 8 mil itens',
    first: { c: 'unsupported' },
    expect: 'out:unsupported',
  },
  {
    id: '41',
    phrase: 'Mercado Livre e Shopee',
    first: { c: 'elsewhere' },
    doubtful: ['c'],
    answers: { c: 'elsewhere' },
    docAsks: ['closes_by'],
    expect: 'out:closes_elsewhere',
  },
  // Venda por link
  {
    id: '42',
    phrase: 'Infoprodutora na Hotmart',
    first: { c: 'link', o: 'products' },
    answers: { n: 'Confeitaria Lucrativa' },
    docAsks: ['name'],
    expect: 'link_sales',
  },
  {
    id: '43',
    phrase: 'Suplementos na Shopify',
    first: { c: 'link', o: 'products' },
    answers: { n: 'Suple Max' },
    docAsks: ['name'],
    expect: 'link_sales',
  },
  {
    id: '44a',
    phrase: 'Mentoria com call',
    first: { t: 'solo' },
    answers: { c: 'human', n: 'Mentoria Pro' },
    docAsks: ['closes_by'],
    expect: 'consultive_leads',
  },
  {
    id: '44b',
    phrase: 'Mentoria por link',
    first: { t: 'solo' },
    answers: { c: 'link', n: 'Mentoria Pro' },
    docAsks: ['closes_by'],
    expect: 'link_sales',
  },
  // Consultivo
  {
    id: '45',
    phrase: 'Imobiliária com 4 corretores',
    first: { c: 'human', t: 'team' },
    answers: { n: 'Lar Imóveis' },
    docAsks: ['name'],
    expect: 'consultive_leads',
  },
  {
    id: '46',
    phrase: 'Sou advogado trabalhista',
    first: { c: 'human' },
    answers: { n: 'Silva Advocacia', t: 'solo' },
    docAsks: ['name', 'team'],
    expect: 'consultive_leads',
  },
  {
    id: '47',
    phrase: 'Escritório de contabilidade',
    first: { c: 'human', t: 'team' },
    answers: { n: 'Conta Certa' },
    docAsks: ['name'],
    expect: 'consultive_leads',
  },
  {
    id: '48',
    phrase: 'Corretora de seguros',
    first: { c: 'human' },
    answers: { n: 'Proteja', t: 'team' },
    docAsks: ['name', 'team'],
    expect: 'consultive_leads',
  },
  {
    id: '49',
    phrase: 'Energia solar com anúncio',
    first: { c: 'human', t: 'team' },
    answers: { n: 'Sol Forte' },
    docAsks: ['name'],
    expect: 'consultive_leads',
  },
  {
    id: '50',
    phrase: 'Móveis planejados',
    first: {},
    answers: { c: 'human', n: 'Planeja', t: 'team' },
    docAsks: ['closes_by'],
    expect: 'consultive_leads',
  },
  {
    id: '51',
    phrase: 'Agência de marketing',
    first: { c: 'human', t: 'team' },
    answers: { n: 'Agência Voa' },
    docAsks: ['name'],
    expect: 'consultive_leads',
  },
  // Orçamentos, locação e borda
  {
    id: '52',
    phrase: 'Pousada em Paraty',
    first: { c: 'unsupported' },
    expect: 'out:unsupported',
  },
  {
    id: '53',
    phrase: 'Quadra society por hora',
    first: { c: 'unsupported' },
    expect: 'out:unsupported',
  },
  {
    id: '54',
    phrase: 'Reforma e pintura',
    first: { c: 'quote' },
    answers: { n: 'Reforma Já', t: 'team' },
    docAsks: ['name', 'team'],
    expect: 'quotes_services',
  },
  {
    id: '55a',
    phrase: 'Assistência técnica (preço fixo)',
    first: { c: 'appointment', p: false },
    answers: { f: true, n: 'Cell Fix', t: 'solo' },
    docAsks: ['fixed_price'],
    expect: 'agenda_services',
  },
  {
    id: '55b',
    phrase: 'Assistência técnica (avalia)',
    first: { c: 'appointment', p: false },
    answers: { f: false, n: 'Cell Fix', t: 'solo' },
    docAsks: ['fixed_price'],
    expect: 'quotes_services',
  },
  {
    id: '56',
    phrase: 'Fotógrafo de casamento',
    first: { c: 'quote', t: 'solo' },
    answers: { n: 'Clique' },
    docAsks: ['name'],
    expect: 'quotes_services',
  },
  {
    id: '57',
    phrase: 'Academia de musculação',
    first: { f: true, p: false, t: 'team' },
    answers: { c: 'appointment', n: 'Força Total' },
    docAsks: ['closes_by'],
    expect: 'agenda_services',
  },
  {
    id: '58a',
    phrase: 'Escola de inglês (aula experimental)',
    first: { f: true, p: false, t: 'team' },
    answers: { c: 'appointment', n: 'Speak' },
    docAsks: ['closes_by'],
    expect: 'agenda_services',
  },
  {
    id: '58b',
    phrase: 'Escola de inglês (só matrícula)',
    first: { t: 'team' },
    answers: { c: 'unsupported' },
    docAsks: ['closes_by'],
    expect: 'out:unsupported',
  },
  {
    id: '59',
    phrase: 'Barbearia e loja de roupa',
    first: {},
    answers: { c: 'appointment', f: true, p: false, n: 'Navalha', t: 'team' },
    docAsks: ['closes_by'],
    expect: 'agenda_services',
  },
  {
    id: '61',
    phrase: 'quero ganhar dinheiro',
    first: {},
    answers: { c: 'unsupported' },
    docAsks: ['closes_by'],
    expect: 'out:unsupported',
  },
  {
    id: '62',
    phrase: 'Fábrica de embalagens',
    first: { c: 'unsupported' },
    expect: 'out:unsupported',
  },
  {
    id: '63',
    phrase: 'Tatuagem e piercing',
    first: { c: 'quote', t: 'solo' },
    answers: { n: 'Agulha de Ouro' },
    docAsks: ['name'],
    expect: 'quotes_services',
  },
  {
    id: '64',
    phrase: 'Chalés na serra',
    first: { c: 'unsupported' },
    expect: 'out:unsupported',
  },
  {
    id: '65',
    phrase: 'Pousada com restaurante que faz delivery',
    first: { c: 'order', o: 'food' },
    answers: { n: 'Recanto' },
    docAsks: ['name'],
    expect: 'orders_menu',
  },
  {
    id: '66',
    phrase: 'Salão de festas infantil',
    first: { c: 'unsupported' },
    expect: 'out:unsupported',
  },
  {
    id: '67',
    phrase: 'Buffet para eventos',
    first: { c: 'quote', t: 'team' },
    answers: { n: 'Buffet Alegria' },
    docAsks: ['name'],
    expect: 'quotes_services',
  },
  {
    id: '68a',
    phrase: 'Oficina (revisão)',
    first: { c: 'appointment', p: false },
    answers: { f: true, n: 'Auto Center', t: 'team' },
    docAsks: ['fixed_price'],
    expect: 'agenda_services',
  },
  {
    id: '68b',
    phrase: 'Oficina (conserto)',
    first: { c: 'appointment', p: false },
    answers: { f: false, n: 'Auto Center', t: 'team' },
    docAsks: ['fixed_price'],
    expect: 'quotes_services',
  },
  {
    id: '69a',
    phrase: 'Gráfica (tabela)',
    first: { c: 'appointment', p: false },
    answers: { f: true, n: 'Gráfica Rápida', t: 'solo' },
    docAsks: ['fixed_price'],
    expect: 'agenda_services',
  },
  {
    id: '69b',
    phrase: 'Gráfica (orçamento)',
    first: { c: 'appointment', p: false },
    answers: { f: false, n: 'Gráfica Rápida', t: 'solo' },
    docAsks: ['fixed_price'],
    expect: 'quotes_services',
  },
  {
    id: '70',
    phrase: 'Estúdio de gravação por hora',
    first: { c: 'unsupported' },
    expect: 'out:unsupported',
  },
];

function run(entry: CreationCase): {
  result: Expected;
  asked: DecisiveField[];
} {
  let sheet = sheetFrom(entry.first, entry.doubtful);
  const asked: DecisiveField[] = [];
  for (let turn = 0; turn < 10; turn += 1) {
    const choice = choosePreset(sheet);
    if (choice.kind === 'preset') return { result: choice.preset, asked };
    if (choice.kind === 'out') return { result: `out:${choice.reason}`, asked };
    const key = (Object.keys(KEYS) as (keyof Short)[]).find((k) => KEYS[k] === choice.field);
    assert.ok(key, `campo desconhecido ${choice.field}`);
    const answer = entry.answers?.[key];
    assert.notEqual(
      answer,
      undefined,
      `caso ${entry.id} (${entry.phrase}): pergunta inesperada sobre ${choice.field}`,
    );
    asked.push(choice.field);
    sheet = sheetFrom({ [key]: answer }, [], sheet);
  }
  assert.fail(`caso ${entry.id}: perguntas sem fim`);
}

test('Criação: cada caso da coleção chega ao resultado esperado só com as perguntas certas', () => {
  for (const entry of CASES) {
    const { result, asked } = run(entry);
    assert.equal(result, entry.expect, `caso ${entry.id} (${entry.phrase})`);
    for (const field of entry.docAsks ?? []) {
      assert.ok(asked.includes(field), `caso ${entry.id}: deveria perguntar ${field}`);
    }
    assert.ok(asked.length <= 6, `caso ${entry.id}: passou do teto de perguntas`);
  }
});

test('Criação: o campo decisivo é perguntado antes do nome e da equipe', () => {
  assert.deepEqual(choosePreset(emptyBusinessSheet()), {
    kind: 'ask',
    field: 'closes_by',
  });
  const sheet = sheetFrom({ c: 'order' });
  assert.deepEqual(choosePreset(sheet), { kind: 'ask', field: 'offer' });
});

test('Criação: no teto, certeza média vale e campos sem resposta ficam no padrão', () => {
  const sheet = sheetFrom({ c: 'appointment', n: 'Studio' }, ['c']);
  assert.deepEqual(choosePreset(sheet, { final: true }), {
    kind: 'preset',
    preset: 'agenda_services',
  });
  assert.deepEqual(choosePreset(sheetFrom({ c: 'order', n: 'Lanches' }), { final: true }), {
    kind: 'preset',
    preset: 'orders_menu',
  });
});

test('Criação: resposta vaga ("oi") nunca vira negócio, e sem nome não se cria nada', () => {
  assert.deepEqual(choosePreset(emptyBusinessSheet()), {
    kind: 'ask',
    field: 'closes_by',
  });
  assert.deepEqual(choosePreset(emptyBusinessSheet(), { final: true }), {
    kind: 'out',
    reason: 'unsupported',
  });
  assert.deepEqual(choosePreset(sheetFrom({ c: 'link' }), { final: true }), {
    kind: 'ask',
    field: 'name',
  });
});

test('Modelos: receitas coerentes com o registro de tipos e com os vocabulários', () => {
  const coveredNiches = new Set<string>();
  for (const id of CREATABLE_PRESET_IDS) {
    const recipe = BUSINESS_PRESETS[id];
    assert.equal(recipe.id, id);
    assert.ok(VERTICAL_IDS.includes(recipe.vertical));
    assert.ok(recipe.offerPages.length > 0, `${id} precisa de uma página de oferta`);
    assert.equal(presetVerticals(id)[0], recipe.vertical);
    for (const vertical of presetCatalogVerticals(id)) assert.ok(VERTICAL_IDS.includes(vertical));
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
  for (const id of PRESET_IDS) {
    if (!isCreatablePresetId(id)) assert.equal(id, 'quotes_services');
  }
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
  const check = `preset_id IN (${CREATABLE_PRESET_IDS.map((id) => `'${id}'`).join(',')})`;
  assert.ok(normalize(schema).includes(check), 'CHECK de tenants.preset_id desatualizado');
});
