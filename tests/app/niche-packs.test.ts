import assert from 'node:assert/strict';
import test from 'node:test';
import { parseWorkspaceModules } from '../../src/account/workspace-modules';
import { BUSINESS_PRESETS, PRESET_IDS } from '../../src/shared/business-presets';
import {
  READY_NICHE_IDS,
  getReadyNichePack,
  listReadyNichePacks,
  nicheFacts,
  resolveNichePack,
  visibleNicheQuestions,
  type NichePack,
} from '../../src/shared/niche-packs';
import { QUOTE_NICHE_QUESTIONS } from '../../src/shared/quotes-contract';
import {
  resolveNicheTemplate,
  resolveVerticalVocabulary,
} from '../../src/shared/vertical-contract';

// Mesmas palavras que a catraca do frontend proíbe na tela: o texto dos pacotes aparece no painel.
const FORBIDDEN = [
  /\bvertica(?:l|is)\b/i,
  /\bm[oó]dulos?\b/i,
  /\bcomplementos?\b/i,
  /\bn[uú]cleos?\b/i,
  /\bworkspaces?\b/i,
  /\btenants?\b/i,
  /\bobjetivos?\b/i,
  /\bregras?\b/i,
  /\bfluxos?\b/i,
  /\bgatilhos?\b/i,
  /\beventos?\b/i,
  /\bwebhooks?\b/i,
  /\bapis?\b/i,
  /\btokens?\b/i,
  /\bbackend\b/i,
  /\bprompts?\b/i,
];

function allPacks(): NichePack[] {
  const base = PRESET_IDS.map((preset) => resolveNichePack(preset, null));
  return [...listReadyNichePacks(), ...base];
}

function screenTexts(pack: NichePack): string[] {
  return [
    pack.label,
    ...pack.questions.flatMap((q) => [q.text, ...(q.options ?? []).map((o) => o.label)]),
    ...pack.settingsSections.map((s) => s.title),
    ...pack.suggestedOffers.map((o) => o.name),
  ];
}

test('resolveNichePack devolve o nicho pronto pelo niche_template', () => {
  assert.equal(resolveNichePack('agenda_services', 'dentist').id, 'dentist');
  assert.equal(resolveNichePack('agenda_services_products', 'salon').id, 'salon');
});

test('negócio com nicho antigo cai no pacote básico do modelo e mantém o vocabulário', () => {
  const pack = resolveNichePack('agenda_services', 'barbershop');
  assert.equal(pack.id, 'base:agenda_services');
  assert.equal(pack.ready, false);
  assert.equal(resolveVerticalVocabulary('agenda', 'barbershop').catalogLabel, 'Serviços');
});

test('modelo sem nicho pronto usa o pacote básico', () => {
  const pack = resolveNichePack('orders_menu', null);
  assert.equal(pack.ready, false);
  assert.deepEqual(pack.homeNumbers, BUSINESS_PRESETS.orders_menu.homeNumbers);
});

test('nicho da Agenda continua o mesmo quando o negócio passa a vender produtos', () => {
  for (const niche of ['dentist', 'salon', 'aesthetics'] as const)
    assert.equal(resolveNichePack('agenda_services_products', niche), getReadyNichePack(niche));
  const { health } = parseWorkspaceModules({
    preset_id: 'agenda_services_products',
    niche_template: 'dentist',
    addons: [],
  });
  assert.equal(health, true, 'dentista que vende produtos mantém os cuidados de saúde');
});

test('nicho pronto em modelo que ele não usa cai no pacote básico', () => {
  assert.equal(resolveNichePack('orders_menu', 'dentist').id, 'base:orders_menu');
});

test('salão decide entre Agenda e Agenda + produtos pela resposta', () => {
  const salon = getReadyNichePack('salon');
  assert.equal(salon.presetFor({ sells_products: true }), 'agenda_services_products');
  assert.equal(salon.presetFor({ sells_products: false }), 'agenda_services');
  assert.equal(salon.presetFor({}), 'agenda_services');
});

