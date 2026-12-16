import { confirmSelection } from '../helpers/confirm-selection';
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
  runSimulation,
  setChannelFunnel,
  switchAttendanceType,
} from '../helpers/attendance-fixtures';

test('Atendimento comum é lido na produção e no simulador junto com a oferta da Agenda', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Atelier Aurora',
      hours: 'Segunda a sexta, 09h às 18h',
      catalog_items: baseCatalog(),
    },
  });
  const rule = await createRule(env, ws.cookie, 'Agendamento', {
    steps: { service_ids: ['avaliacao'] },
    behavior: { tone: 'sofisticado' },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id });
  const url = '/api/attendance/settings';
  const { settings: initial } = (await (await api(env, url, ws.cookie)).json()) as any;
  const body = {
    updated_at: initial.updated_at,
    behavior: { tone: 'acolhedor', response_delay_seconds: 0 },
    faq_items: [{ question: 'Tem estacionamento?', answer: 'Há duas vagas na frente.' }],
    objections: [{ trigger: 'Não consigo chegar no horário', response: 'Posso ver outro dia.' }],
    escalation: 'Passe para a equipe se o cliente tiver perdido um objeto.',
  };
  const invalid = await api(env, url, ws.cookie, { ...body, updated_at: 'inválido' }, 'PUT');
  assert.equal(invalid.status, 400);
  const saved = await api(env, url, ws.cookie, body, 'PUT');
  assert.equal(saved.status, 200);
  const { settings } = (await saved.json()) as {
    settings: { updated_at: string };
  };
  assert.ok(settings.updated_at);
  const stale = await api(env, url, ws.cookie, { ...body, faq_items: [] }, 'PUT');
  assert.equal(stale.status, 409);
  const loaded = await api(env, url, ws.cookie);
  assert.deepEqual(await loaded.json(), { settings });

  const network = mockExternal((request) => {
    const prompt = request.system.map((item: { text: string }) => item.text).join('\n');
    assert.match(prompt, /Tom: acolhedor e gentil/);
    assert.match(prompt, /Há duas vagas na frente/);
    assert.match(prompt, /Posso ver outro dia/);
    assert.match(prompt, /perdido um objeto/);
    assert.match(prompt, /Agendar horário/);
    assert.ok(request.tools.some((tool: { name: string }) => tool.name === 'agendar_horario'));
    return claudeText('Há duas vagas na frente.');
  });
  try {
    await runInbound(env, ws.id, 'Tem estacionamento?');
    assert.equal(network.whatsappMessages.length, 1);
    const simulation = await runSimulation(env, ws.cookie, rule.id, 'Tem estacionamento?');
    assert.equal(simulation.reply, 'Há duas vagas na frente.');
    assert.equal(network.aiCalls.length, 2);
  } finally {
    network.restore();
  }
});

