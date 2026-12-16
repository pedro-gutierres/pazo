import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHANNELS,
  channelHarness,
  CONTACT,
  IG_ACCOUNT,
  TENANT,
  WA_PHONE,
} from '../helpers/channel-fixtures';

// O mesmo roteiro nos dois canais: mensagem repetida, falha no meio do caminho e nova tentativa
// nunca perdem a mensagem do cliente, nem respondem duas vezes, nem trocam de conta.
const ACCOUNT = { whatsapp: WA_PHONE, instagram: IG_ACCOUNT } as const;
const TOKEN = { whatsapp: 'tok-wa', instagram: 'tok-ig' } as const;
const REPLY = 'O curso custa R$ 197.';

for (const channel of CHANNELS) {
  const reply = { account: ACCOUNT[channel], token: TOKEN[channel], to: CONTACT[channel] };

  test(`${channel}: mensagem repetida é gravada e respondida uma vez`, async (t) => {
    const h = await channelHarness(t);
    const job = h.inbound(channel, 'msg-1');
    for (const attempt of [1, 1, 2]) {
      assert.deepEqual(await h.deliver(job, attempt), { acked: ['job-1'], retried: [] });
    }
    assert.deepEqual(h.state.sent, [{ ...reply, text: REPLY }]);
    assert.equal(h.state.aiCalls, 1);
    assert.deepEqual(h.messages(channel), [
      { direction: 'in', body: 'Quanto custa o curso?', status: 'answered' },
      { direction: 'out', body: REPLY, status: 'sent' },
    ]);
    assert.deepEqual(
      h.one("SELECT COUNT(*) AS n FROM plan_usage WHERE metric='responses' AND status='completed'"),
      { n: 1 },
    );
  });

  test(`${channel}: a resposta entra na fila no formato de sempre e sai uma vez só`, async (t) => {
    const h = await channelHarness(t, 15);
    const job = h.inbound(channel, 'msg-1');
    await h.deliver(job);
    await h.deliver(job);
    const conversation = h.conversation(channel);
    const expected = {
      kind: 'reply',
      channel,
      tenantId: TENANT,
      conversationId: conversation.id,
      triggerMessageId: h.one('SELECT id FROM messages')!.id,
      traceId: 'trace-1',
      channelAccountId: h.accountId[channel],
      connectionVersion: 1,
      aiVersion: 1,
      ...(channel === 'instagram'
        ? { externalAccountId: IG_ACCOUNT, externalContactId: CONTACT.instagram }
        : { phoneNumberId: WA_PHONE, from: CONTACT.whatsapp, contactName: 'Ana' }),
    };
    const queued = JSON.parse(JSON.stringify(h.pending));
    assert.deepEqual(queued, [
      { body: expected, delaySeconds: 15 },
      { body: expected, delaySeconds: 15 },
    ]);
    // Antes da hora, a resposta espera o resto do prazo.
    h.clock.now += 5_000;
    assert.deepEqual(await h.deliver(queued[0].body), { acked: [], retried: [10] });
    h.clock.now += 10_000;
    assert.deepEqual(await h.deliver(queued[0].body, 2), { acked: ['job-1'], retried: [] });
    assert.deepEqual(await h.deliver(queued[1].body), { acked: ['job-1'], retried: [] });
    assert.deepEqual(h.state.sent, [{ ...reply, text: REPLY }]);
  });

  test(`${channel}: se a fila falha depois de gravar, a nova tentativa responde`, async (t) => {
    const h = await channelHarness(t, 15);
    const job = h.inbound(channel, 'msg-1');
    const send = t.mock.method(h.env.INBOX, 'send', async () => {
      throw new Error('queue down');
    });
    assert.deepEqual(await h.deliver(job), { acked: [], retried: [30] });
    assert.equal(h.messages(channel).length, 1);
    send.mock.restore();
    assert.deepEqual(await h.deliver(job, 2), { acked: ['job-1'], retried: [] });
    assert.equal(h.messages(channel).length, 1);
    assert.equal(h.pending.length, 1);
    h.clock.now += 15_000;
    await h.deliver(h.pending[0]!.body);
    assert.deepEqual(h.state.sent, [{ ...reply, text: REPLY }]);
  });

  test(`${channel}: foto que falha ao gravar é retomada; enquanto outra entrega a prepara, espera`, async (t) => {
    const h = await channelHarness(t);
    const job = h.inbound(channel, 'msg-foto', { photo: true });
    const batch = h.env.DB.batch.bind(h.env.DB);
    let broken = true;
    t.mock.method(h.env.DB, 'batch', async (statements: D1PreparedStatement[]) => {
      const { sql } = statements.at(-1) as unknown as { sql: string };
      if (broken && sql.includes('media_prepared=1')) throw new Error('d1 down');
      return batch(statements);
    });
    const media = () => h.one('SELECT media_prepared,media_type,media_lease_token FROM messages');
    assert.deepEqual(await h.deliver(job), { acked: [], retried: [30] });
    assert.deepEqual(media(), { media_prepared: 0, media_type: null, media_lease_token: null });
    assert.equal(h.state.sent.length, 0);

    h.db.sqlite
      .prepare("UPDATE messages SET media_lease_token='outra',media_lease_until=?")
      .run(h.clock.now + 60_000);
    assert.deepEqual(await h.deliver(job, 2), { acked: [], retried: [15] });
    h.db.sqlite.exec('UPDATE messages SET media_lease_token=NULL,media_lease_until=NULL');

    broken = false;
    assert.deepEqual(await h.deliver(job, 3), { acked: ['job-1'], retried: [] });
    assert.deepEqual(media(), { media_prepared: 1, media_type: 'image', media_lease_token: null });
    const key = h.one('SELECT media_key FROM messages')!.media_key as string;
    const id = h.one('SELECT id FROM messages')!.id;
    const month = channel === 'instagram' ? '2026-07' : new Date().toISOString().slice(0, 7);
    assert.equal(
      key,
      `tenants/${TENANT}/${month}/${channel === 'instagram' ? `ig-in-${id}-0` : `in-${id}`}.jpg`,
    );
    assert.ok(await h.env.MEDIA_BUCKET!.get(key));
    assert.equal(h.state.sent.length, 1);
    assert.equal(h.messages(channel)[0]!.body, '[Imagem recebida]');
  });

  test(`${channel}: limite da Meta tenta de novo sem gerar outra resposta`, async (t) => {
    const h = await channelHarness(t);
    const job = h.inbound(channel, 'msg-1');
    h.state.onSend = (index) => (index === 1 ? new Response('{}', { status: 429 }) : undefined);
    assert.deepEqual(await h.deliver(job), { acked: [], retried: [30] });
    assert.deepEqual(await h.deliver(job, 2), { acked: ['job-1'], retried: [] });
    assert.deepEqual(h.state.sent, [
      { ...reply, text: REPLY },
      { ...reply, text: REPLY },
    ]);
    assert.equal(h.state.aiCalls, 1);
    assert.equal(h.messages(channel).filter((row) => row.direction === 'out').length, 1);
    assert.equal(h.conversation(channel).ai_paused, 0);
  });

  test(`${channel}: envio sem confirmação pausa e nunca repete`, async (t) => {
    const h = await channelHarness(t);
    const job = h.inbound(channel, 'msg-1');
    h.state.onSend = () => {
      throw new DOMException('timeout', 'TimeoutError');
    };
    assert.deepEqual(await h.deliver(job), { acked: ['job-1'], retried: [] });
    assert.deepEqual(await h.deliver(job, 2), { acked: ['job-1'], retried: [] });
    assert.equal(h.state.sent.length, 1);
    assert.equal(
      h.conversation(channel).handoff_reason,
      'Envio sem confirmação. Revise a conversa antes de retomar a IA.',
    );
    assert.equal(h.account(channel)!.status, 'connected');
  });

  test(`${channel}: chave recusada pela Meta derruba a conexão e desliga a IA dela, sem mandar aviso`, async (t) => {
    const h = await channelHarness(t);
    h.state.onSend = () => Response.json({ error: { code: 190 } }, { status: 400 });
    assert.deepEqual(await h.deliver(h.inbound(channel, 'msg-1')), {
      acked: ['job-1'],
      retried: [],
    });
    assert.equal(h.state.sent.length, 1);
    assert.equal(h.conversation(channel).reply_scheduled_for, null);
    assert.equal(h.account(channel)!.ai_enabled, 0);
    assert.partialDeepStrictEqual(
      h.account(channel),
      channel === 'instagram'
        ? { status: 'error', health_status: 'disconnected', has_token: 0, connection_version: 2 }
        : {
            status: 'connected',
            health_status: 'disconnected',
            has_token: 1,
            connection_version: 1,
          },
    );
  });

  test(`${channel}: recusa comum manda o aviso uma vez e a conexão continua`, async (t) => {
    const h = await channelHarness(t);
    h.state.onSend = (index) =>
      index === 1 ? Response.json({ error: { code: 100 } }, { status: 400 }) : undefined;
    const job = h.inbound(channel, 'msg-1');
    await h.deliver(job);
    await h.deliver(job, 2);
    assert.deepEqual(
      h.state.sent.map(({ text }) => text),
      [REPLY, 'Desculpe, ocorreu um problema e não consegui concluir este atendimento.'],
    );
    assert.equal(h.conversation(channel).ai_paused, 1);
    assert.equal(
      h.account(channel)!.health_status,
      channel === 'whatsapp' ? 'connected' : 'unknown',
    );
  });

  test(`${channel}: job de outra conta, versão ou negócio não grava nem responde`, async (t) => {
    const h = await channelHarness(t);
    const job = h.inbound(channel, 'msg-1');
    const other =
      channel === 'instagram' ? { externalAccountId: '2102' } : { phoneNumberId: '1102' };
    for (const change of [other, { connectionVersion: 9 }, { tenantId: 'outro' }]) {
      assert.deepEqual(await h.deliver({ ...job, ...change } as typeof job), {
        acked: ['job-1'],
        retried: [],
      });
    }
    h.db.sqlite.prepare('UPDATE tenants SET active=0 WHERE id=?').run(TENANT);
    await h.deliver(job);
    assert.deepEqual(h.messages(channel), []);
    assert.equal(h.conversation(channel), undefined);
    assert.equal(h.state.sent.length, 0);
  });

  test(`${channel}: resposta na fila para outra conta ou contato não sai`, async (t) => {
    const h = await channelHarness(t, 15);
    await h.deliver(h.inbound(channel, 'msg-1'));
    const { body } = h.pending[0]!;
    h.clock.now += 15_000;
    const changes =
      channel === 'instagram'
        ? [{ externalAccountId: '2102' }, { externalContactId: '9' }]
        : [{ phoneNumberId: '1102' }, { from: '5511000000000' }];
    for (const change of [...changes, { connectionVersion: 9 }, { aiVersion: 9 }]) {
      const result = await h.deliver({ ...body, ...change } as typeof body);
      assert.deepEqual(result, { acked: ['job-1'], retried: [] });
    }
    assert.equal(h.state.sent.length, 0);
    assert.equal(h.messages(channel).length, 1);
  });
}

