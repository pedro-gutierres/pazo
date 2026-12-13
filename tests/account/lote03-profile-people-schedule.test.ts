import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkAppointmentConflict,
  createAppointment,
  freeSlotsOnDay,
  saveExternalBusyDays,
} from '../../src/agenda';
import { buildBusinessSection } from '../../src/attendance/prompt/business';
import { buildCatalogSection } from '../../src/attendance/prompt/prompt-catalog';
import { serviceAdvancePayment, serviceDepositCents } from '../../src/catalog';
import type { BotConfig, CatalogItem, ProfessionalRecord } from '../../src/shared/types';
import { tenantAccessFixture } from '../helpers/tenant-access';

test('T07: apelido independente do nome na IA, marca preserva pessoal, conflito de revisão e contexto digital/misto', async (t) => {
  const fixture = await tenantAccessFixture(t);
  const setupRes = await fixture.owner.call('PATCH', '/api/business/config', {
    business_name: 'Studio Bela',
    solo_identity_mode: 'brand',
    solo_profile_name: 'Bia Alves',
    address: 'Rua das Flores, 100',
    parking: 'Estacionamento próprio gratuito',
    service_location_details: 'Atendimento presencial no salão.',
    online_service_details: 'Atendimento online por vídeo.',
    delivery_details: 'Entrega por motoboy.',
  });
  assert.equal(setupRes.status, 200, await setupRes.clone().text());

  // 1. Ler profileRevision e alterar apenas o apelido interno (tenants.name)
  const get1 = await fixture.owner.call('GET', '/api/business/config');
  assert.equal(get1.status, 200);
  const body1 = (await get1.json()) as { config: BotConfig; profileRevision?: string };
  assert.ok(body1.profileRevision);

  const patchNick = await fixture.owner.call('PATCH', '/api/business/config', {
    workspace_name: 'Studio Bela - Matriz Interna',
    expectedRevision: body1.profileRevision,
  });
  assert.equal(patchNick.status, 200);
  const nickBody = (await patchNick.json()) as { config: BotConfig; profileRevision?: string };
  assert.equal(nickBody.config.business_name, 'Studio Bela', 'apelido não sobrescreve marca na IA');
  assert.equal(
    nickBody.config.solo_profile_name,
    'Bia Alves',
    'alterar marca/apelido não apaga nome pessoal',
  );
  assert.notEqual(nickBody.profileRevision, body1.profileRevision);

  // 2. Enviar revisão antiga retorna 409 PROFILE_CONFLICT sem sobrescrever
  const stalePatch = await fixture.owner.call('PATCH', '/api/business/config', {
    address: 'Rua Nova, 999',
    expectedRevision: body1.profileRevision,
  });
  assert.equal(stalePatch.status, 409);
  const staleErr = (await stalePatch.json()) as { code?: string };
  assert.equal(staleErr.code, 'PROFILE_CONFLICT');

  // 3. Prompt em loja digital não expõe endereço, estacionamento, entrega nem atendimento presencial
  const digitalPrompt = buildBusinessSection(
    {
      ...nickBody.config,
      offerings: ['digital_products'],
    },
    undefined,
    false,
  ).join('\n');
  assert.match(digitalPrompt, /Studio Bela/);
  assert.doesNotMatch(digitalPrompt, /Studio Bela - Matriz Interna/);
  assert.doesNotMatch(digitalPrompt, /Rua das Flores/);
  assert.doesNotMatch(digitalPrompt, /Estacionamento/);
  assert.doesNotMatch(digitalPrompt, /motoboy/);
  assert.doesNotMatch(digitalPrompt, /Atendimento presencial/);

  // 4. Prompt em negócio misto (serviços online + presenciais) informa só modalidades pertinentes
  const mixedPrompt = buildBusinessSection(
    {
      ...nickBody.config,
      offerings: ['in_person_services', 'online_services'],
    },
    undefined,
    false,
  ).join('\n');
  assert.match(mixedPrompt, /Rua das Flores/);
  assert.match(mixedPrompt, /Atendimento presencial/);
  assert.match(mixedPrompt, /Atendimento online/);
  assert.doesNotMatch(mixedPrompt, /motoboy/, 'sem produto físico, não expõe entrega');
});