for (const vertical of ['agenda', 'store'] as const) {
  test(`Ofertas da ${vertical} valem nos dois canais e no simulador sem vínculo por canal`, async () => {
    const { db, env } = setup();
    const ws = await createWorkspace(env, db, {
      vertical,
      modules: { agenda: vertical === 'agenda' },
      botConfig: { business_name: 'Negócio', hours: 'Todos os dias', catalog_items: baseCatalog() },
    });
    const endpoint = '/api/attendance/selection';
    const input = {
      vertical,
      updated_at: null,
      allow_catalog_actions: false,
      ...(vertical === 'agenda' ? { service_ids: ['limpeza'] } : { products: [{ id: 'kit' }] }),
    };
    const saved = await confirmSelection((impactId) =>
      api(env, endpoint, ws.cookie, { ...input, impactId }, 'PUT'),
    );
    assert.equal(saved.status, 200, await saved.clone().text());
    const { selection } = (await saved.json()) as {
      selection: { updated_at: string };
    };
    assert.equal((await api(env, endpoint, ws.cookie, input, 'PUT')).status, 409);
    assert.deepEqual(await (await api(env, endpoint, ws.cookie)).json(), { selection });
    const { access } = (await (await api(env, '/api/onboarding', ws.cookie)).json()) as any;
    assert.equal(access.channels.whatsapp.rule.id, 'attendance:business');
    assert.deepEqual(access.channels.whatsapp.rule, access.channels.instagram.rule);
    assert.equal(access.channels.whatsapp.enabled, false);
    const connection = access.channels.whatsapp.connection;
    assert.ok(connection?.channelAccountId);
    const review = await api(
      env,
      '/api/workspace/operational?channelAccountId=' + connection.channelAccountId,
      ws.cookie,
    );
    assert.equal(review.status, 200, await review.clone().text());
    const {
      review: { id },
    } = (await review.json()) as any;
    const enabled = await api(env, '/api/workspace/operational', ws.cookie, {
      channelAccountId: connection.channelAccountId,
      expectedAiVersion: connection.aiVersion,
      expectedConnectionVersion: connection.connectionVersion,
      enabled: true,
      reviewId: id,
    });
    assert.equal(enabled.status, 200, await enabled.clone().text());
    const settings = await api(
      env,
      '/api/attendance/settings',
      ws.cookie,
      {
        updated_at: null,
        behavior: { response_delay_seconds: 0 },
        faq_items: [],
        objections: [],
      },
      'PUT',
    );
    assert.equal(settings.status, 200);

    const run = (simulate: boolean) =>
      mockExternal((body, call) => {
        if (call === 1) {
          const prompt = body.system.map((item: { text: string }) => item.text).join('\n');
          assert.match(prompt, vertical === 'agenda' ? /Limpeza Profunda/ : /Kit Cuidados/);
          assert.match(
            prompt,
            vertical === 'agenda'
              ? /Conduza o cliente até escolher um serviço/
              : /Apresente os produtos como parte do time de atendimento/,
          );
          const toolNames = body.tools.map((tool: { name: string }) => tool.name);
          assert.ok(
            toolNames.includes(vertical === 'agenda' ? 'agendar_horario' : 'obter_link_compra'),
          );
          assert.ok(
            !toolNames.includes(vertical === 'agenda' ? 'obter_link_compra' : 'agendar_horario'),
          );
          return vertical === 'agenda'
            ? claudeToolUse('agendar_horario', {
                service_id: 'limpeza',
                customer_name: 'Beatriz',
                scheduled_at: simulate ? '2030-04-11 10:00' : '2030-04-10 10:00',
              })
            : claudeToolUse('obter_link_compra', { product_id: 'kit' });
        }
        assert.equal(lastToolResult(body)?.ok, true);
        return claudeText(vertical === 'agenda' ? 'Horário confirmado.' : 'Aqui está seu link.');
      });
    const message =
      vertical === 'agenda'
        ? 'Aceito o sinal via Pix. Sou Beatriz e quero agendar a limpeza às 10h.'
        : 'Quero comprar o Kit Cuidados.';
    const production = run(false);
    try {
      await runInbound(env, ws.id, message);
      assert.equal(production.whatsappMessages.length, 1);
      assert.ok(production.aiCalls.length > 0);
    } finally {
      production.restore();
    }
    const simulation = run(true);
    try {
      const result = await runSimulation(env, ws.cookie, 'attendance:business', message);
      assert.ok(result.reply);
      assert.ok(simulation.aiCalls.length > 0);
      assert.equal(
        db.sqlite.prepare('SELECT count(*) AS total FROM appointments WHERE tenant_id=?').get(ws.id)
          ?.total,
        vertical === 'agenda' ? 1 : 0,
      );
    } finally {
      simulation.restore();
    }
  });
}

test('Consultivo combina preferências comuns e qualificação na produção e no simulador', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    vertical: 'consultive',
    modules: { agenda: false, crm: true },
    botConfig: { business_name: 'Consultoria', business_description: 'Consultoria para equipes.' },
  });
  const rulesPath = '/api/rules';
  const invalid = await api(env, rulesPath, ws.cookie, {
    name: 'Somente dúvidas',
    steps: { faq_items: [{ question: 'Quando abre?', answer: 'Às 9h.' }] },
  });
  assert.equal(invalid.status, 400);
  const rule = await createRule(env, ws.cookie, 'Primeira conversa', {
    steps: { qualification_questions: ['Como sua equipe trabalha hoje?'], attendance_mode: 'chat' },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id });
  const saved = await api(
    env,
    '/api/attendance/settings',
    ws.cookie,
    {
      updated_at: null,
      behavior: { response_delay_seconds: 0 },
      faq_items: [{ question: 'Atende equipes distantes?', answer: 'Atendemos em todo o Brasil.' }],
      objections: [],
    },
    'PUT',
  );
  assert.equal(saved.status, 200);

  const message = 'Vocês atendem equipes de outros estados?';
  const network = mockExternal((body) => {
    const prompt = body.system.map((item: { text: string }) => item.text).join('\n');
    assert.match(prompt, /Atendemos em todo o Brasil/);
    assert.match(prompt, /Como sua equipe trabalha hoje/);
    assert.match(prompt, /Qualifique o .* com as perguntas definidas/);
    assert.ok(
      body.tools.some(({ name }: { name: string }) => name === 'registrar_evidencia_qualificacao'),
    );
    return claudeText('Atendemos em todo o Brasil.');
  });
  try {
    await runInbound(env, ws.id, message);
    assert.equal(network.whatsappMessages.length, 1);
    const result = await runSimulation(env, ws.cookie, rule.id, message);
    assert.equal(result.reply, 'Como sua equipe trabalha hoje?');
    assert.equal(network.aiCalls.length, 2);
  } finally {
    network.restore();
  }
});