test('whatsapp: mensagem antiga, de antes da conexão, e número com saúde caída ficam de fora', async (t) => {
  const h = await channelHarness(t);
  const coexistence = "UPDATE channel_accounts SET connection_mode='coexistence' WHERE id=?";
  h.db.sqlite.prepare(coexistence).run(h.accountId.whatsapp);
  await h.deliver(h.inbound('whatsapp', 'velha', { timestampMs: h.clock.now - 120_000 }));
  await h.deliver({ ...h.inbound('whatsapp', 'outra-waba'), wabaId: '1' } as never);
  h.db.sqlite
    .prepare("UPDATE channel_accounts SET health_status='disconnected' WHERE id=?")
    .run(h.accountId.whatsapp);
  await h.deliver(h.inbound('whatsapp', 'sem-saude'));
  assert.deepEqual(h.messages('whatsapp'), []);
});

test('whatsapp: job da fila antiga, sem a conexão, ainda acha o número certo', async (t) => {
  const h = await channelHarness(t);
  const { tenantId, channelAccountId, connectionVersion, ...job } = h.inbound('whatsapp', 'msg-1');
  await h.deliver(job as never);
  assert.equal(h.state.sent[0]?.account, WA_PHONE);
});

test('instagram: depois de 24 h a mensagem entra na conversa e a IA não responde', async (t) => {
  const h = await channelHarness(t, 15);
  await h.deliver(h.inbound('instagram', 'velha', { timestampMs: h.clock.now - 25 * 3_600_000 }));
  assert.equal(h.messages('instagram')[0]!.status, 'answered');
  assert.equal(h.pending.length, 0);

  await h.deliver(
    h.inbound('instagram', 'quase', { timestampMs: h.clock.now - 24 * 3_600_000 + 10_000 }),
  );
  h.clock.now += 15_000;
  await h.deliver(h.pending[0]!.body);
  assert.equal(h.state.sent.length, 0);
});

