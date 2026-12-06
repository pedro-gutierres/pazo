import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  type BusinessDraft,
  type BusinessMeta,
  businessPayload,
  draftFromConfig,
  draftMissing,
  draftRecommended,
  joinPt,
} from '../../src/client/business/business-draft';
import { BusinessSettingsScreen } from '../../src/client/business/business-screen';
import {
  defaultCatalogSection,
  defaultProductKind,
  recommendedObjectives,
} from '../../src/account/business-profile-contract';
import { canonicalDashboardTab } from '../../src/shared/dashboard-navigation';
import type { BotConfig } from '../../src/shared/types';
import { preactDom } from '../helpers/preact-dom';

const meta: BusinessMeta = { panelName: 'Painel', health: false, activeProfessionalsCount: 1 };
const draft = (patch: Partial<BusinessDraft> = {}, cfg: BotConfig | null = null) => ({
  ...draftFromConfig(cfg, meta),
  ...patch,
});

test('O rascunho lê o business_profile e volta para ele sem perder registro, convênio e grade', () => {
  const cfg: BotConfig = {
    business_name: 'Dra. Ana',
    business_description: 'Odontologia estética.',
    team_structure: 'solo',
    solo_identity_mode: 'personal',
    solo_profile_name: 'Dra. Ana',
    offerings: ['in_person_services'],
    in_person_location: 'own_place',
    address: 'Rua das Flores, 10',
    parking: 'Estacionamento conveniado | Vaga própria',
    hours_mode: 'scheduled',
    schedule_days: [0, 1, 2, 3, 4, 5, 6].map((day) => ({
      day,
      enabled: day === 2,
      startHour: '09',
      startMinute: '30',
      endHour: '17',
      endMinute: '00',
    })),
    doctor_cro: 'CRO-RJ 12345',
    insurance: 'Atendemos planos e convênios: Amil, SulAmérica',
  };
  const read = draftFromConfig(cfg, { ...meta, health: true });
  assert.equal(read.health, 'yes');
  assert.equal(read.businessName, '', 'marca pessoal usa o nome da pessoa');
  assert.deepEqual(read.parking, ['Estacionamento conveniado', 'Vaga própria']);
  assert.equal(read.councilType, 'CRO');
  assert.equal(read.councilState, 'RJ');
  assert.equal(read.councilNumber, '12345');
  assert.equal(read.insuranceMode, 'Atendemos planos e convênios');
  assert.equal(read.insuranceNames, 'Amil, SulAmérica');
  assert.deepEqual(draftMissing(read), []);

  const payload = businessPayload(read);
  assert.equal(payload.business_name, 'Dra. Ana');
  assert.equal(payload.workspace_name, 'Painel');
  assert.equal(payload.health, true);
  assert.equal(payload.doctor_name, 'Dra. Ana');
  assert.equal(payload.doctor_cro, 'CRO-RJ 12345');
  assert.equal(payload.insurance, 'Atendemos planos e convênios: Amil, SulAmérica');
  assert.equal(payload.parking, 'Estacionamento conveniado | Vaga própria');
  assert.equal(payload.in_person_location, 'own_place');
  assert.deepEqual(payload.schedule_days, cfg.schedule_days);

  // Sem um tipo de serviço, a saúde some do envio, mesmo marcada antes.
  const products = businessPayload({ ...read, offerings: ['digital_products'] });
  assert.equal(products.health, false);
  for (const key of ['doctor_name', 'doctor_cro', 'insurance', 'address', 'in_person_location'])
    assert.equal(Object.hasOwn(products, key), false, key);
});

test('Só envia os blocos que estão à vista: o resto fica guardado no negócio', () => {
  const base = draft({
    team: 'team',
    businessName: 'Loja Bela',
    description: 'Cosméticos naturais.',
    offerings: ['physical_products'],
    delivery: ['pickup'],
    deliveryDetails: 'Texto que não vale para retirada',
    address: '  Rua A, 1  ',
    hoursMode: 'always',
    holiday: true,
  });
  const pickup = businessPayload(base);
  assert.deepEqual(pickup.product_delivery, ['pickup']);
  assert.equal(pickup.address, 'Rua A, 1');
  assert.equal(Object.hasOwn(pickup, 'delivery_details'), false);
  assert.equal(Object.hasOwn(pickup, 'delay_tolerance'), false, 'só produto não tem atraso');
  assert.equal(Object.hasOwn(pickup, 'hours_mode'), false, 'equipe usa a agenda de cada um');
  assert.equal(pickup.holiday_service, true);

  const shipping = businessPayload({ ...base, delivery: ['shipping'], deliveryDetails: '  ' });
  assert.equal(shipping.delivery_details, null);
  assert.equal(Object.hasOwn(shipping, 'address'), false);
});