test('Agenda usa a seleção compartilhada e recusa os contratos de regra por canal', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    vertical: 'agenda',
    botConfig: { business_name: 'Clínica', hours: 'Todos os dias', catalog_items: baseCatalog() },
  });
  assert.equal((await api(env, '/api/rules', ws.cookie)).status, 409);
  assert.equal(
    (await api(env, '/api/channels/whatsapp/config', ws.cookie, { rule_id: 'legacy' }, 'PATCH'))
      .status,
    400,
  );
  const endpoint = '/api/attendance/selection';
  const selection = {
    vertical: 'agenda',
    updated_at: null,
    service_ids: ['limpeza'],
    allow_catalog_actions: false,
  };
  assert.equal(
    (await api(env, endpoint, ws.cookie, { ...selection, source: { channel: 'whatsapp' } }, 'PUT'))
      .status,
    400,
  );
  assert.equal(
    (
      await confirmSelection((impactId) =>
        api(env, endpoint, ws.cookie, { ...selection, impactId }, 'PUT'),
      )
    ).status,
    200,
  );
  assert.equal((await api(env, endpoint, ws.cookie, selection, 'PUT')).status, 409);
  const { access } = (await (await api(env, '/api/onboarding', ws.cookie)).json()) as any;
  assert.equal(access.channels.whatsapp.rule.id, 'attendance:business');
  assert.deepEqual(access.channels.whatsapp.rule, access.channels.instagram.rule);
});

test('Resposta vazia pede reformulação e só anuncia transferência quando a ferramenta a registra', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Atelier Aurora',
      hours: 'Segunda a sexta, 09h às 18h',
      catalog_items: baseCatalog(),
    },
  });
  const funnel = await createRule(env, ws.cookie, 'Agendamento', {
    steps: { service_ids: ['avaliacao'] },
    behavior: immediate,
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: funnel.id });

  const network = mockExternal((_body, call) => {
    if (call === 1) return claudeText('<<<ação interna>>>');
    if (call === 2) return claudeText('Posso ajudar com os horários.');
    if (call === 3) {
      return claudeToolUse('transferir_para_equipe', {
        reason: 'Precisa de suporte',
        support: true,
      });
    }
    return claudeText('');
  });
  try {
    await runInbound(env, ws.id, 'Quero informações');
    await runInbound(env, ws.id, 'Quais são os horários?');
    await runInbound(env, ws.id, 'Preciso de suporte', '5511999990002');
    assert.deepEqual(network.whatsappMessages, [
      'Não consegui processar sua mensagem agora. Pode reformular?',
      'Posso ajudar com os horários.',
      'Vou encaminhar sua mensagem para a equipe, que responde assim que possível.',
    ]);
    const states = db.sqlite
      .prepare(
        `SELECT ai_paused,handoff_reason,
          round((julianday(ai_resume_at)-julianday(handoff_at))*24,2) AS resume_hours
        FROM conversations ORDER BY external_contact_id`,
      )
      .all()
      .map((row) => ({ ...row }));
    assert.deepEqual(states, [
      { ai_paused: 0, handoff_reason: null, resume_hours: null },
      { ai_paused: 1, handoff_reason: 'Precisa de suporte', resume_hours: 12 },
    ]);
  } finally {
    network.restore();
  }
});

