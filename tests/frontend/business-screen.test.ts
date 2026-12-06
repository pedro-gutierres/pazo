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

const meta: BusinessMeta = { panelName: 'Painel', health: false };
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
    service_location_details: 'No endereço do negócio.',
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
  assert.equal(payload.service_location_details, 'No endereço do negócio.');
  assert.deepEqual(payload.schedule_days, cfg.schedule_days);

  // Sem um tipo de serviço, a saúde some do envio, mesmo marcada antes.
  const products = businessPayload({ ...read, services: false, offerings: ['digital_products'] });
  assert.equal(products.health, false);
  for (const key of ['doctor_name', 'doctor_cro', 'insurance', 'team_structure', 'offerings'])
    assert.equal(Object.hasOwn(products, key), false, key);
});

test('Loja salva endereço e entrega sem pedir classificação das ofertas', () => {
  const payload = businessPayload(
    draft({
      team: 'team',
      services: false,
      businessName: 'Loja Bela',
      description: 'Cosméticos naturais.',
      offerings: ['physical_products'],
      deliveryDetails: 'Retirada na loja ou envio pelos Correios.',
      address: '  Rua A, 1  ',
      holiday: true,
    }),
  );
  assert.equal(payload.address, 'Rua A, 1');
  assert.equal(payload.delivery_details, 'Retirada na loja ou envio pelos Correios.');
  assert.equal(payload.holiday_service, true);
  for (const key of [
    'offerings',
    'product_delivery',
    'team_structure',
    'delay_tolerance',
    'hours_mode',
  ])
    assert.equal(Object.hasOwn(payload, key), false, key);
});

test('O rascunho pede os dados do negócio e verifica intervalos inválidos', () => {
  assert.deepEqual(
    draftMissing(draft()).map(({ field }) => field),
    ['cfgBusinessName', 'cfgBusinessDescription'],
  );
  const solo = draft({
    team: 'solo',
    soloName: 'Ana',
    description: 'Estúdio de pilates.',
    hoursMode: 'scheduled',
    breakEnabled: true,
    breakStart: '13:00',
    breakEnd: '12:00',
  });
  assert.deepEqual(
    draftMissing(solo).map(({ field }) => field),
    ['cfgSoloBreakStart'],
  );
  assert.deepEqual(draftMissing({ ...solo, breakEnabled: false }), []);
  assert.deepEqual(draftRecommended({ ...solo, breakEnabled: false }), []);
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

test('A tela adapta os campos à pessoa da Agenda e aos itens do Catálogo', () => {
  const dom = screen(
    draft({ team: 'solo', offerings: ['in_person_services', 'physical_products'] }),
  );
  try {
    for (const id of ['wsStepTeam', 'wsStepOfferings', 'wsStepInPerson', 'wsStepDelivery'])
      assert.equal(dom.byId(id), null);
    assert.match(dom.byId('wsStepHealth').textContent, /Você atua na área da saúde\?/);
    assert.ok(dom.byId('wsStepHealth').querySelector('[data-pazo-help]'));
    assert.match(dom.byId('cfgBusinessDescription').placeholder, /Estúdio de pilates/);
    assert.equal(dom.byId('cfgBusinessName'), null, 'marca pessoal não pede nome de marca');
    dom.pick('wsSoloIdentityMode', 'brand');
    assert.ok(dom.byId('cfgBusinessName'));

    for (const id of [
      'cfgAddress',
      'businessParking',
      'cfgServiceLocationDetails',
      'cfgDeliveryDetails',
    ])
      assert.ok(dom.byId(id));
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
  assert.deepEqual(recommendedObjectives(services), ['booking']);
  assert.deepEqual(recommendedObjectives(mixed), ['booking', 'sales']);
  assert.deepEqual(recommendedObjectives(undefined), []);
});
