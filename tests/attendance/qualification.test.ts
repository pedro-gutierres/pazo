import assert from 'node:assert/strict';
import test from 'node:test';
import {
  claudeText,
  claudeToolUse,
  lastToolResult,
  withQualificationEvidence,
} from '../helpers/rule-fixtures';
import { api, immediate, setup } from '../helpers/account-fixtures';
import {
  baseCatalog,
  createRule,
  createWorkspace,
  mockExternal,
  runInbound,
  setChannelFunnel,
  switchAttendanceType,
} from '../helpers/attendance-fixtures';

test('Qualificação e Reunião (qualify_handoff) valida evidências, closers, +3h, preferência, room_link e fora do expediente', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Consultoria Alfa',
      hours: 'Segunda a sexta, 09h às 18h',
      catalog_items: baseCatalog(),
    },
    professionals: [
      {
        name: 'Atendente Comum',
        workingDays: [0, 1, 2, 3, 4, 5, 6],
        startHour: '08:00',
        endHour: '18:00',
      },
      {
        name: 'Closer Oficial',
        workingDays: [0, 1, 2, 3, 4, 5, 6],
        startHour: '09:00',
        endHour: '17:00',
      },
    ],
  });
  const [_regularPro, closerId] = ws.professionalIds;
  const outsideInstruction =
    'Nosso closer atende das 09h às 17h; deixe seu melhor horário dentro desse expediente.';

  switchAttendanceType(db, ws.id, 'consultive');
  const meetingFunnel = await createRule(env, ws.cookie, 'Qualificação Reunião +3h', {
    steps: {
      qualification_questions: ['Qual é o tamanho da sua empresa?', 'Qual problema quer resolver?'],
      attendance_mode: 'local_agenda_with_room_link',
      service_id: 'reuniao',
      professional_ids: [closerId],
      scheduling_policy: 'earliest_available',
      room_link: 'https://meet.example.test/sala-vip',
      outside_hours_instruction: outsideInstruction,
    },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: meetingFunnel.id });

  // Turno 1A: bloqueios antes de qualificar (oferecer_horario_reuniao e transferir_para_equipe)
  const preQualMock = mockExternal((body, call) => {
    const prompt = body.system.map((b: any) => b.text).join('\n');
    assert.match(prompt, /Closer Oficial/);
    assert.doesNotMatch(
      prompt,
      /Atendente Comum/,
      'Apenas os closers selecionados devem aparecer na agenda da reunião',
    );
    assert.ok(prompt.includes(outsideInstruction));

    if (call === 1) {
      return claudeToolUse('oferecer_horario_reuniao', { qualified: true, agreed: true });
    }
    if (call === 2) {
      assert.equal(lastToolResult(body)?.error, 'not_qualified');
      return claudeToolUse('transferir_para_equipe', {
        reason: 'Quis falar com humano sem qualificar',
        qualified: false,
      });
    }
    assert.equal(lastToolResult(body)?.error, 'not_qualified');
    return claudeText('Antes de agendar, qual é o tamanho da sua empresa?');
  });
  try {
    await runInbound(
      env,
      ws.id,
      'Quero falar com alguém ou agendar reunião agora',
      '5511999990020',
    );
    assert.match(preQualMock.whatsappMessages[0], /tamanho da sua empresa/);
  } finally {
    preQualMock.restore();
  }

  // Turno 1B: após qualificar, exige agreed=true antes de ofertar horário e respeita +3h e closer exclusivo
  let offeredSlot = '';
  const gateMock = mockExternal((body, call) => {
    if (call === 1) {
      return withQualificationEvidence(
        body,
        claudeToolUse('oferecer_horario_reuniao', { agreed: false }),
        ['Tenho 30 pessoas', 'quero automatizar atendimento'],
      );
    }
    if (call === 2) {
      assert.equal(lastToolResult(body)?.error, 'agreement_required');
      return claudeToolUse('oferecer_horario_reuniao', { qualified: true, agreed: true });
    }
    const proposal = lastToolResult(body);
    assert.equal(proposal?.ok, true);
    assert.equal(proposal?.professional_name, 'Closer Oficial');
    offeredSlot = proposal?.scheduled_at;
    const offeredMs = Date.parse(offeredSlot.replace(' ', 'T') + ':00-03:00');
    assert.ok(
      offeredMs >= Date.now() + 2.9 * 60 * 60_000,
      `Horário ofertado (${offeredSlot}) deve respeitar mínimo de 3h após aceite`,
    );
    return claudeText(
      `Posso marcar sua reunião em ${proposal?.formatted_time} com Closer Oficial. Tudo bem?`,
    );
  });
  try {
    await runInbound(
      env,
      ws.id,
      'Tenho 30 pessoas e quero automatizar atendimento. Quero seguir para a reunião!',
      '5511999990020',
    );
    assert.ok(offeredSlot);
    assert.doesNotMatch(
      gateMock.whatsappMessages[0],
      /sala-vip/,
      'Link da sala só deve ser anexado após confirmação da reserva',
    );
  } finally {
    gateMock.restore();
  }

  // Confirmação usa a reserva persistida mesmo quando o modelo contradiz o horário.
  const confirmMock = mockExternal(() =>
    claudeToolUse(
      'agendar_horario',
      {
        customer_name: 'Rafael',
        scheduled_at: offeredSlot,
      },
      { text: 'Horário trocado para amanhã com outro profissional.' },
    ),
  );
  try {
    await runInbound(
      env,
      ws.id,
      'Pode confirmar esse horário! Meu nome é Rafael.',
      '5511999990020',
    );
    assert.match(
      confirmMock.whatsappMessages[0],
      /Link da sala: https:\/\/meet\.example\.test\/sala-vip/,
    );
    assert.match(confirmMock.whatsappMessages[0], /📅 .* · .* · com Closer Oficial/);
    assert.doesNotMatch(confirmMock.whatsappMessages[0], /Horário trocado/);
    const appt = await db
      .prepare(
        'SELECT contact_name, professional_id, scheduled_at FROM appointments WHERE tenant_id = ?1',
      )
      .bind(ws.id)
      .first<any>();
    assert.deepEqual(
      { ...appt },
      {
        contact_name: 'Rafael',
        professional_id: closerId,
        scheduled_at: offeredSlot,
      },
    );
  } finally {
    confirmMock.restore();
  }

  // Estratégia customer_preference: exige preferred_at válido
  const prefFunnel = await createRule(env, ws.cookie, 'Qualificação Preferência', {
    steps: {
      qualification_questions: ['Qual é seu objetivo?'],
      attendance_mode: 'local_agenda_with_room_link',
      service_id: 'reuniao',
      professional_ids: [closerId],
      scheduling_policy: 'customer_preference',
      room_link: 'https://meet.example.test/sala-pref',
      outside_hours_instruction: outsideInstruction,
    },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: prefFunnel.id });

  const prefMock = mockExternal((body, call) => {
    if (call === 1) {
      return withQualificationEvidence(body, claudeToolUse('oferecer_horario_reuniao', {}), [
        'Quero automatizar vendas',
      ]);
    }
    if (call === 2) {
      assert.equal(lastToolResult(body)?.error, 'preference_required');
      return claudeToolUse('oferecer_horario_reuniao', {
        qualified: true,
        preferred_at: '2030-07-03 14:00',
      });
    }
    const res = lastToolResult(body);
    assert.equal(res?.ok, true);
    assert.equal(res?.scheduled_at, '2030-07-03 14:00');
    assert.equal(res?.professional_name, 'Closer Oficial');
    return claudeText(
      'Temos disponibilidade em 03/07 às 14:00 com Closer Oficial. Posso confirmar?',
    );
  });
  try {
    await runInbound(
      env,
      ws.id,
      'Quero automatizar vendas e marcar para 03/07/2030 às 14h',
      '5511999990021',
    );
    assert.match(prefMock.whatsappMessages[0], /03\/07 às 14:00/);
  } finally {
    prefMock.restore();
  }
});

