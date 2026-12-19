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
  defaultProductKind,
  recommendedObjectives,
} from '../../src/account/business-profile-contract';
import type { BotConfig } from '../../src/shared/types';
import { preactDom } from '../helpers/preact-dom';

const meta: BusinessMeta = {
  panelName: 'Painel',
  presetId: 'agenda_services',
  nicheTemplate: null,
};
const draft = (patch: Partial<BusinessDraft> = {}, cfg: BotConfig | null = null) => ({
  ...draftFromConfig(cfg, meta),
  ...patch,
});

test('O rascunho lê o business_profile e volta para ele sem perder as respostas do nicho e a grade', () => {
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
    niche_answers: { insurance: true, insurance_names: 'Amil', council_number: 'CRO-RJ 12345' },
  };
  const read = draftFromConfig(cfg, { ...meta, nicheTemplate: 'dentist' });
  assert.equal(read.businessName, '', 'marca pessoal usa o nome da pessoa');
  assert.deepEqual(read.parking, ['Estacionamento conveniado', 'Vaga própria']);
  assert.deepEqual(read.nicheAnswers, cfg.niche_answers);
  assert.deepEqual(draftMissing(read), []);

  const payload = businessPayload(read);
  assert.equal(payload.business_name, 'Dra. Ana');
  assert.equal(payload.workspace_name, 'Painel');
  assert.deepEqual(payload.niche_answers, cfg.niche_answers);
  assert.equal(payload.parking, 'Estacionamento conveniado | Vaga própria');
  assert.equal(payload.service_location_details, 'No endereço do negócio.');
  assert.deepEqual(payload.schedule_days, cfg.schedule_days);
  for (const key of ['health', 'doctor_name', 'doctor_cro', 'insurance', 'clinical_rules'])
    assert.equal(Object.hasOwn(payload, key), false, key);

  // Sem respostas do nicho, nada de niche_answers no envio.
  assert.equal(Object.hasOwn(businessPayload(draft()), 'niche_answers'), false);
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
    ['cfgBusinessName'],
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
    assert.equal(dom.byId('wsStepHealth'), null, 'saúde vem do nicho, não de pergunta');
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

test('dentista vê convênio e CRO, salão não vê', () => {
  const base = draft({ team: 'team', businessName: 'Sorriso', description: 'Odontologia.' });
  const dentist = screen(
    { ...base, nicheAnswers: { insurance: false } },
    { nicheTemplate: 'dentist' },
  );
  try {
    const sections = () =>
      Array.from(dentist.container.querySelectorAll('[data-niche-section]'), (el) =>
        el.getAttribute('data-niche-section'),
      );
    assert.deepEqual(sections(), ['insurance', 'visits', 'responsible']);
    assert.ok(dentist.byId('niche-council_number'));
    assert.equal(dentist.byId('niche-insurance_names'), null, 'sem convênio, não pede nomes');
    dentist.pick('niche-insurance', 'yes');
    assert.equal(dentist.value().nicheAnswers.insurance, true);
    assert.ok(dentist.byId('niche-insurance_names'));
    dentist.byId('niche-council_number').value = 'CRO-SP 1';
    dentist
      .byId('niche-council_number')
      .dispatchEvent(new dentist.window.Event('input', { bubbles: true }));
    assert.equal(dentist.value().nicheAnswers.council_number, 'CRO-SP 1');
    // Ordem: nome no painel, perfil, seções do nicho e só depois a operação.
    const cards = Array.from(dentist.container.querySelectorAll('[data-business-card]'), (el) =>
      el.getAttribute('data-business-card'),
    );
    assert.ok(cards.indexOf('profile') < cards.indexOf('niche-insurance'));
    assert.ok(cards.indexOf('niche-responsible') < cards.indexOf('operation'));
  } finally {
    dentist.cleanup();
  }
  const salon = screen(base, { nicheTemplate: 'salon' });
  try {
    assert.equal(salon.container.querySelector('[data-niche-section="insurance"]'), null);
    assert.equal(salon.byId('niche-council_number'), null);
    assert.ok(salon.container.querySelector('[data-niche-section="products"]'));
  } finally {
    salon.cleanup();
  }
});

test('negócio com niche_template antigo abre com o pacote básico, sem erro', () => {
  const dom = screen(draft({ team: 'team' }), { nicheTemplate: 'barbershop' });
  try {
    assert.equal(dom.container.querySelector('[data-niche-section]'), null);
    assert.ok(dom.container.querySelector('[data-business-card="profile"]'));
  } finally {
    dom.cleanup();
  }
});

test('pizzaria continua vendo entrega e retirada', () => {
  const dom = screen(draft({ team: 'team', services: false, offerings: ['physical_products'] }), {
    presetId: 'orders_menu',
    vertical: 'orders',
    services: false,
  });
  try {
    assert.equal(dom.container.querySelector('[data-niche-section]'), null);
    assert.ok(dom.byId('cfgDeliveryDetails'));
  } finally {
    dom.cleanup();
  }
});

test('Restaurante abre em um horário só, dito em Configurações', () => {
  const shop = draftFromConfig(
    { business_name: 'Cantina', team_structure: 'team' },
    { ...meta, presetId: 'orders_menu', vertical: 'orders', services: false },
  );
  assert.deepEqual(draftMissing(shop), [], 'sem horário ainda dá para salvar');
  assert.equal(Object.hasOwn(businessPayload(shop), 'hours_mode'), false);
  const open = { ...shop, hoursMode: 'scheduled' as const };
  assert.equal(businessPayload(open).schedule_days?.length, 7);
  const dom = screen(open, { presetId: 'orders_menu', vertical: 'orders', services: false });
  try {
    assert.match(dom.container.textContent!, /Quando você abre\?/);
    assert.doesNotMatch(dom.container.textContent!, /ficam em Equipe|pausa para almoço/);
  } finally {
    dom.cleanup();
  }
});

test('As ofertas sugerem o tipo do produto e os objetivos de regra', () => {
  const services = { offerings: ['in_person_services' as const] };
  const digital = { offerings: ['digital_products' as const] };
  const mixed = { offerings: ['online_services' as const, 'physical_products' as const] };
  assert.equal(defaultProductKind(digital), 'digital');
  assert.equal(defaultProductKind(mixed), 'physical');
  assert.deepEqual(recommendedObjectives(services), ['booking']);
  assert.deepEqual(recommendedObjectives(mixed), ['booking', 'sales']);
  assert.deepEqual(recommendedObjectives(undefined), []);
});

test('Loja digital esconde endereço até confirmar atendimento local e editor aplica dias úteis mantendo sexta editável', () => {
  const digitalDom = screen(
    draft({
      team: 'team',
      services: false,
      businessName: 'Bela Cursos',
      offerings: ['digital_products'],
      receivesInPerson: false,
    }),
  );
  try {
    assert.ok(digitalDom.byId('cfgReceivesInPerson'));
    assert.equal(digitalDom.byId('cfgAddress'), null);
    assert.equal(digitalDom.byId('businessParking'), null);
    assert.match(digitalDom.byId('businessIdentityPreview').textContent!, /Bela Cursos/);
    digitalDom.byId('cfgReceivesInPerson').click();
    assert.ok(digitalDom.byId('cfgAddress'));
  } finally {
    digitalDom.cleanup();
  }

  const scheduleDom = screen(
    draft({
      team: 'solo',
      soloName: 'Bia',
      hoursMode: 'scheduled',
      schedule: [0, 1, 2, 3, 4, 5, 6].map((day) => ({
        day,
        enabled: day === 6,
        startHour: '10',
        startMinute: '00',
        endHour: '14',
        endMinute: '00',
      })),
    }),
  );
  try {
    scheduleDom.byId('btnApplyWeekdays').click();
    const days = scheduleDom.value().schedule;
    assert.equal(days.find((d) => d.day === 1)?.enabled, true);
    assert.equal(days.find((d) => d.day === 5)?.endHour, '18');
    assert.equal(days.find((d) => d.day === 6)?.enabled, false);
    // Alterar apenas a sexta-feira
    const fridayEnd = scheduleDom.byId('schedule-5-end-hour') as HTMLSelectElement;
    fridayEnd.value = '17';
    fridayEnd.dispatchEvent(new scheduleDom.window.Event('change', { bubbles: true }));
    assert.equal(scheduleDom.value().schedule.find((d) => d.day === 5)?.endHour, '17');
    assert.equal(scheduleDom.value().schedule.find((d) => d.day === 1)?.endHour, '18');
  } finally {
    scheduleDom.cleanup();
  }
});