test('O que falta para salvar segue a ordem das perguntas e o resto vira recomendação', () => {
  assert.deepEqual(
    draftMissing(draft()).map((item) => item.field),
    ['wsStepTeam'],
  );
  const solo = draft({ team: 'solo' });
  assert.deepEqual(
    draftMissing(solo).map((item) => item.label),
    ['o que o negócio oferece', 'seu nome', 'o que o negócio faz', 'como funcionam seus horários'],
  );
  const services = draft({
    team: 'solo',
    offerings: ['in_person_services', 'physical_products'],
    soloName: 'Ana',
    description: 'Estúdio de pilates.',
    hoursMode: 'scheduled',
    breakEnabled: true,
    breakStart: '13:00',
    breakEnd: '12:00',
  });
  assert.deepEqual(
    draftMissing(services).map((item) => item.field),
    ['wsStepHealth', 'wsStepInPerson', 'wsStepDelivery', 'cfgSoloBreakStart'],
  );
  const ready = {
    ...services,
    health: 'no' as const,
    inPersonLocation: 'own_place' as const,
    delivery: ['shipping' as const],
    breakEnabled: false,
  };
  assert.deepEqual(draftMissing(ready), []);
  assert.deepEqual(draftRecommended(ready), ['área de entrega', 'endereço completo']);
  assert.equal(joinPt(['a', 'b', 'c']), 'a, b e c');
});

function screen(initial: BusinessDraft, metaPatch: Partial<BusinessMeta> = {}) {
  const dom = preactDom();
  let current = initial;
  const saves: number[] = [];
  const draw = () =>
    render(
      h(BusinessSettingsScreen, {
        state: {
          draft: current,
          meta: { ...meta, ...metaPatch },
          dirty: true,
          saving: false,
          error: '',
        },
        actions: {
          onChange: (patch) => {
            current = { ...current, ...patch };
            draw();
          },
          onSave: () => saves.push(1),
        },
      }),
      dom.container,
    );
  draw();
  const byId = (id: string) => dom.document.getElementById(id) as any;
  const pick = (name: string, value: string) =>
    (dom.container.querySelector(`input[name="${name}"][value="${value}"]`) as any).click();
  return { ...dom, byId, pick, saves, value: () => current };
}

test('A tela abre pergunta por pergunta e adapta os textos a quem trabalha sozinho', () => {
  const dom = screen(draft());
  try {
    assert.ok(dom.byId('wsStepTeam'));
    assert.equal(dom.byId('wsStepOfferings'), null);
    assert.equal(dom.container.querySelector('[data-business-card="operation"]'), null);
    dom.pick('wsTeamStructure', 'team');
    assert.match(dom.byId('wsStepOfferings').textContent, /O que o seu negócio oferece\?/);
    dom.pick('wsTeamStructure', 'solo');
    assert.match(dom.byId('wsStepOfferings').textContent, /O que você oferece aos seus clientes\?/);

    // Os cartões guardam a ordem oficial, não a ordem dos cliques.
    dom.pick('offerings', 'digital_products');
    dom.pick('offerings', 'in_person_services');
    assert.deepEqual(dom.value().offerings, ['in_person_services', 'digital_products']);
    assert.ok(
      dom.container
        .querySelector('[data-offering="in_person_services"]')!
        .className.includes('border-pz-primary'),
    );
    assert.match(dom.byId('wsStepHealth').textContent, /Você atua na área da saúde\?/);
    assert.ok(dom.byId('wsStepHealth').querySelector('[data-pazo-help]'));
    assert.match(dom.byId('cfgBusinessDescription').placeholder, /Estúdio de pilates/);
    assert.equal(dom.byId('cfgBusinessName'), null, 'marca pessoal não pede nome de marca');
    dom.pick('wsSoloIdentityMode', 'brand');
    assert.ok(dom.byId('cfgBusinessName'));

    dom.pick('wsInPersonLocation', 'both');
    assert.ok(dom.byId('cfgAddress'));
    assert.ok(dom.byId('businessParking'));
    dom.pick('wsInPersonLocation', 'client_place');
    assert.equal(dom.byId('cfgAddress'), null);

    dom.pick('offerings', 'physical_products');
    dom.pick('wsProductDelivery', 'pickup');
    assert.ok(dom.byId('cfgAddress'), 'retirada precisa do endereço');
    assert.equal(dom.byId('cfgDeliveryDetails'), null);
    dom.pick('wsProductDelivery', 'shipping');
    assert.match(dom.byId('cfgDeliveryDetails-hint').textContent, /cadastro dele no Catálogo/);

    dom.pick('wsHoursMode', 'scheduled');
    assert.deepEqual(
      Array.from(dom.container.querySelectorAll('[data-training-day] label'), (label) =>
        label.textContent!.trim(),
      ),
      [
        'Segunda-feira',
        'Terça-feira',
        'Quarta-feira',
        'Quinta-feira',
        'Sexta-feira',
        'Sábado',
        'Domingo',
      ],
    );
    const sunday = dom.container.querySelector('[data-training-day="0"]')!;
    assert.match(sunday.textContent!, /Fechado/);
    (sunday.querySelector('input[type="checkbox"]') as any).click();
    assert.equal(dom.value().schedule.find((day) => day.day === 0)!.enabled, true);
  } finally {
    dom.cleanup();
  }
});

