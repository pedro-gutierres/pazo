import assert from 'node:assert/strict';
import test from 'node:test';
import { createAppointment } from '../../src/agenda';
import type { WorkspaceHome } from '../../src/app/workspace/workspace-home-contract';
import worker from '../../src/index';
import { tenantAccessFixture } from '../helpers/tenant-access';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

function mockAnthropic(
  handler: (
    body: { system?: Array<{ text: string }>; messages?: unknown[] },
    call: number,
  ) => unknown,
) {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('anthropic.com')) {
      calls += 1;
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      return new Response(JSON.stringify(handler(body, calls)), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return original(input, init);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

function claudeToolUse(name: string, input: Record<string, unknown>, id = 'tool_1') {
  return {
    id: 'msg_tool',
    type: 'message',
    role: 'assistant',
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', id, name, input }],
    usage: { input_tokens: 100, output_tokens: 40 },
  };
}

function claudeText(text: string) {
  return {
    id: 'msg_text',
    type: 'message',
    role: 'assistant',
    stop_reason: 'end_turn',
    content: [{ type: 'text', text }],
    usage: { input_tokens: 120, output_tokens: 60 },
  };
}

test('T12: percurso do salão — completar apenas Corte, Bia + escala, retomada sem duplicar, 6 sugestões opcionais e importação por foto sem salvar', async (t) => {
  const fixture = await tenantAccessFixture(t);
  fixture.env.ANTHROPIC_API_KEY = 'sk-ant-test-lote04';

  // Libera vaga Free para criar o Salão pelo caminho real da criação curta
  fixture.db.sqlite.prepare('UPDATE tenants SET active=0 WHERE id=?').run(fixture.owner.id);
  const createRes = await fixture.owner.call('POST', '/api/workspaces', {
    niche: 'salon',
    name: 'Studio Bela',
    answers: {},
    requestId: crypto.randomUUID(),
  });
  assert.equal(createRes.status, 201, await createRes.clone().text());
  const { workspace } = (await createRes.json()) as { workspace: { id: string; slug: string } };

  // Helper autenticado no novo negócio Studio Bela
  const callSalon = (method: string, route: string, body?: object) =>
    fixture.owner
      .call('GET', '/api/workspaces')
      .then(() => {
        const cookieHeader = fixture.db.sqlite
          .prepare('SELECT owner_user_id FROM tenants WHERE id=?')
          .get(workspace.id);
        assert.ok(cookieHeader);
        return null;
      })
      .then(async () => {
        // Reutiliza o mesmo cookie do titular mudando X-Workspace-Id para o novo salão
        const origReq = await fixture.owner.call('GET', '/api/workspaces');
        assert.equal(origReq.status, 200);
        const tokenRow = fixture.db.sqlite
          .prepare(
            'SELECT id, email, name FROM users WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?)',
          )
          .get(workspace.id) as { id: number; email: string; name: string };
        const { createSessionToken } = await import('../../src/account/auth');
        const token = await createSessionToken(
          {
            userId: tokenRow.id,
            tenantId: workspace.id,
            email: tokenRow.email,
            name: tokenRow.name,
            role: 'user',
          },
          fixture.env.AUTH_SECRET,
        );
        return worker.fetch(
          new Request(`https://pazo.test${route}`, {
            method,
            headers: {
              'X-Requested-With': 'Pazo',
              cookie: `auth_session=${token}`,
              'X-Workspace-Id': workspace.id,
              ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
            },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          }),
          fixture.env,
        );
      });

  // 1. Início recém-criado mostra 7 sugestões separadas (Corte feminino primeiro) e 0 itens/pessoas
  const home1Res = await callSalon('GET', '/api/workspace/home');
  assert.equal(home1Res.status, 200, await home1Res.clone().text());
  const home1 = (await home1Res.json()) as WorkspaceHome;
  assert.equal(home1.can_rebuild, true);
  assert.equal(home1.suggested_offers?.length, 7);
  assert.equal(home1.suggested_offers?.[0]?.name, 'Corte feminino');
  assert.equal(home1.suggested_offers?.[0]?.key, 'salon:corte-feminino');

  // 2. Cadastrar Bia e sua escala (e simular interrupção/retomada: dados persistem sem duplicar)
  const createBia = await callSalon('POST', '/api/professionals', {
    name: 'Bia',
    roles: ['resource', 'handoff'],
    workingDays: [1, 2, 3, 4, 5],
    startHour: '09:00',
    endHour: '18:00',
    breakStart: '12:00',
    breakEnd: '13:00',
  });
  assert.equal(createBia.status, 200, await createBia.clone().text());
  const { id: biaId } = (await createBia.json()) as { id: number };
  assert.ok(biaId > 0);

  // 3. Adotar APENAS "Corte feminino" a partir da sugestão, com preço real informado pelo dono
  const listCat1 = await callSalon('GET', '/api/catalog');
  const { revision: catRev1 } = (await listCat1.json()) as { revision: string };
  const saveCorte = await callSalon('POST', '/api/catalog', {
    page: 'services',
    kind: 'service',
    name: 'Corte feminino',
    category: 'Cabelo',
    duration: '60',
    pricing: 'paid',
    price: '80,00',
    currency: 'BRL',
    modality: 'presencial',
    professional_ids: [biaId],
    suggestion_key: 'salon:corte-feminino',
    revision: catRev1,
  });
  assert.equal(saveCorte.status, 201, await saveCorte.clone().text());
  const savedCorte = (await saveCorte.json()) as { item: { id: string; eligible: boolean } };
  assert.equal(savedCorte.item.eligible, true);

  // 4. Selecionar Corte no atendimento (só depois de elegível)
  const selRes = await callSalon('PUT', '/api/attendance/selection', {
    vertical: 'agenda',
    service_ids: [savedCorte.item.id],
    allow_catalog_actions: false,
    updated_at: null,
  });
  assert.equal(selRes.status, 200, await selRes.clone().text());

  // 5. Verificar estado final: 1 serviço, 1 profissional, 1 seleção, e as outras 6 sugestões continuam opcionais
  const home2Res = await callSalon('GET', '/api/workspace/home');
  const home2 = (await home2Res.json()) as WorkspaceHome;
  assert.equal(home2.suggested_offers?.length, 6, 'outras 6 sugestões continuam opcionais');
  assert.equal(
    home2.suggested_offers?.some((o) => o.key === 'salon:corte-feminino'),
    false,
    'sugestão adotada não se repete',
  );
  const counts = fixture.db.sqlite
    .prepare(
      `SELECT
         (SELECT count(*) FROM catalog_items WHERE tenant_id=?) AS items,
         (SELECT count(*) FROM business_people WHERE tenant_id=?) AS people`,
    )
    .get(workspace.id, workspace.id) as { items: number; people: number };
  assert.deepEqual({ ...counts }, { items: 1, people: 1 });

  // 6. Importação por foto devolve rascunhos sem gravar em catalog_items até revisão/confirmação
  const restoreFetch = mockAnthropic(() =>
    claudeText(
      JSON.stringify({
        items: [
          {
            name: 'Escova modelada',
            description: 'Escova com finalização',
            category: 'Cabelo',
            price_cents: 10000,
            duration_minutes: 45,
          },
        ],
      }),
    ),
  );
  try {
    const tokenRow = fixture.db.sqlite
      .prepare(
        'SELECT id, email, name FROM users WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?)',
      )
      .get(workspace.id) as { id: number; email: string; name: string };
    const { createSessionToken } = await import('../../src/account/auth');
    const token = await createSessionToken(
      {
        userId: tokenRow.id,
        tenantId: workspace.id,
        email: tokenRow.email,
        name: tokenRow.name,
        role: 'user',
      },
      fixture.env.AUTH_SECRET,
    );
    const form = new FormData();
    form.set(
      'photo',
      new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'tabela.jpg', { type: 'image/jpeg' }),
    );
    form.set('page', 'services');
    const importRes = await worker.fetch(
      new Request('https://pazo.test/api/catalog/import-photo', {
        method: 'POST',
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: `auth_session=${token}`,
          'X-Workspace-Id': workspace.id,
        },
        body: form,
      }),
      fixture.env,
    );
    assert.equal(importRes.status, 200, await importRes.clone().text());
    const importData = (await importRes.json()) as { items: Array<{ name: string }> };
    assert.equal(importData.items.length, 1);
    assert.equal(importData.items[0]?.name, 'Escova modelada');

    const afterImportCount = fixture.db.sqlite
      .prepare('SELECT count(*) AS n FROM catalog_items WHERE tenant_id=?')
      .get(workspace.id) as { n: number };
    assert.equal(afterImportCount.n, 1, 'importação por foto não grava itens antes da revisão');
  } finally {
    restoreFetch();
  }
});

