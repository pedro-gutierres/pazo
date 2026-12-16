import test from 'node:test';
import assert from 'node:assert/strict';
import { runDayBeforeConfirmations } from '../../src/index';
import { resolveAttendance } from '../../src/rules/contract';
import { extractJobs } from '../../src/channels';
import {
  handoffRule,
  seedRule,
  claudeText,
  claudeToolUse,
  lastToolResult,
  withQualificationEvidence,
} from '../helpers/rule-fixtures';
import { setWhatsAppAiFixture } from '../helpers/whatsapp-fixtures';
import { account, api, immediate, operate, ready, setup } from '../helpers/account-fixtures';
import {
  captureReplyJobs,
  inbound,
  mockNetwork,
  queueJob,
  setChannelConfig,
  setLinkedRuleBehavior,
} from '../helpers/reply-fixtures';

test('WhatsApp alterna entre suporte e funil no mesmo contato e respeita pausa individual', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  const original = globalThis.fetch;
  const sent: string[] = [];
  let aiTurns = 0;
  globalThis.fetch = async (input, init) => {
    const body = JSON.parse(String(init?.body));
    if (String(input).includes('anthropic')) {
      aiTurns++;
      const prompt = JSON.stringify(body.system);
      if (aiTurns === 1) {
        assert.match(prompt, /Cliente com algo que já existe/);
        return Response.json(
          claudeText('A equipe pode ajudar com horários e disponibilidade por aqui.'),
        );
      }
      if (aiTurns === 2) {
        assert.match(prompt, /Este contato já interagiu anteriormente/);
        assert.match(JSON.stringify(body.messages), /meu agendamento/);
        return Response.json(claudeText('Qual dia seria melhor para a nova consulta?'));
      }
      return Response.json(claudeText('Claro! Como posso ajudar você hoje?'));
    }
    sent.push(body.text.body);
    return Response.json({ messages: [{ id: 'intent-' + sent.length }] });
  };
  try {
    assert.equal(
      (await inbound(env, user.id, 'existing', 'Preciso de ajuda com meu agendamento.')).acked,
      true,
    );
    assert.equal(sent[0], 'A equipe pode ajudar com horários e disponibilidade por aqui.');
    assert.equal(await db.prepare('SELECT count(*) AS n FROM appointments').first('n'), 0);
    const id = await db
      .prepare('SELECT id FROM conversations WHERE tenant_id=?1')
      .bind(user.id)
      .first<string>('id');
    const path = '/api/channels/whatsapp/conversations/' + id;
    const marked = await api(
      env,
      path + '/customer-status',
      user.cookie,
      { returning_customer: true },
      'PATCH',
    );
    assert.equal(marked.status, 200);
    assert.deepEqual(await marked.json(), { returning_customer: 1 });
    assert.equal(
      (await inbound(env, user.id, 'new-booking', 'Agora quero agendar uma consulta nova.')).acked,
      true,
    );
    assert.equal(sent[1], 'Qual dia seria melhor para a nova consulta?');
    assert.equal((await inbound(env, user.id, 'greeting', 'Oi!')).acked, true);
    assert.equal(sent[2], 'Claro! Como posso ajudar você hoje?');
    assert.equal((await api(env, path + '/pause', user.cookie, { paused: true })).status, 200);
    assert.equal((await inbound(env, user.id, 'paused', 'Mais uma consulta.')).acked, true);
    assert.equal(aiTurns, 3);
    assert.equal(sent.length, 3);
  } finally {
    globalThis.fetch = original;
  }
});