test('Saúde da equipe pede responsável e registro; convênios só pedem nomes quando atende planos', () => {
  const dom = screen(
    draft({
      team: 'team',
      offerings: ['online_services'],
      health: 'yes',
      businessName: 'Clínica Vida',
      description: 'Psicologia.',
    }),
  );
  try {
    const health = dom.container.querySelector('[data-business-card="health"]')!;
    assert.match(health.textContent!, /Responsável técnico/);
    assert.equal(dom.byId('trainingCouncilState'), null);
    assert.equal(dom.byId('trainingInsuranceNames'), null);
    dom.byId('trainingCouncilType').value = 'CRM';
    dom
      .byId('trainingCouncilType')
      .dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.equal(dom.value().councilType, 'CRM');
    assert.ok(dom.byId('trainingCouncilState'));
    assert.ok(dom.byId('trainingCouncilNumber'));
    dom.byId('trainingInsuranceMode').value = 'Atendemos planos e convênios';
    dom
      .byId('trainingInsuranceMode')
      .dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.ok(dom.byId('trainingInsuranceNames'));
    dom.pick('wsHealthMode', 'no');
    assert.equal(dom.container.querySelector('[data-business-card="health"]'), null);
  } finally {
    dom.cleanup();
  }
});

test('A barra de salvar explica o que falta e trava o solo com mais de um profissional', () => {
  const dom = screen(draft({ team: 'solo' }), { activeProfessionalsCount: 3 });
  try {
    assert.match(dom.byId('wsSoloBlockedNotice').textContent, /Agenda → Profissionais/);
    assert.equal(dom.byId('btnSaveBusinessConfig').disabled, true);
    assert.equal(dom.byId('businessSaveStatus').textContent, 'Resolva o aviso acima para salvar.');
    dom.pick('wsTeamStructure', 'team');
    assert.equal(dom.byId('btnSaveBusinessConfig').disabled, false);
    assert.equal(
      dom.byId('businessSaveStatus').textContent,
      'Para salvar, falta informar o que o negócio oferece, o nome do negócio e o que o negócio faz.',
    );
    dom
      .byId('businessConfigForm')
      .dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(dom.saves.length, 1);
  } finally {
    dom.cleanup();
  }
});

test('As ofertas sugerem a seção do Catálogo, o tipo do produto e os objetivos de regra', () => {
  const services = { offerings: ['in_person_services' as const] };
  const digital = { offerings: ['digital_products' as const] };
  const mixed = { offerings: ['online_services' as const, 'physical_products' as const] };
  assert.equal(defaultCatalogSection(services), 'service');
  assert.equal(defaultCatalogSection(mixed), 'product');
  assert.equal(defaultCatalogSection(null), 'product');
  assert.equal(canonicalDashboardTab('offers', services), 'catalogo/servicos');
  assert.equal(canonicalDashboardTab('offers'), 'catalogo/produtos');
  assert.equal(defaultProductKind(digital), 'digital');
  assert.equal(defaultProductKind(mixed), 'physical');
  assert.deepEqual(recommendedObjectives(services), ['schedule_service']);
  assert.deepEqual(recommendedObjectives(mixed), ['schedule_service', 'sell_link']);
  assert.deepEqual(recommendedObjectives(undefined), []);
});