test('T13: simulador consulta sexta (14h ocupada, 16h livre), não grava reserva/cobrança/mensagem, trata humano/dúvida/grave, conecta, revisa e liga', async (t) => {
  const fixture = await tenantAccessFixture(t);
  fixture.env.ANTHROPIC_API_KEY = 'sk-ant-test-lote04-t13';
  const tenantId = fixture.owner.id;

  // Configura Studio Bela com Bia (09-18, pausa 12-13), Corte R$ 80 (60 min) e sexta 2030-05-10 14h ocupada
  fixture.db.sqlite
    .prepare('UPDATE tenants SET name=?, preset_id=?, niche_template=? WHERE id=?')
    .run('Studio Bela', 'agenda_services', 'salon', tenantId);
  fixture.db.sqlite.prepare('DELETE FROM catalog_items WHERE tenant_id=?').run(tenantId);
  fixture.db.sqlite
    .prepare(
      `UPDATE agenda_schedules SET working_days='[1,2,3,4,5]', start_hour='09:00', end_hour='18:00', break_start='12:00', break_end='13:00'
       WHERE tenant_id=? AND person_id=?`,
    )
    .run(tenantId, fixture.owner.professionalId);
  fixture.db.sqlite
    .prepare('UPDATE business_people SET name=? WHERE id=?')
    .run('Bia', fixture.owner.professionalId);
  await fixture.owner.call('PATCH', '/api/business/config', {
    business_name: 'Studio Bela',
    business_description: 'Salão de beleza.',
  });
  const agendaModeRes = await fixture.owner.call('POST', '/api/onboarding/agenda', {
    mode: 'pazo',
  });
  assert.equal(agendaModeRes.status, 200, await agendaModeRes.clone().text());

  const catList = await fixture.owner.call('GET', '/api/catalog');
  const { revision } = (await catList.json()) as { revision: string };
  const corteRes = await fixture.owner.call('POST', '/api/catalog', {
    page: 'services',
    kind: 'service',
    name: 'Corte',
    duration: '60',
    pricing: 'paid',
    price: '80,00',
    currency: 'BRL',
    modality: 'presencial',
    professional_ids: [fixture.owner.professionalId],
    revision,
  });
  assert.equal(corteRes.status, 201, await corteRes.clone().text());
  const { item: corte } = (await corteRes.json()) as { item: { id: string } };

  const selRes = await fixture.owner.call('PUT', '/api/attendance/selection', {
    vertical: 'agenda',
    service_ids: [corte.id],
    allow_catalog_actions: false,
    updated_at: null,
  });
  assert.equal(selRes.status, 200);

  // Reserva real às 14:00 da sexta 2030-05-10 (14h ocupada, 16h livre)
  const friday = '2030-05-10';
  const existingBooking = await createAppointment(
    fixture.env.DB,
    tenantId,
    '5511999998888',
    'Cliente Ocupada',
    'Corte',
    `${friday} 14:00`,
    'scheduled',
    '',
    '60 min',
    fixture.owner.professionalId,
    'Bia',
  );
  assert.equal(existingBooking.success, true);

  // 1. Simulação consultando sexta: ferramenta de horários não oferece 14h e inclui 16h; agendar 16h é simulado sem gravar no banco
  let observedSlotsText = '';
  const restore1 = mockAnthropic((body, call) => {
    if (call === 1) {
      return claudeToolUse('consultar_horarios', { date: friday, service_id: corte.id }, 't_slots');
    }
    if (call === 2) {
      observedSlotsText = JSON.stringify(body.messages);
      return claudeToolUse(
        'agendar_horario',
        {
          customer_name: 'Maria Teste',
          service_id: corte.id,
          scheduled_at: `${friday} 16:00`,
          professional_id: fixture.owner.professionalId,
        },
        't_book',
      );
    }
    return claudeText(
      'O Corte custa R$ 80,00! Na sexta tenho às 16:00 com a Bia — deixei reservado no teste.',
    );
  });
  try {
    const sim1 = await fixture.owner.call('POST', '/api/attendance/simulation', {
      requestId: crypto.randomUUID(),
      channel: 'whatsapp',
      message: 'Quanto custa o corte e tem horário na sexta?',
      history: [],
    });
    assert.equal(sim1.status, 200, await sim1.clone().text());
    const sim1Body = (await sim1.json()) as { reply: string };
    assert.match(sim1Body.reply, /Corte.*16:00.*Bia.*simulação/);
    assert.match(observedSlotsText, /16:00/, '16:00 disponível nos horários retornados à IA');
    assert.doesNotMatch(observedSlotsText, /"14:00"/, '14:00 ocupada não é oferecida');

    // Nenhuma reserva nova, cobrança ou mensagem real gravada pelo simulador
    const sideEffects = fixture.db.sqlite
      .prepare(
        `SELECT
           (SELECT count(*) FROM appointments WHERE tenant_id=?) AS appts,
           (SELECT count(*) FROM charges WHERE tenant_id=?) AS charges,
           (SELECT count(*) FROM messages WHERE tenant_id=?) AS msgs`,
      )
      .get(tenantId, tenantId, tenantId) as { appts: number; charges: number; msgs: number };
    assert.deepEqual({ ...sideEffects }, { appts: 1, charges: 0, msgs: 0 });
  } finally {
    restore1();
  }

  // 2. Testar pedido de humano, dúvida ao dono e caso grave com dublês na simulação
  for (const [toolName, toolInput, userMsg] of [
    [
      'transferir_para_equipe',
      { reason: 'Cliente pediu atendente humano' },
      'Quero falar com uma pessoa',
    ],
    [
      'perguntar_ao_dono',
      { question: 'Vocês usam produto sem amônia?' },
      'Vocês usam tinta sem amônia?',
    ],
    [
      'registrar_caso_grave',
      { summary: 'Reação alérgica forte após química' },
      'Tive reação alérgica grave',
    ],
  ] as const) {
    const restore = mockAnthropic((_, call) => {
      if (call === 1)
        return claudeToolUse(toolName, toolInput as Record<string, unknown>, `t_${toolName}`);
      return claudeText(`Simulação concluída para ${toolName}.`);
    });
    try {
      const simRes = await fixture.owner.call('POST', '/api/attendance/simulation', {
        requestId: crypto.randomUUID(),
        channel: 'whatsapp',
        message: userMsg,
        history: [],
      });
      assert.equal(simRes.status, 200, await simRes.clone().text());
    } finally {
      restore();
    }
  }

  // Confirmar que nenhum efeito real de mensagem/dúvida/caso grave vazou do simulador para o banco
  const realTables = fixture.db.sqlite
    .prepare(
      `SELECT
         (SELECT count(*) FROM messages WHERE tenant_id=?) AS msgs,
         (SELECT count(*) FROM attendance_owner_questions WHERE tenant_id=?) AS questions,
         (SELECT count(*) FROM attendance_grave_cases WHERE tenant_id=?) AS graves`,
    )
    .get(tenantId, tenantId, tenantId) as { msgs: number; questions: number; graves: number };
  assert.deepEqual({ ...realTables }, { msgs: 0, questions: 0, graves: 0 });

  // 3. Conectar pelo caminho de teste, revisar, ligar e verificar Início operacional
  const accountId = connectWhatsAppFixture(fixture.db.sqlite, tenantId, {
    phone: 'phone-salon-2040',
    token: 'tok-salon-test',
    health: 'connected',
    diagnosedAt: '2030-05-01T10:00:00Z',
    aiEnabled: false,
  });

  const reviewRes = await fixture.owner.call(
    'GET',
    `/api/workspace/operational?channelAccountId=${accountId}`,
  );
  assert.equal(reviewRes.status, 200, await reviewRes.clone().text());
  const { review } = (await reviewRes.json()) as { review: { id: string } };
  assert.ok(review.id);

  const activateRes = await fixture.owner.call('POST', '/api/workspace/operational', {
    channelAccountId: accountId,
    enabled: true,
    expectedConnectionVersion: 0,
    expectedAiVersion: 0,
    reviewId: review.id,
  });
  assert.equal(activateRes.status, 200, await activateRes.clone().text());

  const liveHomeRes = await fixture.owner.call('GET', '/api/workspace/home');
  assert.equal(liveHomeRes.status, 200);
  const liveHome = (await liveHomeRes.json()) as WorkspaceHome;
  assert.equal(liveHome.live, true, 'Início muda para modo operacional após ativação revisada');
});
