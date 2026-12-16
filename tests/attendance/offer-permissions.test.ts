import assert from 'node:assert/strict';
import test from 'node:test';
import { containsPrice } from '../../src/attendance/reply/reply-guards';
import { buildSystemPromptParts } from '../../src/attendance/prompt';
import { executeCatalogLookup } from '../../src/attendance/engine/tools';
import type { RuleDefinition } from '../../src/rules/contract';
import type { BotConfig } from '../../src/shared/types';
import { claudeText, claudeToolUse, lastToolResult } from '../helpers/rule-fixtures';
import { immediate, setup } from '../helpers/account-fixtures';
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

test('Funil schedule_service misto (pago + gratuito) respeita prioridade, preço/cortesia e pagamento antecipado', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Clínica Mista',
      hours: 'Segunda a sexta, 08h às 18h',
      catalog_items: baseCatalog(),
    },
  });

  const funnel = await createRule(env, ws.cookie, 'Serviços Pagos e Gratuitos', {
    steps: { service_ids: ['limpeza', 'cortesia'] },
    behavior: { price_strategy: 'direto', response_delay_seconds: 0 },
  });
  assert.deepEqual(funnel.steps.service_ids, ['limpeza', 'cortesia']);
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: funnel.id });

  const prodMock = mockExternal((body, call) => {
    const prompt = body.system.map((b: any) => b.text).join('\n');
    assert.match(prompt, /OFERTAS PRIORITÁRIAS DESTA REGRA/);
    assert.match(
      prompt,
      /Limpeza Profunda[^\n]*R\$ 150,00[^\n]*Sinal de 30% do preço para reservar/,
    );
    assert.match(prompt, /Consulta de Cortesia[^\n]*Gratuito/);
    assert.ok(
      prompt.indexOf('- Limpeza Profunda') < prompt.indexOf('- Consulta de Cortesia'),
      'Ordem de preferência da regra deve ser preservada no prompt',
    );
    assert.match(prompt, /confirme que o contato as aceita antes de agendar/);
    assert.match(
      prompt,
      /Priorize oferecer os serviços na ordem de preferência configurada na regra/,
    );

    if (call === 1) {
      return claudeToolUse('agendar_horario', {
        customer_name: 'Beatriz',
        service_id: 'limpeza',
        scheduled_at: '2030-04-10 10:00',
      });
    }
    assert.equal(lastToolResult(body)?.ok, true);
    return claudeText(
      'Limpeza Profunda agendada para 10/04 às 10:00! Lembre do sinal de 30% via Pix.',
    );
  });
  try {
    await runInbound(
      env,
      ws.id,
      'Aceito o sinal via Pix, pode agendar Limpeza Profunda em 10/04/2030 às 10h, sou Beatriz',
    );
    const saved = await db
      .prepare(
        'SELECT contact_name, service_name, duration, scheduled_at FROM appointments WHERE tenant_id = ?1',
      )
      .bind(ws.id)
      .first<any>();
    assert.deepEqual(
      { ...saved },
      {
        contact_name: 'Beatriz',
        service_name: 'Limpeza Profunda',
        duration: '45 min',
        scheduled_at: '2030-04-10 10:00',
      },
    );
  } finally {
    prodMock.restore();
  }

  const simMock = mockExternal((body, call) => {
    if (call === 1) {
      return claudeToolUse('agendar_horario', {
        customer_name: 'Lucas',
        service_id: 'cortesia',
        scheduled_at: '2030-04-11 15:00',
      });
    }
    assert.equal(lastToolResult(body)?.ok, true);
    return claudeText('Consulta de Cortesia reservada como exemplo para 11/04 às 15:00.');
  });
  try {
    const sim = await runSimulation(
      env,
      ws.cookie,
      funnel.id,
      'Quero a Consulta de Cortesia dia 11/04 às 15h',
    );
    assert.equal(sim.action, 'schedule');
    assert.equal(
      await db
        .prepare('SELECT count(*) AS n FROM appointments WHERE tenant_id = ?1')
        .bind(ws.id)
        .first('n'),
      1,
    );
  } finally {
    simMock.restore();
  }
});