test('WhatsApp receives and replies to BSUIDs and reuses conversations when Meta supplies both identifiers', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  const phoneNumberId = 'phone-' + user.id;
  const phone = '5511999999999';
  const bsuid = 'BR.0012345abcd';
  const newBsuid = 'BR.005678abcd';
  const notify = (id: string, from?: string, fromUserId?: string) =>
    extractJobs({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: phoneNumberId },
                contacts: [
                  { user_id: fromUserId, wa_id: from, profile: { username: 'cliente_teste' } },
                ],
                messages: [
                  {
                    id,
                    ...(from ? { from } : {}),
                    ...(fromUserId ? { from_user_id: fromUserId } : {}),
                    type: 'text',
                    text: { body: 'Olá, pode me ajudar?' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });

  const network = mockNetwork();
  try {
    assert.deepEqual(notify('sem-contato'), []);
    for (const event of [
      notify('telefone', phone),
      notify('vinculo', phone, bsuid),
      notify('sem-telefone', undefined, bsuid),
      notify('novo-contato', undefined, newBsuid),
      notify('vinculo-novo', '5511999998888', newBsuid),
    ]) {
      assert.equal(event.length, 1);
      assert.deepEqual(await queueJob(env, event[0]), { acked: true, retried: false });
    }
    const rows = await db
      .prepare(`SELECT c.id,c.external_contact_id,ct.phone AS wa_contact_phone,ct.whatsapp_bsuid AS wa_contact_bsuid
      FROM conversations c LEFT JOIN contacts ct ON ct.id=c.contact_id
      WHERE c.tenant_id=?1 ORDER BY c.external_contact_id`)
      .bind(user.id)
      .all();
    assert.equal(rows.results.length, 2);
    assert.deepEqual(
      { ...rows.results[0] },
      {
        id: rows.results[0].id,
        external_contact_id: phone,
        wa_contact_phone: phone,
        wa_contact_bsuid: bsuid,
      },
    );
    assert.deepEqual(
      { ...rows.results[1] },
      {
        id: rows.results[1].id,
        external_contact_id: newBsuid,
        wa_contact_phone: '5511999998888',
        wa_contact_bsuid: newBsuid,
      },
    );
    const manual = await api(
      env,
      `/api/channels/whatsapp/conversations/${rows.results[1].id}/send`,
      user.cookie,
      { text: 'Resposta manual' },
    );
    assert.equal(manual.status, 200);
    assert.equal(((await manual.json()) as any).channel_sent, true);
    const sent = network.calls.filter(
      (call) => call.url.endsWith('/messages') && call.url.includes('graph.facebook.com'),
    );
    assert.equal(sent.length, 6);
    assert.equal(sent[0].body.to, phone);
    assert.deepEqual(
      sent.slice(1).map((call) => call.body.recipient),
      [bsuid, bsuid, newBsuid, newBsuid, newBsuid],
    );
    assert.ok(sent.slice(1).every((call) => !('to' in call.body)));
    assert.equal(
      await db
        .prepare(`SELECT COUNT(DISTINCT conversation_id) AS n FROM messages
      WHERE external_message_id IN ('telefone','vinculo','sem-telefone')`)
        .first('n'),
      1,
    );
  } finally {
    network.restore();
  }
});

test('Fila e cron não chamam IA nem enviam mensagens enquanto pausados', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  setWhatsAppAiFixture(db.sqlite, user.id, false);
  const tomorrow = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
  }).format(new Date(Date.now() + 86400000));
  await db
    .prepare(
      "INSERT INTO appointments(tenant_id,contact_phone,contact_name,scheduled_at,status,professional_id,ends_at) SELECT ?1,'5511999999999','Pessoa',?2,'scheduled',id,substr(?2,1,11)||'10:30' FROM business_people WHERE tenant_id=?1",
    )
    .bind(user.id, tomorrow + ' 10:00')
    .run();
  const network = mockNetwork();
  try {
    await inbound(env, user.id);
    const cron = await runDayBeforeConfirmations(env, user.id);
    assert.equal(cron.sent, 0);
    assert.equal(network.calls.length, 0);
  } finally {
    network.restore();
  }
});