test('Suporte a cliente existente em funil comercial escala com support=true sem criar lead qualificado nem iniciar venda', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Loja Confiança',
      hours: 'Segunda a sexta, 09h às 18h',
      catalog_items: baseCatalog(),
    },
  });

  await db
    .prepare(
      `INSERT INTO workspace_webhooks (id, tenant_id, name, url, secret_enc, events_json, active)
     VALUES ('wh-fidelity', ?1, 'Webhook Teste', 'https://hooks.example.test/handoff', 'sec', '["ai.handoff"]', 1)`,
    )
    .bind(ws.id)
    .run();

  switchAttendanceType(db, ws.id, 'store');
  const sellFunnel = await createRule(env, ws.cookie, 'Venda Kit', {
    steps: { products: [{ id: 'kit' }] },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: sellFunnel.id });

  const supportMock = mockExternal((body, call) => {
    const prompt = body.system.map((b: any) => b.text).join('\n');
    assert.match(prompt, /Cliente com algo que já existe/);
    if (call === 1) {
      return claudeToolUse('transferir_para_equipe', {
        reason: 'Cliente solicita rastreio de pedido já pago',
        support: true,
      });
    }
    assert.equal(lastToolResult(body)?.ok, true);
    return claudeText(
      'Entendi! Já encaminhei seu caso para nossa equipe verificar o rastreio do seu pedido.',
    );
  });
  try {
    await runInbound(
      env,
      ws.id,
      'Comprei o Kit ontem e ainda não recebi o código de rastreio',
      '5511999990030',
    );
    assert.equal(supportMock.whatsappMessages.length, 1);
    assert.doesNotMatch(supportMock.whatsappMessages[0], /https:\/\/example\.test\/kit/);

    const conv = await db
      .prepare(
        "SELECT ai_paused, handoff_reason FROM conversations WHERE tenant_id = ?1 AND external_contact_id = '5511999990030'",
      )
      .bind(ws.id)
      .first<any>();
    assert.equal(conv?.ai_paused, 1);
    assert.equal(conv?.handoff_reason, 'Cliente solicita rastreio de pedido já pago');

    const qualifiedEvents = await db
      .prepare(
        "SELECT count(*) AS n FROM integration_deliveries WHERE tenant_id = ?1 AND event_name IN ('ai.handoff', 'QualifiedLead')",
      )
      .bind(ws.id)
      .first<number>('n');
    assert.equal(
      qualifiedEvents,
      0,
      'Suporte a cliente existente não deve disparar evento comercial ai.handoff/QualifiedLead',
    );
  } finally {
    supportMock.restore();
  }

  // Também confirma que em funil qualify_handoff, support=true NÃO fica bloqueado pela exigência de qualified=true
  switchAttendanceType(db, ws.id, 'consultive');
  const qualifyFunnel = await createRule(env, ws.cookie, 'Qualificação Chat', {
    steps: {
      qualification_questions: ['Qual é seu faturamento?'],
      attendance_mode: 'chat',
      whatsapp_phone: '5511988887777',
    },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: qualifyFunnel.id });

  const qualifySupportMock = mockExternal((body, call) => {
    if (call === 1) {
      return claudeToolUse('transferir_para_equipe', {
        reason: 'Cliente existente pediu segunda via de nota fiscal',
        support: true,
      });
    }
    const res = lastToolResult(body);
    assert.equal(res?.ok, true);
    assert.equal(
      res?.whatsapp_link_will_be_attached,
      false,
      'Suporte de cliente existente não anexa link comercial de qualificação',
    );
    return claudeText('Vou encaminhar para nossa equipe enviar a segunda via da sua nota fiscal.');
  });
  try {
    await runInbound(
      env,
      ws.id,
      'Já sou cliente e preciso da segunda via da minha nota fiscal',
      '5511999990031',
    );
    assert.doesNotMatch(qualifySupportMock.whatsappMessages[0], /wa\.me/);
    const conv = await db
      .prepare(
        "SELECT ai_paused, handoff_reason FROM conversations WHERE tenant_id = ?1 AND external_contact_id = '5511999990031'",
      )
      .bind(ws.id)
      .first<any>();
    assert.equal(conv?.ai_paused, 1);
    assert.equal(conv?.handoff_reason, 'Cliente existente pediu segunda via de nota fiscal');
  } finally {
    qualifySupportMock.restore();
  }
});

