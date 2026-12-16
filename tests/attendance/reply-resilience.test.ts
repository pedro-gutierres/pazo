import assert from 'node:assert/strict';
import test from 'node:test';
import {
  finishClaudeExecution,
  reserveClaudeExecution,
} from '../../src/attendance/engine/circuit-repo';
import { containsPrice } from '../../src/attendance/reply/reply-guards';
import { returningCustomerProfile } from '../../src/attendance/engine/conversation-context-repo';
import { adaptiveReplyDelay } from '../../src/channels/core/debounce';
import { replyHistory } from '../../src/channels/core/reply-context';
import { flushOperationalAlerts } from '../../src/channels';
import worker from '../../src/index';
import type { QueueJob } from '../../src/shared/types';
import { wavFixture } from '../helpers/audio-fixtures';
import { claudeText } from '../helpers/rule-fixtures';
import { api, immediate, setup } from '../helpers/account-fixtures';
import {
  baseCatalog,
  createRule,
  createWorkspace,
  runInbound,
  setChannelFunnel,
} from '../helpers/attendance-fixtures';

test('Circuito isola tenants, reserva uma sonda e notifica uma vez por incidente', async (t) => {
  const { db, env } = setup();
  const one = await createWorkspace(env, db, { botConfig: { business_name: 'Um' } });
  const two = await createWorkspace(env, db, { botConfig: { business_name: 'Dois' } });
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  for (let index = 0; index < 2; index++) {
    assert.deepEqual(await reserveClaudeExecution(env.DB, one.id), { probe: null });
    await finishClaudeExecution(env.DB, one.id, null, 'failure');
  }
  await finishClaudeExecution(env.DB, one.id, null, 'success');
  for (let index = 0; index < 3; index++)
    await finishClaudeExecution(env.DB, one.id, null, 'failure');
  assert.equal(await reserveClaudeExecution(env.DB, one.id), null);
  assert.deepEqual(await reserveClaudeExecution(env.DB, two.id), { probe: null });
  env.RESEND_API_KEY = 'test-mail';
  const incident = db.sqlite
    .prepare(
      "SELECT id,recipient FROM operational_alerts WHERE tenant_id=? AND kind='attendance_claude'",
    )
    .get(one.id)!;
  const mail = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(
      new Headers(init.headers).get('idempotency-key'),
      'attendance-claude/' + incident.id,
    );
    const body = JSON.parse(String(init.body));
    assert.deepEqual(body.to, [incident.recipient]);
    assert.match(body.subject, /Atendimento automático pausado/);
    return Response.json({ id: 'alert-sent' });
  });
  await Promise.all([flushOperationalAlerts(env), flushOperationalAlerts(env)]);
  assert.equal(mail.mock.callCount(), 1);
  now += 15 * 60_000;
  const claims = await Promise.all(
    Array.from({ length: 8 }, () => reserveClaudeExecution(env.DB, one.id)),
  );
  const probes = claims.flatMap((claim) => (claim?.probe ? [claim.probe] : []));
  assert.equal(probes.length, 1);
  await finishClaudeExecution(env.DB, one.id, probes[0], 'failure');
  assert.equal(await reserveClaudeExecution(env.DB, one.id), null);
  await flushOperationalAlerts(env);
  assert.equal(mail.mock.callCount(), 1);
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT count(*) AS n FROM operational_alerts WHERE kind='attendance_claude' AND tenant_id=?",
      )
      .get(one.id)?.n,
    1,
  );
  now += 15 * 60_000;
  const expired = (await reserveClaudeExecution(env.DB, one.id))?.probe;
  assert.ok(expired);
  now += 3 * 60_000;
  const recovered = (await reserveClaudeExecution(env.DB, one.id))?.probe;
  assert.ok(recovered && recovered !== expired);
  await finishClaudeExecution(env.DB, one.id, recovered, 'success');
  assert.deepEqual(await reserveClaudeExecution(env.DB, one.id), { probe: null });
});