test('só existem os oito nichos prontos, sem nenhum escondido no código', () => {
  const expected = [
    'dentist',
    'salon',
    'aesthetics',
    'restaurant',
    'clothing_store',
    'online_sales',
    'phone_repair',
    'real_estate',
  ];
  assert.deepEqual([...READY_NICHE_IDS], expected);
  assert.deepEqual(
    listReadyNichePacks().map((p) => p.id),
    expected,
  );
  const inPresets = new Set(PRESET_IDS.flatMap((id) => BUSINESS_PRESETS[id].nicheTemplates));
  assert.deepEqual([...inPresets].sort(), [...expected].sort());
  assert.deepEqual(Object.keys(QUOTE_NICHE_QUESTIONS), ['phone_repair']);
});

test('o nicho tem um nome só: o do cartão é o mesmo do atendimento', () => {
  for (const pack of listReadyNichePacks()) {
    const { vertical } = BUSINESS_PRESETS[pack.presets[0]!];
    assert.equal(resolveNicheTemplate(vertical, pack.id)?.label, pack.label);
  }
});

test('todo pacote é coerente', () => {
  for (const pack of allPacks()) {
    const ids = pack.questions.map((q) => q.id);
    assert.equal(new Set(ids).size, ids.length, `${pack.id}: perguntas repetidas`);
    for (const section of pack.settingsSections)
      for (const id of section.questions)
        assert.ok(ids.includes(id), `${pack.id}: seção ${section.id} cita ${id}`);
    for (const q of pack.questions) {
      if (q.showIf) assert.ok(ids.includes(q.showIf.question), `${pack.id}: showIf de ${q.id}`);
      if (q.kind === 'choice') assert.ok(q.options?.length, `${pack.id}: ${q.id} sem opções`);
    }
    for (const answers of [{}, { sells_products: true }, { sells_products: false }])
      assert.ok(pack.presets.includes(pack.presetFor(answers)), `${pack.id}: presetFor`);
    for (const text of screenTexts(pack))
      for (const pattern of FORBIDDEN)
        assert.ok(!pattern.test(text), `${pack.id}: "${text}" usa palavra proibida`);
  }
});

test('nicho pronto tem casos graves, ofertas sugeridas e conversa de teste grave', () => {
  for (const pack of listReadyNichePacks()) {
    assert.ok(pack.graveCases.length > 0, pack.id);
    assert.ok(pack.suggestedOffers.length > 0, pack.id);
    assert.ok(pack.aiInstructions.length > 0, pack.id);
    assert.ok(
      pack.testConversations.some((c) => c.grave),
      `${pack.id}: falta conversa grave`,
    );
  }
});

test('ofertas do dentista trazem os prazos de retorno do desenho', () => {
  const offers = getReadyNichePack('dentist').suggestedOffers;
  assert.equal(offers.length, 7);
  assert.equal(offers.find((o) => o.name === 'Limpeza')?.return_after_days, 180);
  assert.equal(offers.find((o) => o.name === 'Manutenção de aparelho')?.return_after_days, 30);
  assert.equal(offers.find((o) => o.name === 'Canal')?.price_type, 'quote');
});

test('dentista liga a saúde; salão e estética não', () => {
  assert.equal(getReadyNichePack('dentist').health, true);
  assert.equal(getReadyNichePack('salon').health, false);
  assert.equal(getReadyNichePack('aesthetics').health, false);
});

test('pergunta de quais convênios some quando não atende convênio', () => {
  const dentist = getReadyNichePack('dentist');
  const hidden = visibleNicheQuestions(dentist, { insurance: false }).map((q) => q.id);
  const shown = visibleNicheQuestions(dentist, { insurance: true }).map((q) => q.id);
  assert.ok(!hidden.includes('insurance_names'));
  assert.ok(shown.includes('insurance_names'));
});

test('nicheFacts monta frases para a IA só com o que foi respondido e está visível', () => {
  const dentist = getReadyNichePack('dentist');
  const facts = nicheFacts(dentist, {
    insurance: true,
    insurance_names: 'Amil, Bradesco',
  });
  assert.ok(facts.some((f) => f.includes('Amil, Bradesco')));
  assert.ok(facts.some((f) => f.includes('sim')));
  const hidden = nicheFacts(dentist, {
    insurance: false,
    insurance_names: 'Amil',
  });
  assert.ok(!hidden.some((f) => f.includes('Amil')));
  const choice = nicheFacts(dentist, { first_visit: 'evaluation_free' });
  assert.ok(choice.some((f) => f.includes('Avaliação sem custo')));
});