test('allow_catalog_actions = false permite consultar o catálogo inteiro, mas bloqueia venda e agendamento fora da regra', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Estúdio Foco',
      hours: 'Segunda a sexta, 08h às 18h',
      catalog_items: baseCatalog(),
    },
  });

  const scheduleFunnel = await createRule(env, ws.cookie, 'Só Avaliação', {
    steps: { service_ids: ['avaliacao'] },
    behavior: { tone: 'acolhedor', response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', {
    rule_id: scheduleFunnel.id,
    allow_catalog_actions: false,
  });

  const prodMock = mockExternal((body, call) => {
    const toolNames = (body.tools ?? []).map((t: any) => t.name);
    assert.ok(
      toolNames.includes('consultar_catalogo'),
      'consultar_catalogo deve ficar disponível para tirar dúvidas',
    );
    assert.ok(
      !toolNames.includes('obter_link_compra'),
      'obter_link_compra não deve ser exposta fora de sell_link quando allow_catalog_actions=false',
    );

    if (call === 1) {
      return claudeToolUse('consultar_catalogo', { query: 'Kit Cuidados' });
    }
    if (call === 2) {
      const lookup = lastToolResult(body);
      assert.equal(lookup?.ok, true);
      assert.equal(lookup?.items?.[0]?.name, 'Kit Cuidados');
      assert.equal(lookup?.items?.[0]?.in_rule, false);
      assert.equal(lookup?.items?.[0]?.can_act, false);
      // Mesmo tentando agendar um serviço fora da regra, o backend deve bloquear!
      return claudeToolUse('agendar_horario', {
        customer_name: 'Carlos',
        service_id: 'limpeza',
        scheduled_at: '2030-05-02 10:00',
      });
    }
    const bookingError = lastToolResult(body);
    assert.equal(bookingError?.ok, false);
    assert.equal(bookingError?.error, 'outside_rule_not_allowed');
    // Mesmo que o modelo tente vazar o link do produto fora da regra no texto, catalogCheckoutReply bloqueia
    return claudeText('O Kit Cuidados custa R$ 50,00. Link: https://example.test/kit');
  });
  try {
    await runInbound(env, ws.id, 'Quanto custa o Kit Cuidados? E pode agendar Limpeza Profunda?');
    assert.equal(
      await db
        .prepare('SELECT count(*) AS n FROM appointments WHERE tenant_id = ?1')
        .bind(ws.id)
        .first('n'),
      0,
    );
    assert.equal(prodMock.whatsappMessages.length, 1);
    assert.doesNotMatch(
      prodMock.whatsappMessages[0],
      /https:\/\/example\.test\/kit/,
      'Link de produto fora da regra não pode vazar',
    );
  } finally {
    prodMock.restore();
  }

  // Também valida sell_link com allow_catalog_actions=false bloqueando obter_link_compra para produto fora da regra
  switchAttendanceType(db, ws.id, 'store');
  const sellFunnel = await createRule(env, ws.cookie, 'Venda Só Kit', {
    steps: { products: [{ id: 'kit' }] },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', {
    rule_id: sellFunnel.id,
    allow_catalog_actions: false,
  });

  const sellBlockedMock = mockExternal((body, call) => {
    if (call === 1) {
      return claudeToolUse('obter_link_compra', { product_name: 'Guia Digital' });
    }
    const res = lastToolResult(body);
    assert.equal(res?.ok, false);
    assert.equal(res?.error, 'outside_rule_not_allowed');
    return claudeText(
      'Posso explicar o Guia Digital, mas para comprar esse item nossa equipe te ajuda por aqui.',
    );
  });
  try {
    await runInbound(env, ws.id, 'Quero comprar o Guia Digital', '5511999990002');
    assert.match(sellBlockedMock.whatsappMessages[0], /equipe te ajuda/);
  } finally {
    sellBlockedMock.restore();
  }
});