test('Debounce limita rajadas e o histórico preserva falantes, orçamento e mensagem corrente', async () => {
  assert.equal(adaptiveReplyDelay('Olá!', 1, 10), 0);
  assert.equal(adaptiveReplyDelay('Olá!', 2, 10), 25);
  assert.equal(adaptiveReplyDelay('', 2, 0), 30);
  assert.equal(adaptiveReplyDelay('a'.repeat(80) + '? ? ?', 2, 7), 50);
  assert.equal(adaptiveReplyDelay('a'.repeat(1000), 4, 10), 90);
  const { db, env } = setup();
  const one = await createWorkspace(env, db, { botConfig: { business_name: 'Histórico teste' } });
  const two = await createWorkspace(env, db, { botConfig: { business_name: 'Outro negócio' } });
  await runInbound(env, one.id, 'oi');
  const contact = db.sqlite.prepare('SELECT * FROM conversations WHERE tenant_id=?').get(one.id)!;
  db.sqlite.prepare('UPDATE conversations SET returning_customer=1 WHERE id=?').run(contact.id);
  db.sqlite.prepare("UPDATE contacts SET name='Marina' WHERE id=?").run(contact.contact_id);
  const statement = db.sqlite.prepare(
    "INSERT INTO messages(tenant_id,channel,conversation_id,direction,body) VALUES(?,'whatsapp',?,?,?)",
  );
  for (let index = 0; index < 20; index++)
    statement.run(
      one.id,
      contact.id,
      index % 2 ? 'out' : 'in',
      `Turno ${index} ` + 'letra '.repeat(400),
    );
  const current = 'Mensagem corrente sem cortes: ' + 'atual '.repeat(400);
  const job = {
    channel: 'whatsapp' as const,
    kind: 'reply' as const,
    tenantId: one.id,
    conversationId: String(contact.id),
    phoneNumberId: 'phone-' + one.id,
    from: String(contact.external_contact_id),
    triggerMessageId: 1000,
  };
  const history = await replyHistory(env, job, 1000, current);
  assert.equal(history.length, 12);
  assert.match(history[0].content, /Cliente: Turno 0/);
  assert.match(history[0].content, /Atendimento: Turno 9/);
  assert.ok(history.slice(0, -1).every(({ content }) => content.length <= 1500));
  assert.equal(history.at(-1)?.content, current);
  assert.equal(
    (await returningCustomerProfile(env.DB, one.id, job.conversationId))?.name,
    'Marina',
  );
  assert.equal(await returningCustomerProfile(env.DB, two.id, job.conversationId), undefined);
  assert.deepEqual(await replyHistory(env, { ...job, tenantId: two.id }, 1000, current), [
    { role: 'user', content: current },
  ]);
});