test('instagram: mensagem apagada some, e a entrega repetida não a traz de volta', async (t) => {
  const h = await channelHarness(t, 15);
  const original = h.inbound('instagram', 'msg-foto', { photo: true });
  await h.deliver(original);
  const key = h.one('SELECT media_key FROM messages')!.media_key as string;
  assert.ok(await h.env.MEDIA_BUCKET!.get(key));
  const unsent = { ...original, text: null, attachments: [], unsent: true } as typeof original;
  for (const job of [unsent, unsent, original]) {
    assert.deepEqual(await h.deliver(job), { acked: ['job-1'], retried: [] });
  }
  assert.equal(h.messages('instagram').length, 1);
  assert.equal(h.messages('instagram')[0]!.body, '[Mensagem apagada pelo cliente]');
  assert.equal(h.one('SELECT media_key FROM messages')!.media_key, null);
  assert.equal(await h.env.MEDIA_BUCKET!.get(key), null);
});

test('instagram: resposta pelo celular entra uma vez e cancela a da IA', async (t) => {
  const h = await channelHarness(t, 15);
  await h.deliver(h.inbound('instagram', 'msg-1'));
  h.clock.now += 5_000;
  const echo = {
    ...h.inbound('instagram', 'app-1', { text: 'Oi, aqui é a Bia' }),
    echo: true,
  } as never;
  await h.deliver(echo);
  await h.deliver(echo);
  h.clock.now += 15_000;
  await h.deliver(h.pending[0]!.body);
  assert.equal(h.state.sent.length, 0);
  assert.equal(h.state.aiCalls, 0);
  assert.deepEqual(
    h.messages('instagram').map(({ direction, body }) => [direction, body]),
    [
      ['in', 'Quanto custa o curso?'],
      ['out', 'Oi, aqui é a Bia'],
    ],
  );
});