test('allow_catalog_actions = true permite vender e agendar fora da regra com checagem real de agenda e profissional', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Clínica Flexível',
      hours: 'Segunda a sexta, 08h às 18h',
      catalog_items: baseCatalog(),
    },
    professionals: [
      { name: 'Pro Só Avaliação', scope: { mode: 'only', ids: ['avaliacao'] } },
      { name: 'Pro Limpeza', scope: { mode: 'only', ids: ['avaliacao', 'limpeza'] } },
    ],
  });
  const [proOnlyAvaliacao, proLimpeza] = ws.professionalIds;

  // Bloqueia um horário já ocupado na agenda do Pro Limpeza
  await db
    .prepare(
      `INSERT INTO appointments (tenant_id, contact_phone, contact_name, service_name, scheduled_at, ends_at, status, duration, professional_id, professional_name)
     VALUES (?1, '5511888887777', 'Outro Cliente', 'Limpeza Profunda', '2030-06-10 10:00', '2030-06-10 10:45', 'scheduled', '45 min', ?2, 'Pro Limpeza')`,
    )
    .bind(ws.id, proLimpeza)
    .run();

  const funnel = await createRule(env, ws.cookie, 'Funil Avaliação', {
    steps: { service_ids: ['avaliacao'] },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', {
    rule_id: funnel.id,
    allow_catalog_actions: true,
  });

  // A) Produto fora da regra (link oficial + instruções manuais)
  const productMock = mockExternal((body, call) => {
    const toolNames = (body.tools ?? []).map((t: any) => t.name);
    assert.ok(
      toolNames.includes('obter_link_compra'),
      'obter_link_compra deve estar exposta quando allow_catalog_actions=true',
    );
    if (call === 1) return claudeToolUse('obter_link_compra', { product_name: 'Kit Cuidados' });
    if (call === 2) {
      const kitRes = lastToolResult(body);
      assert.equal(kitRes?.ok, true);
      assert.equal(kitRes?.inRule, false);
      assert.equal(kitRes?.checkout_url, 'https://example.test/kit');
      return claudeToolUse('obter_link_compra', { product_name: 'Guia Digital' });
    }
    const guiaRes = lastToolResult(body);
    assert.equal(guiaRes?.ok, true);
    assert.equal(guiaRes?.mode, 'manual_instructions');
    assert.match(guiaRes?.payment_instructions ?? '', /financeiro@negocio\.test/);
    return claudeText(
      'Aqui está o link do Kit Cuidados: https://example.test/kit — e o Guia Digital pode ser pago via Pix na chave financeiro@negocio.test.',
    );
  });
  try {
    await runInbound(
      env,
      ws.id,
      'Prefiro comprar o Kit Cuidados e saber como pagar o Guia Digital',
      '5511999990010',
    );
    assert.match(productMock.whatsappMessages[0], /https:\/\/example\.test\/kit/);
    assert.match(productMock.whatsappMessages[0], /financeiro@negocio\.test/);
  } finally {
    productMock.restore();
  }

  // B) Serviço fora da regra com checagem real de profissional habilitado e conflito de horário
  const bookingMock = mockExternal((body, call) => {
    if (call === 1) {
      // Tenta profissional que NÃO realiza Limpeza Profunda
      return claudeToolUse('agendar_horario', {
        customer_name: 'Fernanda',
        service_id: 'limpeza',
        professional_id: proOnlyAvaliacao,
        scheduled_at: '2030-06-10 11:00',
      });
    }
    if (call === 2) {
      const wrongPro = lastToolResult(body);
      assert.equal(wrongPro?.ok, false);
      assert.match(wrongPro?.message ?? '', /Pro Limpeza/);
      // Tenta horário já ocupado no Pro Limpeza
      return claudeToolUse('agendar_horario', {
        customer_name: 'Fernanda',
        service_id: 'limpeza',
        professional_id: proLimpeza,
        scheduled_at: '2030-06-10 10:00',
      });
    }
    if (call === 3) {
      const conflict = lastToolResult(body);
      assert.equal(conflict?.ok, false);
      assert.match(conflict?.message ?? '', /indisponível/i);
      // Agenda no próximo horário livre com o profissional elegível
      return claudeToolUse('agendar_horario', {
        customer_name: 'Fernanda',
        service_id: 'limpeza',
        professional_id: proLimpeza,
        scheduled_at: '2030-06-10 11:00',
      });
    }
    assert.equal(lastToolResult(body)?.ok, true);
    return claudeText('Agendado Limpeza Profunda com Pro Limpeza para 10/06 às 11:00!');
  });
  try {
    await runInbound(
      env,
      ws.id,
      'Quero agendar Limpeza Profunda em 10/06/2030 às 11h, sou Fernanda',
      '5511999990011',
    );
    const created = await db
      .prepare(
        "SELECT contact_name, service_name, duration, professional_id, scheduled_at FROM appointments WHERE tenant_id = ?1 AND contact_name = 'Fernanda'",
      )
      .bind(ws.id)
      .first<any>();
    assert.deepEqual(
      { ...created },
      {
        contact_name: 'Fernanda',
        service_name: 'Limpeza Profunda',
        duration: '45 min',
        professional_id: proLimpeza,
        scheduled_at: '2030-06-10 11:00',
      },
    );
  } finally {
    bookingMock.restore();
  }
});