test('Paridade Produção vs. Simulador: mesmas ferramentas, permissões de catálogo e bloqueios de qualificação', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Clínica Paridade',
      hours: 'Segunda a sexta, 08h às 18h',
      catalog_items: baseCatalog(),
    },
  });
  const [proId] = ws.professionalIds;

  const schedFunnel = await createRule(env, ws.cookie, 'Funil Paridade Agenda', {
    steps: { service_ids: ['avaliacao'] },
    behavior: { response_delay_seconds: 0 },
  });

  // A) allow_catalog_actions = false: ambos expõem as mesmas ferramentas core e bloqueiam agendamento fora da regra + vazamento de link
  await setChannelFunnel(db, ws.id, 'whatsapp', {
    rule_id: schedFunnel.id,
    allow_catalog_actions: false,
  });

  const captureToolsAndRejection = async (run: () => Promise<string>) => {
    let exposedTools: string[] = [];
    let toolError: string | undefined;
    const mock = mockExternal((body, call) => {
      if (call === 1) {
        exposedTools = (body.tools ?? [])
          .map((t: any) => t.name)
          .filter((n: string) => n !== 'registrar_crm')
          .sort();
        return claudeToolUse('agendar_horario', {
          customer_name: 'Ana',
          service_id: 'limpeza',
          scheduled_at: '2030-08-05 10:00',
        });
      }
      toolError = lastToolResult(body)?.error;
      return claudeText('A equipe te ajuda! Link indevido: https://example.test/kit');
    });
    try {
      const reply = await run();
      return { exposedTools, toolError, reply };
    } finally {
      mock.restore();
    }
  };

  let prodOutA = '';
  const prodA = await captureToolsAndRejection(async () => {
    await runInbound(env, ws.id, 'Quero agendar Limpeza Profunda', '5511999990040');
    const row = await db
      .prepare(
        "SELECT body FROM messages WHERE tenant_id = ?1 AND direction = 'out' ORDER BY id DESC LIMIT 1",
      )
      .bind(ws.id)
      .first<{ body: string }>();
    prodOutA = row?.body ?? '';
    return prodOutA;
  });
  const simA = await captureToolsAndRejection(
    async () =>
      (await runSimulation(env, ws.cookie, schedFunnel.id, 'Quero agendar Limpeza Profunda')).reply,
  );

  assert.deepEqual(
    simA.exposedTools,
    prodA.exposedTools,
    'Ferramentas core devem ser idênticas entre Produção e Simulador',
  );
  assert.equal(prodA.toolError, 'outside_rule_not_allowed');
  assert.equal(simA.toolError, 'outside_rule_not_allowed');
  assert.doesNotMatch(prodA.reply, /https:\/\/example\.test\/kit/);
  assert.doesNotMatch(simA.reply, /https:\/\/example\.test\/kit/);

  // B) allow_catalog_actions = true: ambos passam a expor obter_link_compra e retornam o mesmo checkout oficial
  await setChannelFunnel(db, ws.id, 'whatsapp', {
    rule_id: schedFunnel.id,
    allow_catalog_actions: true,
  });

  const captureCheckoutParity = async (run: () => Promise<string>) => {
    let exposedTools: string[] = [];
    let toolUrl: string | undefined;
    const mock = mockExternal((body, call) => {
      if (call === 1) {
        exposedTools = (body.tools ?? [])
          .map((t: any) => t.name)
          .filter((n: string) => n !== 'registrar_crm')
          .sort();
        return claudeToolUse('obter_link_compra', { product_name: 'Kit Cuidados' });
      }
      const res = lastToolResult(body);
      assert.equal(res?.ok, true);
      toolUrl = res?.checkout_url;
      return claudeText(`Segue o link oficial: ${toolUrl}`);
    });
    try {
      const reply = await run();
      return { exposedTools, toolUrl, reply };
    } finally {
      mock.restore();
    }
  };

  const prodB = await captureCheckoutParity(async () => {
    await runInbound(env, ws.id, 'Quero comprar o Kit Cuidados', '5511999990041');
    const row = await db
      .prepare(
        "SELECT body FROM messages WHERE tenant_id = ?1 AND direction = 'out' ORDER BY id DESC LIMIT 1",
      )
      .bind(ws.id)
      .first<{ body: string }>();
    return row?.body ?? '';
  });
  const simB = await captureCheckoutParity(
    async () =>
      (await runSimulation(env, ws.cookie, schedFunnel.id, 'Quero comprar o Kit Cuidados')).reply,
  );

  assert.deepEqual(simB.exposedTools, prodB.exposedTools);
  assert.ok(prodB.exposedTools.includes('obter_link_compra'));
  assert.equal(prodB.toolUrl, 'https://example.test/kit');
  assert.equal(simB.toolUrl, 'https://example.test/kit');
  assert.match(prodB.reply, /https:\/\/example\.test\/kit/);
  assert.match(simB.reply, /https:\/\/example\.test\/kit/);

  // C) Qualificação com reunião: ambos exigem evidências igualmente e anexam link (real vs exemplo fictício) ao confirmar
  switchAttendanceType(db, ws.id, 'consultive');
  const qualifyMeeting = await createRule(env, ws.cookie, 'Funil Paridade Reunião', {
    steps: {
      qualification_questions: ['Qual é sua necessidade?'],
      attendance_mode: 'local_agenda_with_room_link',
      service_id: 'reuniao',
      professional_ids: [proId],
      scheduling_policy: 'customer_preference',
      room_link: 'https://meet.example.test/paridade',
    },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', {
    rule_id: qualifyMeeting.id,
    allow_catalog_actions: false,
  });

  const checkQualificationGate = async (run: () => Promise<string>) => {
    let rejected: string | undefined;
    const mock = mockExternal((body, call) => {
      if (call === 1) {
        return claudeToolUse('oferecer_horario_reuniao', {
          qualified: false,
          preferred_at: '2030-09-10 14:00',
        });
      }
      if (call === 2) {
        rejected = lastToolResult(body)?.error;
        return withQualificationEvidence(
          body,
          claudeToolUse('oferecer_horario_reuniao', {
            preferred_at: '2030-09-10 14:00',
          }),
          ['Preciso organizar o atendimento'],
        );
      }
      if (call === 3) {
        assert.equal(lastToolResult(body)?.ok, true);
        return claudeToolUse('agendar_horario', {
          customer_name: 'Patrícia',
          scheduled_at: '2030-09-10 14:00',
          qualified: true,
        });
      }
      assert.equal(lastToolResult(body)?.ok, true);
      return claudeText('Reunião confirmada para 10/09 às 14:00!');
    });
    try {
      const reply = await run();
      return { rejected, reply };
    } finally {
      mock.restore();
    }
  };

  const prodC = await checkQualificationGate(async () => {
    await runInbound(
      env,
      ws.id,
      'Preciso organizar o atendimento e quero 10/09/2030 às 14h',
      '5511999990042',
    );
    const row = await db
      .prepare(
        "SELECT body FROM messages WHERE tenant_id = ?1 AND direction = 'out' ORDER BY id DESC LIMIT 1",
      )
      .bind(ws.id)
      .first<{ body: string }>();
    return row?.body ?? '';
  });
  const countBeforeSim = await db
    .prepare('SELECT count(*) AS n FROM appointments WHERE tenant_id = ?1')
    .bind(ws.id)
    .first<number>('n');
  const simC = await checkQualificationGate(
    async () =>
      (
        await runSimulation(
          env,
          ws.cookie,
          qualifyMeeting.id,
          'Preciso organizar o atendimento e quero 10/09/2030 às 14h',
        )
      ).reply,
  );
  const countAfterSim = await db
    .prepare('SELECT count(*) AS n FROM appointments WHERE tenant_id = ?1')
    .bind(ws.id)
    .first<number>('n');

  assert.equal(prodC.rejected, 'not_qualified');
  assert.equal(simC.rejected, 'not_qualified');
  assert.match(prodC.reply, /Link da sala: https:\/\/meet\.example\.test\/paridade/);
  assert.match(simC.reply, /Link da sala \(exemplo\): https:\/\/example\.com\/sala/);
  assert.equal(countBeforeSim, 1, 'Produção deve persistir o agendamento no banco');
  assert.equal(countAfterSim, countBeforeSim, 'Simulador nunca grava agendamentos reais no banco');
});

