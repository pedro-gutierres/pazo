import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSystemPromptParts } from '../../src/attendance/prompt';
import type { BotConfig, CatalogItem } from '../../src/shared/types';
import { api, setup } from '../helpers/account-fixtures';
import { createWorkspace } from '../helpers/attendance-fixtures';

test('Perfil, catálogo e pessoas alimentam o prompt e os horários da Agenda', async () => {
  const { businessDataBlockers } = await import('../../src/account');
  const { checkAppointmentConflict } = await import('../../src/agenda');

  // 1. Prontidão: hours_mode = always satisfaz business_hours mesmo sem texto prévio em hours
  const onlineSoloCfg: BotConfig = {
    business_name: 'Mentoria Solo',
    team_structure: 'solo',
    solo_profile_name: 'Ana Mentora',
    offerings: ['online_services'],
    business_description: 'Mentoria de carreira para quem está mudando de área.',
    hours_mode: 'always',
    online_service_details: 'Atendimento 100% online para todo o Brasil via Google Meet.',
    doctor_name: 'Dr. Oculto',
    clinical_rules: 'Regra clínica antiga',
  };
  const onlineSoloCatalog: CatalogItem[] = [
    {
      id: 'srv-1',
      name: 'Mentoria',
      checked: true,
      kind: 'service',
      modality: 'ambos',
      duration: '1h',
      pricing: 'paid',
      price: '300',
    },
  ];
  assert.deepEqual(businessDataBlockers(onlineSoloCfg, true, onlineSoloCatalog), []);
  // Negócio em equipe não exige cfg.hours nas Configurações (horários vêm dos profissionais na Agenda)
  assert.deepEqual(
    businessDataBlockers(
      {
        business_name: 'Clínica Equipe',
        team_structure: 'team',
        offerings: ['in_person_services'],
        service_location_details: 'No endereço do negócio.',
      },
      true,
      [
        {
          id: 'srv-1',
          name: 'Consulta',
          checked: true,
          kind: 'service',
          modality: 'presencial',
          duration: '30 min',
          pricing: 'paid',
          price: '100',
        },
      ],
    ),
    [],
  );

  // 2. Prompt da IA: só serviços online + solo + sem saúde omite endereço, estacionamento e dados clínicos, e usa bloco de responsável único
  const promptParts = buildSystemPromptParts(
    onlineSoloCfg,
    {
      catalog: onlineSoloCatalog,
      modules: { agenda: true, crm: true, tracking: true, followup: false, health: false },
      professionals: [
        {
          id: 1,
          tenant_id: 't1',
          name: 'Ana Mentora',
          cro_crm: null,
          working_days: '[0,1,2,3,4,5,6]',
          start_hour: '00:00',
          end_hour: '23:59',
          break_start: null,
          break_end: null,
          catalog_scope_json: '{"mode":"all","ids":[]}',
          color: '#10b981',
          active: 1,
          created_at: '2026-01-01',
        },
      ],
      rule: {
        steps: { service_ids: ['srv-1'] },
        behavior: { unfilled_fallback: 'aguardar_especialista', price_strategy: 'a_partir_de' },
      },
    },
    'whatsapp',
  );
  const prompt = `${promptParts.staticPrompt}\n${promptParts.dynamicContext}`;

  assert.match(prompt, /Atendimento individual/);
  assert.match(prompt, /ATENDIMENTO E AGENDA DO RESPONSÁVEL:/);
  assert.match(prompt, /Atendimento presencial ou online/);
  assert.doesNotMatch(prompt, /EQUIPE DE PROFISSIONAIS & AGENDAS INDEPENDENTES:/);
  assert.match(prompt, /Sobre o negócio: Mentoria de carreira para quem está mudando de área\./);
  assert.match(prompt, /O que o negócio oferece: serviços online \(não prometa outros formatos\)/);
  assert.match(prompt, /Atendimento 100% online para todo o Brasil via Google Meet/);
  assert.match(prompt, /Todos os dias, 24 horas/);
  assert.doesNotMatch(prompt, /Rua Presencial Antiga/);
  assert.doesNotMatch(prompt, /Estacionamento próprio gratuito/);
  assert.doesNotMatch(prompt, /Dr\. Oculto/);
  assert.doesNotMatch(prompt, /Regra clínica antiga/);
  assert.doesNotMatch(prompt, /uma pessoa da equipe entrará em contato/);

  const promptFor = (cfg: BotConfig) =>
    buildSystemPromptParts(
      cfg,
      {
        catalog: onlineSoloCatalog,
        modules: { agenda: true, crm: true, tracking: true, followup: false, health: false },
      },
      'whatsapp',
    ).staticPrompt;

  // 2b. Produtos físicos com retirada: mostra endereço e como chegar, sem prometer envio
  const pickupPrompt = promptFor({
    ...onlineSoloCfg,
    offerings: ['online_services', 'physical_products'],
    address: 'Rua Presencial Antiga, 999',
    parking: 'Estacionamento próprio gratuito',
    delivery_details: 'Retirada no endereço do negócio. Não fazemos envio.',
  });
  assert.match(pickupPrompt, /serviços online e produtos físicos/);
  assert.match(pickupPrompt, /Endereço: Rua Presencial Antiga, 999/);
  assert.match(pickupPrompt, /Como chegar e estacionar: Estacionamento próprio gratuito/);
  assert.match(pickupPrompt, /Retirada no endereço do negócio. Não fazemos envio/);

  // 2c. Atendimento presencial no local do cliente: sem endereço nem estacionamento
  const mobilePrompt = promptFor({
    ...onlineSoloCfg,
    offerings: ['in_person_services'],
    service_location_details:
      'No local do cliente. O negócio não recebe clientes num endereço fixo.',
  });
  assert.match(mobilePrompt, /não recebe clientes num endereço fixo/);
  assert.doesNotMatch(mobilePrompt, /Rua Presencial Antiga, 999/);
  assert.doesNotMatch(mobilePrompt, /Estacionamento próprio gratuito/);

  // 2c'. O prompt usa a informação de envio editada pelo dono.
  const shippingPrompt = promptFor({
    ...onlineSoloCfg,
    offerings: ['physical_products'],
    delivery_details: 'Enviamos para todo o Brasil em até 7 dias úteis.',
  });
  assert.match(shippingPrompt, /Entrega de produtos: Enviamos para todo o Brasil/);
  assert.doesNotMatch(shippingPrompt, /Rua Presencial Antiga, 999/);

  // 2d. Solo com marca comercial (solo_identity_mode = 'brand'): exibe nome da marca e responsável pelo atendimento
  const soloBrandPrompt = buildSystemPromptParts(
    {
      ...onlineSoloCfg,
      business_name: 'Estúdio Zen',
      solo_identity_mode: 'brand',
      solo_profile_name: 'Carla Souza',
    },
    {
      catalog: onlineSoloCatalog,
      modules: { agenda: true, crm: true, tracking: true, followup: false, health: false },
    },
    'whatsapp',
  ).staticPrompt;
  assert.match(soloBrandPrompt, /Nome da marca \/ negócio: Estúdio Zen/);
  assert.match(soloBrandPrompt, /responsável pelo atendimento: Carla Souza/);

  // O perfil atualiza o horário quando a Agenda tem uma pessoa ativa.
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Estúdio Híbrido',
      catalog_items: onlineSoloCatalog.map((item) => ({ ...item, modality: 'online' })),
      address: 'Av. Paulista, 1000',
      parking: 'Valet',
    },
  });

  const soloSchedulePatch = await api(
    env,
    '/api/business/config',
    ws.cookie,
    {
      solo_profile_name: 'Carla Solo',
      service_location_details: 'No endereço do negócio.',
      hours_mode: 'scheduled',
      solo_break_enabled: true,
      solo_break_start: '12:00',
      solo_break_end: '13:00',
      schedule_days: [
        {
          day: 0,
          enabled: false,
          startHour: '08',
          startMinute: '00',
          endHour: '18',
          endMinute: '00',
        },
        {
          day: 1,
          enabled: true,
          startHour: '09',
          startMinute: '00',
          endHour: '18',
          endMinute: '00',
        },
        {
          day: 2,
          enabled: true,
          startHour: '09',
          startMinute: '00',
          endHour: '18',
          endMinute: '00',
        },
        {
          day: 3,
          enabled: true,
          startHour: '09',
          startMinute: '00',
          endHour: '18',
          endMinute: '00',
        },
        {
          day: 4,
          enabled: true,
          startHour: '09',
          startMinute: '00',
          endHour: '18',
          endMinute: '00',
        },
        {
          day: 5,
          enabled: true,
          startHour: '09',
          startMinute: '00',
          endHour: '18',
          endMinute: '00',
        },
        {
          day: 6,
          enabled: true,
          startHour: '08',
          startMinute: '00',
          endHour: '12',
          endMinute: '00',
        },
      ],
    },
    'PATCH',
  );
  assert.equal(soloSchedulePatch.status, 200);
  const soloScheduleData = (await soloSchedulePatch.json()) as {
    success: boolean;
    config: BotConfig;
    profileRevision?: string;
  };
  assert.equal(soloScheduleData.success, true);
  assert.ok(soloScheduleData.profileRevision, 'PATCH devolve profileRevision');

  // Escala do profissional é salva explicitamente via /api/professionals (sem syncSoloProfessional implícito)
  const listProsRes = await api(env, '/api/professionals', ws.cookie);
  const listProsData = (await listProsRes.json()) as { professionals: Array<{ id: number }> };
  const soloProfId = listProsData.professionals[0]?.id;
  assert.ok(soloProfId && soloProfId > 0);
  const updateProfSchedule = await api(
    env,
    '/api/professionals',
    ws.cookie,
    {
      id: soloProfId,
      workingDays: [1, 2, 3, 4, 5, 6],
      startHour: '09:00',
      endHour: '18:00',
      breakStart: '12:00',
      breakEnd: '13:00',
      dailyHoursJson: JSON.stringify({
        1: { start: '09:00', end: '18:00' },
        2: { start: '09:00', end: '18:00' },
        3: { start: '09:00', end: '18:00' },
        4: { start: '09:00', end: '18:00' },
        5: { start: '09:00', end: '18:00' },
        6: { start: '08:00', end: '12:00' },
      }),
    },
    'PATCH',
  );
  assert.equal(updateProfSchedule.status, 200);

  // Conflito respeita horário específico de sábado (2030-09-07 é sábado): 10:00 ok, 13:00 fora do expediente!
  const satOk = await checkAppointmentConflict(
    env.DB,
    ws.id,
    '2030-09-07 10:00',
    '1h',
    undefined,
    soloProfId,
  );
  assert.equal(satOk.conflict, false);
  const satLate = await checkAppointmentConflict(
    env.DB,
    ws.id,
    '2030-09-07 13:00',
    '1h',
    undefined,
    soloProfId,
  );
  assert.equal(satLate.conflict, true);
  assert.match(satLate.reason || '', /08:00 às 12:00/);
  // Segunda-feira 2030-09-09 às 12:15 coincide com almoço (12:00-13:00)
  const monLunch = await checkAppointmentConflict(
    env.DB,
    ws.id,
    '2030-09-09 12:15',
    '30 min',
    undefined,
    soloProfId,
  );
  assert.equal(monLunch.conflict, true);
  assert.match(monLunch.reason || '', /12:00 às 13:00/);

  // Alterna para online + always preservando endereço e schedule_days anteriores
  const patchRes = await api(
    env,
    '/api/business/config',
    ws.cookie,
    {
      solo_profile_name: 'Carla Solo',
      hours_mode: 'always',
      online_service_details: 'Via Zoom',
    },
    'PATCH',
  );
  assert.equal(patchRes.status, 200);
  const patchData = (await patchRes.json()) as {
    success: boolean;
    config: BotConfig;
  };
  assert.equal(patchData.success, true);
  assert.deepEqual(patchData.config.offerings, ['online_services']);
  assert.equal(patchData.config.hours_mode, 'always');
  assert.equal(patchData.config.hours, 'Todos os dias, 24 horas');
  assert.equal(
    patchData.config.address,
    'Av. Paulista, 1000',
    'Endereço anterior preservado no banco',
  );
  assert.equal(patchData.config.schedule_days?.length, 7, 'Grade anterior preservada no banco');

  const addSecond = await api(
    env,
    '/api/professionals',
    ws.cookie,
    { name: 'Segundo Profissional', workingDays: [1, 2, 3], startHour: '08:00', endHour: '18:00' },
    'POST',
  );
  assert.equal(addSecond.status, 200);
  const nowTeam = await api(env, '/api/business/config', ws.cookie);
  assert.equal(((await nowTeam.json()) as { config: BotConfig }).config.team_structure, 'team');
  const oldField = await api(
    env,
    '/api/business/config',
    ws.cookie,
    { team_structure: 'solo' },
    'PATCH',
  );
  assert.equal(oldField.status, 400);
});