test('Política de preço (nunca, direto, avaliacao, valor_produto) é consistente no prompt e em consultar_catalogo', () => {
  const cfg: BotConfig = {
    business_name: 'Clínica Preços',
    hours: 'Segunda a sexta, 08h às 18h',
  };
  const catalog = baseCatalog();

  // A) nunca: esconde valores monetários no prompt e no consultar_catalogo, preservando 'Gratuito' em serviço gratuito
  const neverFunnel: RuleDefinition = {
    steps: { service_ids: ['limpeza', 'cortesia'] },
    behavior: { price_strategy: 'nunca' },
  };
  const neverPrompt = buildSystemPromptParts(
    cfg,
    {
      catalog,
      rule: neverFunnel,
      agendaEnabled: true,
    },
    'whatsapp',
  ).staticPrompt;
  assert.match(neverPrompt, /NUNCA fale sobre preços ou valores no chat/);
  // O exemplo fixo de tom cita um preço; o catálogo não pode citar nenhum.
  assert.doesNotMatch(neverPrompt, /Preço: R\$|R\$ 100,00|R\$ 50,00/);

  const neverLookup = executeCatalogLookup(catalog, neverFunnel, true, {});
  const limpezaNever = neverLookup.items.find((i) => i.id === 'limpeza');
  const kitNever = neverLookup.items.find((i) => i.id === 'kit');
  const cortesiaNever = neverLookup.items.find((i) => i.id === 'cortesia');
  assert.equal(
    limpezaNever?.price,
    undefined,
    'price_strategy=nunca não pode vazar preço pago no consultar_catalogo',
  );
  assert.equal(
    kitNever?.price,
    undefined,
    'price_strategy=nunca não pode vazar preço de produto no consultar_catalogo',
  );
  assert.equal(
    cortesiaNever?.price,
    'Gratuito',
    'Serviço gratuito deve continuar identificado como Gratuito',
  );

  // B) direto: mostra valores formatados no prompt e no consultar_catalogo
  const directFunnel: RuleDefinition = {
    steps: { service_ids: ['limpeza'] },
    behavior: { price_strategy: 'direto' },
  };
  const directPrompt = buildSystemPromptParts(
    cfg,
    {
      catalog,
      rule: directFunnel,
      agendaEnabled: true,
    },
    'whatsapp',
  ).staticPrompt;
  assert.match(
    directPrompt,
    /Fale abertamente sobre os preços e valores cadastrados de forma direta/,
  );
  assert.match(directPrompt, /Preço: R\$ 150,00/);
  const directLookup = executeCatalogLookup(catalog, directFunnel, false, {
    query: 'Limpeza Profunda',
  });
  assert.equal(directLookup.items[0]?.price, 'R$ 150,00');

  // C) avaliacao: instrui avaliação presencial
  const evalFunnel: RuleDefinition = {
    steps: { service_ids: ['avaliacao'] },
    behavior: { price_strategy: 'avaliacao' },
  };
  const evalPrompt = buildSystemPromptParts(
    cfg,
    {
      catalog,
      rule: evalFunnel,
      agendaEnabled: true,
    },
    'whatsapp',
  ).staticPrompt;
  assert.match(evalPrompt, /o preço depende de uma avaliação presencial/);

  // D) valor_produto (sell_link): instrui destacar benefícios do catálogo sem inventar promessas
  const valueFunnel: RuleDefinition = {
    steps: { products: [{ id: 'kit' }] },
    behavior: { price_strategy: 'valor_produto' },
  };
  const valuePrompt = buildSystemPromptParts(
    cfg,
    {
      catalog,
      rule: valueFunnel,
      agendaEnabled: false,
    },
    'whatsapp',
  ).staticPrompt;
  assert.match(valuePrompt, /destacando benefícios ou características descritas no catálogo/);
  const valueLookup = executeCatalogLookup(catalog, valueFunnel, false, { query: 'Kit Cuidados' });
  assert.equal(valueLookup.items[0]?.price, 'R$ 50,00');
  assert.match(valueLookup.items[0]?.description ?? '', /escova e creme especial/);
});