test('Horários livres: produção e simulador consultam a mesma agenda real, mesmo com o negócio cheio', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Clínica Cheia',
      hours: 'Todos os dias, 08h às 18h',
      catalog_items: baseCatalog(),
    },
  });
  const [proId] = ws.professionalIds;
  const funnel = await createRule(env, ws.cookie, 'Funil Agenda Cheia', {
    steps: { service_ids: ['avaliacao'] },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', {
    rule_id: funnel.id,
    allow_catalog_actions: false,
  });
  const time = (minutes: number) =>
    `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  const book = (start: string, end: string) =>
    db
      .prepare(
        `INSERT INTO appointments (tenant_id, contact_name, scheduled_at, ends_at, status, professional_id, professional_name)
         VALUES (?1, 'Cliente', ?2, ?3, 'scheduled', ?4, 'Dra. Ana')`,
      )
      .bind(ws.id, start, end, proId)
      .run();
  // 120 agendamentos nos dias anteriores (o antigo prompt só via 100) e o dia pedido quase cheio.
  for (let index = 0; index < 120; index++) {
    const date = `2030-01-0${1 + Math.floor(index / 20)}`;
    const start = 8 * 60 + (index % 20) * 30;
    await book(`${date} ${time(start)}`, `${date} ${time(start + 30)}`);
  }
  await book('2030-01-07 08:00', '2030-01-07 17:30');
  const appointmentCount = () =>
    db
      .prepare('SELECT count(*) AS n FROM appointments WHERE tenant_id = ?1')
      .bind(ws.id)
      .first<number>('n');
  const before = await appointmentCount();

  const consult = async (run: () => Promise<unknown>) => {
    const seen: {
      tools: string[];
      system: string;
      outside?: string;
      free?: unknown;
    } = {
      tools: [],
      system: '',
    };
    const mock = mockExternal((body, call) => {
      if (call === 1) {
        seen.tools = (body.tools ?? []).map((t: any) => t.name);
        seen.system = (body.system ?? []).map((part: any) => part.text).join('\n');
        return claudeToolUse('consultar_horarios', { date: '2030-01-07', service_id: 'limpeza' });
      }
      if (call === 2) {
        seen.outside = lastToolResult(body)?.error;
        return claudeToolUse('consultar_horarios', { date: '2030-01-07', service_id: 'avaliacao' });
      }
      seen.free = lastToolResult(body);
      return claudeText('Tenho 17:30 livre no dia 07/01.');
    });
    try {
      await run();
      return seen;
    } finally {
      mock.restore();
    }
  };

  const prod = await consult(() =>
    runInbound(env, ws.id, 'Tem horário dia 07/01/2030?', '5511999990050'),
  );
  const sim = await consult(() =>
    runSimulation(env, ws.cookie, funnel.id, 'Tem horário dia 07/01/2030?'),
  );

  for (const seen of [prod, sim]) {
    assert.ok(seen.tools.includes('consultar_horarios'));
    assert.match(seen.system, /consultar_horarios/);
    assert.doesNotMatch(seen.system, /OCUPADOS/);
    assert.equal(seen.outside, 'outside_rule_not_allowed');
  }
  assert.deepEqual(sim.free, prod.free);
  assert.equal((prod.free as any)?.ok, true);
  assert.deepEqual((prod.free as any)?.free_slots, [
    { professional_id: proId, professional_name: 'Dra. Ana', times: ['17:30'] },
  ]);
  assert.equal(await appointmentCount(), before, 'Consultar horários não grava nada');
});

test('Rascunho é validado no simulador e seu preço e esforço prevalecem sobre a regra salva', async () => {
  const { db, env } = setup();
  env.CLAUDE_MODEL = 'claude-haiku-5-5';
  const ws = await createWorkspace(env, db, {
    vertical: 'consultive',
    botConfig: { business_name: 'Atelier Aurora', catalog_items: baseCatalog() },
  });
  const rule = await createRule(env, ws.cookie, 'Regra salva', {
    steps: { qualification_questions: ['Qual é sua meta?'], attendance_mode: 'chat' },
    behavior: { price_strategy: 'direto' },
  });
  const request = {
    ruleId: rule.id,
    channel: 'whatsapp',
    returningCustomer: true,
    message: 'Qual é o valor?',
    draftRule: {
      name: 'Rascunho',
      steps: { qualification_questions: ['Qual é sua meta?'], attendance_mode: 'chat' },
      behavior: { price_strategy: 'nunca', effort: 'medium' },
    },
  };
  const network = mockExternal((body) => {
    assert.equal(body.output_config.effort, 'medium');
    assert.match(JSON.stringify(body.system), /Marina \(perfil fictício\)/);
    return claudeText('R$ 100');
  });
  try {
    const invalid = await api(env, '/api/attendance/simulation', ws.cookie, {
      ...request,
      requestId: crypto.randomUUID(),
      draftRule: { ...request.draftRule, steps: { service_ids: ['outro-tenant'] } },
    });
    assert.equal(invalid.status, 400);
    assert.ok(((await invalid.json()) as any).fieldErrors.steps);
    const result = await api(env, '/api/attendance/simulation', ws.cookie, {
      ...request,
      requestId: crypto.randomUUID(),
    });
    assert.equal(result.status, 200);
    assert.doesNotMatch(((await result.json()) as any).reply, /R\$|100/);
    assert.equal(network.aiCalls.length, 1);
  } finally {
    network.restore();
  }
});