test('T08: profissional sem login, pessoa sem escala, responsável distinto, CRO intacto e limpeza ao inativar', async (t) => {
  const fixture = await tenantAccessFixture(t);
  fixture.db.sqlite
    .prepare('UPDATE tenants SET preset_id=?, niche_template=? WHERE id=?')
    .run('agenda_services', 'dentist', fixture.owner.id);

  // 1. Criar profissional com CRO sem login
  const createPro = await fixture.owner.call('POST', '/api/professionals', {
    name: 'Dra. Bia',
    croCrm: 'CRO-SP 44120',
    roles: ['resource'],
    workingDays: [1, 2, 3, 4, 5],
    startHour: '09:00',
    endHour: '18:00',
    breakStart: '12:00',
    breakEnd: '13:00',
  });
  assert.equal(createPro.status, 200, await createPro.clone().text());
  const { id: proId } = (await createPro.json()) as { id: number };
  assert.ok(proId > 0);

  // 2. Criar pessoa responsável/atendente sem escala (roles: ['handoff']) mesmo com Agenda ativa
  const createResponsible = await fixture.owner.call('POST', '/api/professionals', {
    name: 'Carla Recepção',
    roles: ['handoff'],
  });
  assert.equal(createResponsible.status, 200, await createResponsible.clone().text());
  const { id: respId } = (await createResponsible.json()) as { id: number };
  assert.ok(respId > 0);
  assert.notEqual(respId, proId);

  const scheduleCheck = await fixture.env.DB.prepare(
    'SELECT person_id FROM agenda_schedules WHERE tenant_id = ?1 AND person_id = ?2',
  )
    .bind(fixture.owner.id, respId)
    .first();
  assert.equal(scheduleCheck, null, 'pessoa somente de repasse não ganha expediente fictício');

  // 3. Referenciar responsável diferente do profissional e apresentação pessoal no perfil
  const setRefs = await fixture.owner.call('PATCH', '/api/business/config', {
    solo_identity_mode: 'personal',
    presentation_person_id: proId,
    responsible_person_id: respId,
  });
  assert.equal(setRefs.status, 200, await setRefs.clone().text());
  const refsData = (await setRefs.json()) as { config: BotConfig };
  assert.equal(refsData.config.presentation_person_id, proId);
  assert.equal(refsData.config.responsible_person_id, respId);

  // 4. Editar horários de Dra. Bia e verificar que CRO permanece intacto
  const editHours = await fixture.owner.call('PATCH', '/api/professionals', {
    id: proId,
    startHour: '08:00',
    endHour: '17:00',
  });
  assert.equal(editHours.status, 200, await editHours.clone().text());

  const listRes = await fixture.owner.call('GET', '/api/professionals');
  const listData = (await listRes.json()) as { professionals: ProfessionalRecord[] };
  const bia = listData.professionals.find((p) => p.id === proId);
  const carla = listData.professionals.find((p) => p.id === respId);
  assert.equal(bia?.cro_crm, 'CRO-SP 44120', 'CRO preservado ao editar horários');
  assert.equal(bia?.start_hour, '08:00');
  assert.equal(carla?.has_schedule, false);

  // 5. Desativar pessoa referenciada remove referências do perfil e volta apresentação para marca
  const deactivatePro = await fixture.owner.call('PATCH', '/api/professionals', {
    id: proId,
    active: false,
  });
  assert.equal(deactivatePro.status, 200);
  const deactivateResp = await fixture.owner.call('PATCH', '/api/professionals', {
    id: respId,
    active: false,
  });
  assert.equal(deactivateResp.status, 200);

  const afterConfig = await fixture.owner.call('GET', '/api/business/config');
  const afterData = (await afterConfig.json()) as { config: BotConfig };
  assert.equal(afterData.config.presentation_person_id, undefined);
  assert.equal(afterData.config.responsible_person_id, undefined);
  assert.equal(afterData.config.solo_identity_mode, 'brand');
});