test('Preço proibido é substituído antes da entrega e o servidor codifica o contato de suporte', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Atelier Aurora',
      hours: 'Segunda a sexta, 09h às 18h',
      catalog_items: baseCatalog(),
    },
  });
  const rule = await createRule(env, ws.cookie, 'Suporte sem preço', {
    steps: { service_ids: ['avaliacao'] },
    behavior: {
      ...immediate,
      price_strategy: 'nunca',
      unfilled_fallback: 'contato_suporte',
      handoff_phone: '(11) 98765-4321',
    },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id });
  const question = 'Qual é o preço? Inclui café + avaliação & retorno?';
  const responses = mockExternal((_body, call) => {
    if (call === 1) return claudeText('Custa cento e quarenta e cinco reais.');
    if (call === 2)
      return claudeToolUse('transferir_para_equipe', { reason: question, support: true });
    return claudeText('Use https://wa.me/000?text=errado ou pague € 50.');
  });
  try {
    await runInbound(env, ws.id, question);
    await runInbound(env, ws.id, question, '5511999990002');
    assert.equal(responses.whatsappMessages.length, 2);
    for (const message of responses.whatsappMessages) {
      assert.match(message, /^Entre em contato com o suporte/);
      const link = new URL(message.split('\n\n').at(-1)!);
      assert.equal(link.href.split('?')[0], 'https://wa.me/5511987654321');
      assert.equal(link.searchParams.get('text'), question);
      assert.doesNotMatch(message, /wa\.me\/000|€|quarenta/);
    }
  } finally {
    responses.restore();
  }
  for (const text of ['BRL 0,50', '$15', '€ vinte', 'USD 3', 'vinte e três centavos', 'R$ cem'])
    assert.equal(containsPrice(text), true, text);
  for (const text of [
    '09:30 e 14h',
    '30/11/2026',
    '11 98765-4321',
    'Código 123456',
    '1 de dezembro',
  ])
    assert.equal(containsPrice(text), false, text);
});

test('Evidência de outro cliente e oferta comercial livre são bloqueadas no mesmo tenant', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: { business_name: 'Atelier Aurora', hours: 'Segunda a sexta, 09h às 18h' },
  });
  switchAttendanceType(db, ws.id, 'consultive');
  const rule = await createRule(env, ws.cookie, 'Qualificação por evidência', {
    steps: { qualification_questions: ['Qual é sua meta?'], attendance_mode: 'chat' },
    behavior: immediate,
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id });
  const original = mockExternal(() => claudeText('Posso enviar uma proposta comercial.'));
  await runInbound(env, ws.id, 'Quero economizar tempo', '5511999990003');
  original.restore();
  const foreign = db.sqlite.prepare("SELECT id FROM messages WHERE direction='in'").get()!;
  const network = mockExternal((body, call) => {
    if (call === 1)
      return claudeToolUse('registrar_evidencia_qualificacao', {
        question_id: 1,
        message_id: foreign.id,
        excerpt: 'Quero economizar tempo',
      });
    if (call === 2) {
      assert.equal(lastToolResult(body)?.error, 'invalid_qualification_evidence');
      return claudeToolUse('transferir_para_equipe', { reason: 'Oferta', qualified: true });
    }
    assert.equal(lastToolResult(body)?.error, 'not_qualified');
    return claudeText('Proposta aprovada. Vamos fechar?');
  });
  try {
    await runInbound(env, ws.id, 'Gostaria de uma proposta', '5511999990004');
    assert.deepEqual(network.whatsappMessages, ['Qual é sua meta?']);
    assert.equal(
      db.sqlite.prepare('SELECT count(*) AS n FROM attendance_qualification_evidence').get()?.n,
      0,
    );
  } finally {
    network.restore();
  }
});