test('Pausa durante a geração impede envio e devolve reserva sem criar consulta', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  const original = fetch;
  let sent = 0;
  globalThis.fetch = async (input) => {
    if (String(input).includes('anthropic')) {
      setWhatsAppAiFixture(db.sqlite, user.id, false);
      return Response.json(claudeText('Olá!'));
    }
    sent++;
    throw new Error('Não deveria enviar');
  };
  try {
    await inbound(env, user.id);
    assert.equal(sent, 0);
    assert.equal(
      await db
        .prepare("SELECT status FROM plan_usage WHERE metric='responses' AND tenant_id=?1")
        .bind(user.id)
        .first('status'),
      'released',
    );
    assert.equal((await db.prepare('SELECT count(*) AS n FROM appointments').first<any>()).n, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test('Três mensagens disparam uma chamada e uma resposta de cota ao fim da janela', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  const attendance = resolveAttendance(
    await setLinkedRuleBehavior(env, user.cookie, 'whatsapp', {}),
    true,
  );
  assert.equal(attendance.response_delay_seconds, 90);
  const jobs = captureReplyJobs(env);
  const network = mockNetwork();
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  try {
    const messages = ['Olá', 'Quero orçamento', 'Para o dia 20'];
    for (const [index, message] of messages.entries()) {
      const result = await inbound(env, user.id, 'fragmento-' + index, message);
      assert.equal(result.acked, true);
      now += 1000;
    }
    assert.equal(jobs[0].delay, 0);
    assert.ok(jobs[1].delay >= 15 && jobs[1].delay <= 30);
    assert.ok(jobs[2].delay >= 15 && jobs[2].delay <= 30);
    assert.equal(network.calls.length, 0);
    assert.equal((await queueJob(env, jobs[0].job)).acked, true);
    assert.equal((await queueJob(env, jobs[1].job)).acked, true);
    assert.equal(network.calls.length, 0);
    assert.equal((await queueJob(env, jobs[2].job)).retried, true);
    now += jobs[2].delay * 1000;
    assert.equal((await queueJob(env, jobs[2].job)).acked, true);
    assert.equal((await queueJob(env, jobs[2].job)).acked, true);

    const model = network.calls.filter(({ url }) => url.includes('anthropic'));
    assert.equal(model.length, 1);
    assert.equal(model[0].body.messages.at(-1).content, messages.join('\n\n'));
    assert.equal(network.calls.filter(({ body }) => body?.type === 'text').length, 1);
    const usage = await db
      .prepare("SELECT request_id,status,amount FROM plan_usage WHERE metric='responses'")
      .first<any>();
    assert.deepEqual(
      { ...usage },
      {
        request_id: 'reply:' + jobs[2].job.conversationId + ':' + jobs[2].job.triggerMessageId,
        status: 'completed',
        amount: 1,
      },
    );
    assert.equal(
      await db
        .prepare("SELECT COUNT(*) AS n FROM messages WHERE direction='in' AND status='answered'")
        .first('n'),
      3,
    );
    assert.equal(
      await db
        .prepare('SELECT reply_scheduled_for FROM conversations')
        .first('reply_scheduled_for'),
      null,
    );
  } finally {
    Date.now = originalNow;
    network.restore();
  }
});

test('Pausa humana durante a espera cancela a janela mesmo após reativar a conversa', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  await setLinkedRuleBehavior(env, user.cookie, 'whatsapp', {});
  const jobs = captureReplyJobs(env);
  const network = mockNetwork();
  try {
    await inbound(env, user.id, 'durante-a-espera');
    const { job } = jobs[0];
    const pausePath = '/api/channels/whatsapp/conversations/' + job.conversationId + '/pause';
    assert.equal((await api(env, pausePath, user.cookie, { paused: true })).status, 200);
    assert.equal((await api(env, pausePath, user.cookie, { paused: false })).status, 200);
    assert.equal((await queueJob(env, job)).acked, true);
    assert.equal(network.calls.length, 0);
    assert.equal(
      await db
        .prepare("SELECT status FROM messages WHERE external_message_id='durante-a-espera'")
        .first('status'),
      'answered',
    );
    assert.equal(
      await db.prepare("SELECT COUNT(*) AS n FROM plan_usage WHERE metric='responses'").first('n'),
      0,
    );
  } finally {
    network.restore();
  }
});

test('Transferência só pausa após o envio e a reativação limpa motivo e data', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  await ready(db, user.id);
  const created = await api(env, '/api/rules', user.cookie, {
    ...handoffRule,
    name: 'Equipe',
    behavior: immediate,
    steps: { ...handoffRule.steps, whatsapp_phone: '(11) 98765-4321' },
  });
  assert.equal(created.status, 201);
  const { rule } = (await created.json()) as any;
  assert.equal(rule.steps.whatsapp_phone, '11987654321');
  assert.equal(
    (await setChannelConfig(env, user.cookie, 'whatsapp', { rule_id: rule.id })).status,
    200,
  );
  assert.equal((await operate(env, user.cookie)).status, 200);
  const early = mockNetwork((body, call) => {
    if (call === 1) return claudeToolUse('transferir_para_equipe', { reason: 'Pediu proposta' });
    assert.equal(lastToolResult(body)?.ok, false);
    assert.equal(lastToolResult(body)?.error, 'not_qualified');
    return claudeText('Qual é sua meta principal?');
  });
  try {
    assert.equal((await inbound(env, user.id, 'handoff-early')).acked, true);
    assert.equal(await db.prepare('SELECT ai_paused FROM conversations').first('ai_paused'), 0);
    assert.doesNotMatch(
      early.calls.find(({ body }) => body?.type === 'text')!.body.text.body,
      /wa\.me|Vou encaminhar/,
    );
  } finally {
    early.restore();
  }

  const transition = 'Você pode seguir com nossa equipe.';
  const network = mockNetwork((body, call) => {
    if (call === 1)
      return withQualificationEvidence(
        body,
        claudeToolUse('transferir_para_equipe', { reason: 'Pediu proposta' }),
        ['Quero reduzir o tempo de atendimento'],
      );
    assert.equal(lastToolResult(body)?.ok, true);
    return claudeText(transition);
  });
  try {
    assert.equal(
      (await inbound(env, user.id, undefined, 'Quero reduzir o tempo de atendimento')).acked,
      true,
    );
    const conversation = await db
      .prepare('SELECT id,ai_paused,handoff_reason,handoff_at FROM conversations')
      .first<any>();
    assert.equal(conversation.ai_paused, 1);
    assert.equal(conversation.handoff_reason, 'Pediu proposta');
    assert.ok(Number.isFinite(Date.parse(conversation.handoff_at)));
    const expected =
      transition +
      '\n\nEnvie uma mensagem pelo WhatsApp para continuar o atendimento: https://wa.me/5511987654321';
    assert.equal(
      await db
        .prepare("SELECT body FROM messages WHERE direction='out' ORDER BY id DESC LIMIT 1")
        .first('body'),
      expected,
    );
    assert.equal(network.calls.find(({ body }) => body?.type === 'text')?.body.text.body, expected);

    const sync = await api(
      env,
      '/api/channels/whatsapp/conversations/sync?active_conversation_id=' + conversation.id,
      user.cookie,
    );
    assert.equal(((await sync.json()) as any).active_handoff_reason, 'Pediu proposta');
    const resumed = await api(
      env,
      '/api/channels/whatsapp/conversations/' + conversation.id + '/pause',
      user.cookie,
      { paused: false },
    );
    assert.deepEqual(await resumed.json(), {
      success: true,
      ai_paused: false,
      handoff_reason: null,
      handoff_at: null,
    });
    const state = await db
      .prepare('SELECT ai_paused,handoff_reason,handoff_at FROM conversations')
      .first();
    assert.deepEqual({ ...state }, { ai_paused: 0, handoff_reason: null, handoff_at: null });
  } finally {
    network.restore();
  }
});