test('T09: dias úteis + sexta customizada, endereço independente da escala, IA 24h sem vaga de madrugada, bloqueio/intervalo/Google/conflito', async (t) => {
  const fixture = await tenantAccessFixture(t);
  fixture.db.sqlite
    .prepare('UPDATE tenants SET preset_id=?, niche_template=? WHERE id=?')
    .run('agenda_services', 'salon', fixture.owner.id);

  // Criar Bia com seg-qui 09-18 e sexta 09-17, pausa 12-13
  const createBia = await fixture.owner.call('POST', '/api/professionals', {
    name: 'Bia',
    workingDays: [1, 2, 3, 4, 5],
    startHour: '09:00',
    endHour: '18:00',
    breakStart: '12:00',
    breakEnd: '13:00',
    dailyHoursJson: JSON.stringify({
      1: { start: '09:00', end: '18:00' },
      2: { start: '09:00', end: '18:00' },
      3: { start: '09:00', end: '18:00' },
      4: { start: '09:00', end: '18:00' },
      5: { start: '09:00', end: '17:00' },
    }),
  });
  assert.equal(createBia.status, 200, await createBia.clone().text());
  const { id: biaId } = (await createBia.json()) as { id: number };

  // Alterar endereço e hours_mode='always' no perfil não altera a escala da profissional
  const patchAddr = await fixture.owner.call('PATCH', '/api/business/config', {
    address: 'Rua Nova, 200',
    hours_mode: 'always',
  });
  assert.equal(patchAddr.status, 200);

  const listAfter = await fixture.owner.call('GET', '/api/professionals');
  const { professionals } = (await listAfter.json()) as { professionals: ProfessionalRecord[] };
  const bia = professionals.find((p) => p.id === biaId)!;
  assert.equal(bia.start_hour, '09:00');
  assert.equal(bia.end_hour, '18:00');

  // Prompt com hours_mode='always' não promete vagas 24h/madrugada e preserva expediente da Bia
  const prompt = buildBusinessSection(
    { business_name: 'Studio Bela', team_structure: 'solo', hours_mode: 'always' },
    { professionals: [bia], catalog: [] },
    true,
  ).join('\n');
  assert.match(prompt, /nunca crie vagas de madrugada/);
  assert.match(prompt, /09:00 às 17:00/);
  assert.match(prompt, /Intervalo: 12:00 às 13:00/);

  // Data futura fixa: 2030-05-10 é sexta-feira
  const friday = '2030-05-10';
  const tenantId = fixture.owner.id;
  // Madrugada (03:00) e após expediente da sexta (17:00) bloqueados mesmo com hours_mode='always'
  const overnight = await checkAppointmentConflict(
    fixture.env.DB,
    tenantId,
    `${friday} 03:00`,
    '60 min',
    undefined,
    biaId,
  );
  assert.equal(overnight.conflict, true);
  const afterFriday = await checkAppointmentConflict(
    fixture.env.DB,
    tenantId,
    `${friday} 17:00`,
    '60 min',
    undefined,
    biaId,
  );
  assert.equal(afterFriday.conflict, true);

  // Intervalo (12:00) bloqueado
  const lunch = await checkAppointmentConflict(
    fixture.env.DB,
    tenantId,
    `${friday} 12:00`,
    '60 min',
    undefined,
    biaId,
  );
  assert.equal(lunch.conflict, true);

  // Bloqueio manual (10:00–11:00)
  const blockRes = await fixture.owner.call('POST', '/api/agenda/blocks', {
    professionalId: biaId,
    startsAt: `${friday} 10:00`,
    endsAt: `${friday} 11:00`,
  });
  assert.equal(blockRes.status, 201, await blockRes.clone().text());
  const blocked = await checkAppointmentConflict(
    fixture.env.DB,
    tenantId,
    `${friday} 10:00`,
    '60 min',
    undefined,
    biaId,
  );
  assert.equal(blocked.conflict, true);

  // Ocupado externo do Google (11:00–12:00) com conexão Google ativa
  const nowSec = Math.floor(Date.now() / 1000);
  fixture.db.sqlite
    .prepare(
      `INSERT INTO integration_connections
         (tenant_id, provider, person_id, status, external_account_id, display_label, created_at, updated_at)
       VALUES (?, 'google_calendar', ?, 'connected', 'bia@example.com', 'Bia Google', ?, ?)`,
    )
    .run(tenantId, biaId, nowSec, nowSec);
  await saveExternalBusyDays(
    fixture.env.DB,
    tenantId,
    biaId,
    new Map([[friday, [['11:00', '12:00']]]]),
    Date.now(),
  );
  const googleBusy = await checkAppointmentConflict(
    fixture.env.DB,
    tenantId,
    `${friday} 11:00`,
    '60 min',
    undefined,
    biaId,
  );
  assert.equal(googleBusy.conflict, true);
  assert.match(googleBusy.reason ?? '', /Google/);

  // Reserva real às 14:00 + conflito simultâneo no mesmo horário
  const firstBooking = await createAppointment(
    fixture.env.DB,
    tenantId,
    '5511999990001',
    'Cliente 1',
    'Corte',
    `${friday} 14:00`,
    'scheduled',
    '',
    '60 min',
    biaId,
    'Bia',
  );
  assert.equal(firstBooking.success, true, firstBooking.message);

  const concurrentBooking = await createAppointment(
    fixture.env.DB,
    tenantId,
    '5511999990002',
    'Cliente 2',
    'Corte',
    `${friday} 14:00`,
    'scheduled',
    '',
    '60 min',
    biaId,
    'Bia',
  );
  assert.equal(concurrentBooking.success, false);
  assert.equal(concurrentBooking.conflict, true);

  // 16:00 na sexta continua livre; 03:00, 10:00, 11:00, 12:00, 14:00, 17:00 não aparecem
  const slotGroups = await freeSlotsOnDay(fixture.env.DB, tenantId, [bia], '60 min', friday);
  const slots = slotGroups[0]?.times ?? [];
  assert.ok(slots.includes('16:00'), `16:00 deve estar livre, obtido: ${slots.join(', ')}`);
  for (const unavailable of ['03:00', '10:00', '11:00', '12:00', '14:00', '17:00']) {
    assert.equal(slots.includes(unavailable), false, `${unavailable} não pode aparecer livre`);
  }
});