test('Qualificação pendente mantém a pergunta natural da IA quando ela não tenta ofertar', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: { business_name: 'Atelier Aurora', hours: 'Segunda a sexta, 09h às 18h' },
  });
  switchAttendanceType(db, ws.id, 'consultive');
  const rule = await createRule(env, ws.cookie, 'Qualificação natural', {
    steps: { qualification_questions: ['Qual é sua meta?'], attendance_mode: 'chat' },
    behavior: immediate,
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id });
  const natural =
    'Funciona em encontros semanais. Pra eu entender melhor: o que você quer alcançar?';
  const network = mockExternal(() => claudeText(natural));
  try {
    await runInbound(env, ws.id, 'Como funciona?', '5511999990011');
    assert.deepEqual(network.whatsappMessages, [natural]);
  } finally {
    network.restore();
  }
  const statement = mockExternal(() => claudeText('Perfeito, já te encaminho.'));
  try {
    await runInbound(env, ws.id, 'Ok', '5511999990011');
    assert.deepEqual(statement.whatsappMessages, ['Qual é sua meta?']);
  } finally {
    statement.restore();
  }
});

test('Simulador continua a qualificação somente a partir de sessão da mesma pessoa e negócio', async () => {
  const { db, env } = setup();
  const one = await createWorkspace(env, db, {
    vertical: 'consultive',
    botConfig: { business_name: 'Negócio Um' },
  });
  const two = await createWorkspace(env, db, {
    vertical: 'consultive',
    botConfig: { business_name: 'Negócio Dois' },
  });
  const draftRule = {
    name: 'Rascunho de qualificação',
    steps: { qualification_questions: ['Qual é sua meta?'], attendance_mode: 'chat' },
  };
  const network = mockExternal((body, call) => {
    const handoff = claudeToolUse(
      'transferir_para_equipe',
      { reason: 'Passar ao time' },
      {
        text: 'Vou passar ao time.',
        stopReason: 'end_turn',
      },
    );
    if (call === 1)
      return withQualificationEvidence(body, handoff, ['Quero melhorar meu atendimento']);
    if (call === 2 || call === 3) return handoff;
    assert.equal(lastToolResult(body)?.error, 'not_qualified');
    return claudeText('Vou passar ao time.');
  });
  const simulate = async (cookie: string, data: object) => {
    const response = await api(env, '/api/attendance/simulation', cookie, {
      channel: 'whatsapp',
      draftRule,
      ...data,
    });
    assert.equal(response.status, 200);
    return response.json() as Promise<{ reply: string; action?: string }>;
  };
  try {
    const previousRequestId = crypto.randomUUID();
    assert.equal(
      (
        await simulate(one.cookie, {
          requestId: previousRequestId,
          message: 'Quero melhorar meu atendimento',
        })
      ).action,
      'handoff',
    );
    assert.equal(
      (
        await simulate(one.cookie, {
          previousRequestId,
          requestId: crypto.randomUUID(),
          message: 'Sim, por favor',
        })
      ).action,
      'handoff',
    );
    const other = await simulate(two.cookie, {
      previousRequestId,
      requestId: crypto.randomUUID(),
      message: 'Sim, por favor',
      qualification: [1],
    });
    assert.equal(other.reply, 'Qual é sua meta?');
    assert.equal(other.action, undefined);
    assert.equal(
      db.sqlite.prepare('SELECT count(*) AS n FROM attendance_qualification_evidence').get()?.n,
      0,
    );
  } finally {
    network.restore();
  }
});