test('Reentrega de texto dividido retoma a parte pendente e completa a transferência uma vez', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  await ready(db, user.id);
  const ruleId = await seedRule(
    env.DB,
    user.id,
    {
      ...handoffRule,
      behavior: { ...immediate, split_messages: true },
    },
    'parcelado',
  );
  assert.equal(
    (await setChannelConfig(env, user.cookie, 'whatsapp', { rule_id: ruleId })).status,
    200,
  );
  assert.equal((await operate(env, user.cookie)).status, 200);
  const original = globalThis.fetch;
  const sendAttempts: string[] = [];
  let modelCalls = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('anthropic')) {
      modelCalls++;
      return Response.json(
        withQualificationEvidence(
          JSON.parse(String(init?.body)),
          claudeToolUse(
            'transferir_para_equipe',
            { reason: 'Pediu equipe' },
            { text: 'Parte 1\n\nParte 2\n\nParte 3\n\nParte 4', stopReason: 'end_turn' },
          ),
          ['Quero organizar o fluxo de vendas'],
        ),
      );
    }
    assert.ok(url.endsWith('/messages'));
    const { text } = JSON.parse(String(init?.body));
    sendAttempts.push(text.body);
    if (sendAttempts.length === 2) return new Response('', { status: 429 });
    return Response.json({ messages: [{ id: 'sent-' + sendAttempts.length }] });
  };
  try {
    const job = {
      phoneNumberId: 'phone-' + user.id,
      from: '5511999999999',
      channel: 'whatsapp' as const,
      waMessageId: 'dividido',
      type: 'text',
      text: 'Quero organizar o fluxo de vendas',
    };
    assert.equal((await queueJob(env, job)).retried, true);
    assert.equal(await db.prepare('SELECT ai_paused FROM conversations').first('ai_paused'), 0);
    assert.equal((await queueJob(env, job, 2)).acked, true);
    assert.equal((await queueJob(env, job, 3)).acked, true);
    assert.equal(modelCalls, 1);
    assert.deepEqual(sendAttempts, ['Parte 1', 'Parte 2', 'Parte 2', 'Parte 3\n\nParte 4']);
    const history = await db
      .prepare("SELECT body FROM messages WHERE direction='out' ORDER BY id")
      .all();
    assert.deepEqual(
      history.results.map((row: any) => row.body),
      ['Parte 1', 'Parte 2', 'Parte 3\n\nParte 4'],
    );
    assert.equal(
      await db.prepare('SELECT handoff_reason FROM conversations').first('handoff_reason'),
      'Pediu equipe',
    );
    assert.equal(
      await db
        .prepare(
          "SELECT COUNT(*) AS n FROM plan_usage WHERE metric='responses' AND status='completed'",
        )
        .first('n'),
      1,
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('Resposta em fila é regenerada quando a versão da regra muda durante a geração', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  await ready(db, user.id);
  const created = await api(env, '/api/rules', user.cookie, {
    ...handoffRule,
    name: 'Qualificação',
    behavior: { response_delay_seconds: 15, custom_instructions: 'MARCADOR_ANTIGO' },
  });
  const { rule } = (await created.json()) as any;
  assert.equal(
    (await setChannelConfig(env, user.cookie, 'whatsapp', { rule_id: rule.id })).status,
    200,
  );
  assert.equal((await operate(env, user.cookie)).status, 200);
  const jobs = captureReplyJobs(env);
  await inbound(env, user.id, 'funil-trocado-na-fila');
  assert.equal(jobs.length, 1);
  const { job } = jobs[0];
  await db
    .prepare('UPDATE conversations SET reply_scheduled_for=0 WHERE id=?1')
    .bind(job.conversationId)
    .run();

  const previousFetch = globalThis.fetch;
  const sent: string[] = [];
  let drafted = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const request = JSON.parse(String(init?.body));
    if (url.includes('anthropic')) {
      if (++drafted === 1) {
        assert.match(JSON.stringify(request), /Qual é sua meta/);
        assert.match(JSON.stringify(request), /MARCADOR_ANTIGO/);
        const change = {
          updated_at: rule.updated_at,
          behavior: { ...rule.behavior, custom_instructions: 'MARCADOR_NOVO' },
        };
        const path = '/api/rules/' + rule.id;
        const first = await api(env, path, user.cookie, change, 'PATCH');
        assert.equal(first.status, 409);
        const { confirmation } = (await first.json()) as any;
        assert.equal(
          (await api(env, path, user.cookie, { ...change, confirmation }, 'PATCH')).status,
          200,
        );
        return Response.json({
          content: [{ type: 'text', text: 'Resposta antiga.' }],
          stop_reason: 'end_turn',
        });
      }
      assert.match(JSON.stringify(request), /MARCADOR_NOVO/);
      assert.doesNotMatch(JSON.stringify(request), /MARCADOR_ANTIGO/);
      return Response.json({
        content: [{ type: 'text', text: 'O prazo é de dois dias.' }],
        stop_reason: 'end_turn',
      });
    }
    assert.match(url, /\/messages$/);
    sent.push(request.text.body);
    return Response.json({ messages: [{ id: 'versao-atual' }] });
  };
  try {
    assert.equal((await queueJob(env, job)).retried, true);
    assert.deepEqual(sent, []);
    assert.equal((await queueJob(env, job, 2)).acked, true);
    assert.deepEqual(sent, ['Qual é sua meta?']);
    assert.equal(drafted, 2);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('Envio sem confirmação pausa por falha técnica sem repetir o envio nem concluir transferência', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  await ready(db, user.id);
  const ruleId = await seedRule(env.DB, user.id, { ...handoffRule, behavior: immediate });
  assert.equal(
    (await setChannelConfig(env, user.cookie, 'whatsapp', { rule_id: ruleId })).status,
    200,
  );
  assert.equal((await operate(env, user.cookie)).status, 200);
  const original = globalThis.fetch;
  let sends = 0;
  globalThis.fetch = async (input) => {
    if (String(input).includes('anthropic')) {
      return Response.json(
        claudeToolUse(
          'transferir_para_equipe',
          { reason: 'Pediu proposta', qualified: true },
          {
            text: 'Vou encaminhar.',
            stopReason: 'end_turn',
          },
        ),
      );
    }
    sends++;
    return new Response('', { status: 503 });
  };
  try {
    assert.equal((await inbound(env, user.id, 'envio-incerto')).acked, true);
    assert.equal((await inbound(env, user.id, 'envio-incerto')).acked, true);
    assert.equal(sends, 1);
    const state = await db
      .prepare('SELECT ai_paused,handoff_reason,handoff_at FROM conversations')
      .first();
    assert.equal(state?.ai_paused, 1);
    assert.equal(
      state?.handoff_reason,
      'Envio sem confirmação. Revise a conversa antes de retomar a IA.',
    );
    assert.ok(state?.handoff_at);
    assert.equal(
      db.sqlite
        .prepare("SELECT count(*) AS n FROM tracking_events WHERE webhook_event='ai.handoff'")
        .get()?.n,
      0,
    );
    assert.equal(
      await db.prepare("SELECT status FROM plan_usage WHERE metric='responses'").first('status'),
      'released',
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('Rejeição de envio pausa o atendimento e só tenta o aviso antes de qualquer parte confirmada', async (t) => {
  const notice = 'Desculpe, ocorreu um problema e não consegui concluir este atendimento.';
  for (const [scenario, modelText, expectedAttempts, persisted] of [
    ['aviso rejeitado', 'Resposta gerada', ['Resposta gerada', notice], []],
    ['resposta parcial', 'Parte 1\n\nParte 2', ['Parte 1', 'Parte 2'], ['Parte 1']],
  ] as const) {
    await t.test(scenario, async (subtest) => {
      const { db, env } = setup();
      subtest.after(() => db.sqlite.close());
      const user = await account(env);
      await ready(db, user.id);
      await setLinkedRuleBehavior(env, user.cookie, 'whatsapp', {
        ...immediate,
        split_messages: true,
      });
      const attempts: string[] = [];
      subtest.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
        if (input.includes('anthropic')) return Response.json(claudeText(modelText));
        assert.ok(input.endsWith('/messages'));
        const { text } = JSON.parse(String(init?.body));
        attempts.push(text.body);
        if (text.body === 'Parte 1') return Response.json({ messages: [{ id: 'confirmed' }] });
        return new Response('', { status: 400 });
      });

      assert.equal((await inbound(env, user.id, 'envio-rejeitado')).acked, true);
      assert.equal((await inbound(env, user.id, 'envio-rejeitado')).acked, true);
      assert.deepEqual(attempts, expectedAttempts);
      assert.deepEqual(
        db.sqlite
          .prepare("SELECT body FROM messages WHERE direction='out'")
          .all()
          .map((row) => row.body),
        persisted,
      );
      const conversation = db.sqlite
        .prepare('SELECT ai_paused,handoff_reason FROM conversations')
        .get();
      assert.equal(conversation?.ai_paused, 1);
      assert.equal(conversation?.handoff_reason, 'Falha técnica no atendimento automático');
    });
  }
});

test('sub-cota da IA encerra a resposta automática e mantém o inbound disponível', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  await env.DB.prepare('UPDATE tenants SET monthly_responses_limit=0 WHERE id=?1')
    .bind(user.id)
    .run();
  const network = mockNetwork();
  try {
    const received = await inbound(env, user.id, 'workspace-limit', 'Preciso de atendimento');
    assert.deepEqual(received, { acked: true, retried: false });
    assert.equal(network.calls.length, 0);
    assert.equal(
      db.sqlite.prepare("SELECT body FROM messages WHERE direction='in'").get()?.body,
      'Preciso de atendimento',
    );
    assert.equal(db.sqlite.prepare('SELECT terminal FROM channel_reply_runs').get()?.terminal, 1);
    assert.equal(
      db.sqlite.prepare("SELECT count(*) AS total FROM plan_usage WHERE metric='responses'").get()
        ?.total,
      0,
    );
  } finally {
    network.restore();
  }
});