test('T10: sinal por serviço (Corte sem sinal, Escova R$ 30), grátis/aberto sem percentual, pedido de esclarecimento e recálculo', async () => {
  const corte: CatalogItem = {
    id: 'corte',
    kind: 'service',
    name: 'Corte',
    duration: '60 min',
    pricing: 'paid',
    price_type: 'fixed',
    price: '80.00',
    price_cents: 8000,
    currency: 'BRL',
    modality: 'presencial',
    deposit_percent: 0,
  };
  const escova: CatalogItem = {
    id: 'escova',
    kind: 'service',
    name: 'Escova',
    duration: '45 min',
    pricing: 'paid',
    price_type: 'fixed',
    price: '100.00',
    price_cents: 10000,
    currency: 'BRL',
    modality: 'presencial',
    deposit_percent: 30,
    payment_methods: ['Pix'],
  };
  const avaliacaoGratis: CatalogItem = {
    id: 'gratis',
    kind: 'service',
    name: 'Avaliação gratuita',
    duration: '30 min',
    pricing: 'free',
    price_type: 'fixed',
    deposit_percent: 30,
  };
  const precoAberto: CatalogItem = {
    id: 'aberto',
    kind: 'service',
    name: 'Coloração sob avaliação',
    duration: '90 min',
    pricing: 'paid',
    price_type: 'quote',
    price: '200.00',
    price_cents: 20000,
    deposit_percent: 30,
  };

  assert.equal(serviceDepositCents(corte), null);
  assert.equal(serviceAdvancePayment(corte), undefined);

  assert.equal(serviceDepositCents(escova), 3000);
  assert.match(serviceAdvancePayment(escova) ?? '', /30%.*R\$ 30,00/);

  // Grátis e preço aberto nunca calculam nem exibem sinal percentual
  assert.equal(serviceDepositCents(avaliacaoGratis), null);
  assert.equal(serviceAdvancePayment(avaliacaoGratis), undefined);
  assert.equal(serviceDepositCents(precoAberto), null);
  assert.equal(serviceAdvancePayment(precoAberto), undefined);

  // Prompt com serviços mistos inclui regra de pedir esclarecimento quando cliente não especifica serviço
  const prompt = buildCatalogSection([corte, escova], undefined, true, false).join('\n');
  assert.match(prompt, /Escova[^\n]*R\$ 30,00/);
  assert.doesNotMatch(prompt, /Corte[^\n]*Sinal/);
  assert.match(prompt, /pergunte primeiro qual serviço/i);

  // Mudança de preço recalcula imediatamente o valor do sinal
  const escovaReajustada: CatalogItem = { ...escova, price: '120.00', price_cents: 12000 };
  assert.equal(serviceDepositCents(escovaReajustada), 3600);
  assert.match(serviceAdvancePayment(escovaReajustada) ?? '', /R\$ 36,00/);
  assert.doesNotMatch(serviceAdvancePayment(escovaReajustada) ?? '', /R\$ 30,00/);
});