test('Preço é filtrado antes da síntese e a conversa mantém a voz após falha', async (t) => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Atelier Aurora',
      hours: 'Segunda a sexta, 09h às 18h',
      catalog_items: baseCatalog(),
    },
  });
  db.sqlite
    .prepare(
      "UPDATE users SET plan_tier='pro',commercial_status='active',subscription_ends_at=? WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?)",
    )
    .run(new Date(Date.now() + 86_400_000).toISOString(), ws.id);
  env.ELEVENLABS_API_KEY = 'test-key';
  env.ELEVENLABS_VOICE_ID = 'initial-voice';
  env.MEDIA_BUCKET = { put: async () => {} } as unknown as R2Bucket;
  env.AI = { run: async () => ({ text: 'Qual é o preço?' }) } as unknown as Ai;
  const rule = await createRule(env, ws.cookie, 'Voz sem preço', {
    steps: { service_ids: ['avaliacao'] },
    behavior: {
      ...immediate,
      voice_replies: true,
      price_strategy: 'nunca',
      unfilled_fallback: 'aguardar_especialista',
    },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id });
  const tts: { url: string; text: string }[] = [];
  const sent: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('anthropic')) return Response.json(claudeText('O valor é R$ 99,90.'));
    if (url.includes('elevenlabs')) {
      tts.push({ url, text: JSON.parse(String(init?.body)).text });
      return new Response('', { status: 503 });
    }
    if (url.endsWith('/incoming-audio')) {
      return Response.json({ url: 'https://lookaside.fbsbx.com/test.wav', mime_type: 'audio/wav' });
    }
    if (url.endsWith('/test.wav'))
      return new Response(wavFixture(), { headers: { 'content-type': 'audio/wav' } });
    if (url.endsWith('/messages')) {
      sent.push(JSON.parse(String(init?.body)).text.body);
      return Response.json({ messages: [{ id: crypto.randomUUID() }] });
    }
    throw new Error('Unexpected fetch: ' + url);
  });
  const from = '5511999990005';
  await worker.queue(
    {
      messages: [
        {
          body: {
            phoneNumberId: 'phone-' + ws.id,
            from,
            channel: 'whatsapp' as const,
            waMessageId: 'entrada-voz',
            type: 'audio',
            mediaId: 'incoming-audio',
          },
          attempts: 1,
          ack() {},
          retry() {
            throw new Error('unexpected retry');
          },
        },
      ],
    } as unknown as MessageBatch<QueueJob>,
    env,
  );
  env.ELEVENLABS_VOICE_ID = 'new-default-voice';
  // A dúvida de preço passou para a equipe; a equipe devolve a conversa à IA.
  db.sqlite.prepare('UPDATE conversations SET ai_paused=0 WHERE tenant_id=?').run(ws.id);
  await runInbound(env, ws.id, 'E como funciona?', from);
  await runInbound(env, ws.id, 'Primeiro pedido por texto.', '5511999990006');
  assert.equal(tts.length, 2);
  assert.equal(sent.length, 3);
  assert.ok(tts.every(({ url, text }) => url.includes('/initial-voice?') && !containsPrice(text)));
  assert.ok(sent.every((text) => !containsPrice(text)));
  assert.deepEqual(
    db.sqlite
      .prepare(
        'SELECT attendance_voice FROM conversations WHERE tenant_id=? ORDER BY external_contact_id',
      )
      .all(ws.id)
      .map((row) => row.attendance_voice),
    ['voice:initial-voice', 'text'],
  );
});

test('Falha no indicador de leitura não interfere no envio e não repete por lote', async (t) => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: { business_name: 'Atelier Aurora', hours: 'Segunda a sexta, 09h às 18h' },
  });
  const rule = await createRule(env, ws.cookie, 'Suporte', {
    steps: { faq_items: [{ question: 'Qual é o prazo?', answer: 'Dois dias.' }] },
    behavior: immediate,
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id });
  const accountId = (
    db.sqlite
      .prepare("SELECT id FROM channel_accounts WHERE tenant_id=? AND channel='whatsapp'")
      .get(ws.id) as { id: number }
  ).id;
  const enabled = await api(
    env,
    '/api/channels/whatsapp/config',
    ws.cookie,
    { channelAccountId: accountId, expectedRevision: null, typing_indicator: true },
    'PATCH',
  );
  assert.equal(enabled.status, 200);
  assert.equal(((await enabled.json()) as any).config.typing_indicator, true);
  const requests: Record<string, unknown>[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo, init?: RequestInit) => {
    if (String(input).includes('anthropic')) return Response.json(claudeText('Dois dias.'));
    const body = JSON.parse(String(init?.body));
    requests.push(body);
    return body.status === 'read'
      ? new Response('', { status: 400 })
      : Response.json({ messages: [{ id: crypto.randomUUID() }] });
  });
  await runInbound(env, ws.id, 'Qual é o prazo?', '5511999990007', 'wamid.typing');
  await runInbound(env, ws.id, 'Qual é o prazo?', '5511999990007', 'wamid.typing');
  assert.deepEqual(
    requests.filter(({ status }) => status === 'read'),
    [
      {
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: 'wamid.typing',
        typing_indicator: { type: 'text' },
      },
    ],
  );
  assert.equal(requests.filter(({ type }) => type === 'text').length, 1);
});
