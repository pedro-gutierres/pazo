import assert from 'node:assert/strict';
import test from 'node:test';
import {
  conversationLastInboundMs,
  listConnectionSummaries,
  sendBusinessNotice,
} from '../../src/channels';
import worker from '../../src/index';
import {
  CHANNELS,
  type ChannelHarness,
  channelHarness,
  CONTACT,
  IG_ACCOUNT,
  TENANT,
  type TestChannel,
  WA_PHONE,
} from '../helpers/channel-fixtures';

// Saídas fora do motor de resposta: o aviso do negócio e o que a equipe manda pelo painel.
const ACCOUNT = { whatsapp: WA_PHONE, instagram: IG_ACCOUNT } as const;
const TOKEN = { whatsapp: 'tok-wa', instagram: 'tok-ig' } as const;
const rejected = (code: number) => () => Response.json({ error: { code } }, { status: 400 });
const unconfirmed = () => {
  throw new DOMException('timeout', 'TimeoutError');
};

const panel = async (h: ChannelHarness, channel: TestChannel, path: string, init?: RequestInit) => {
  const response = await worker.fetch(
    new Request(`https://pazo.test/api/channels/${channel}/conversations${path}`, {
      ...init,
      headers: {
        cookie: h.cookie,
        'sec-fetch-site': 'same-origin',
        'x-requested-with': 'XMLHttpRequest',
        origin: 'https://pazo.test',
        ...(init?.headers ?? {}),
      },
    }),
    h.env,
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
};
const send = (h: ChannelHarness, channel: TestChannel, text: string) =>
  panel(h, channel, `/conv-${channel}/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
  });

for (const channel of CHANNELS) {
  const target = { account: ACCOUNT[channel], token: TOKEN[channel], to: CONTACT[channel] };

  test(`${channel}: aviso do negócio sai pela conta da conversa e não pausa a IA`, async (t) => {
    const h = await channelHarness(t);
    const id = h.openConversation(channel, undefined, 60_000);
    assert.equal(await conversationLastInboundMs(h.env.DB, TENANT, id), h.clock.now - 60_000);
    assert.deepEqual(await sendBusinessNotice(h.env, TENANT, id, 'Seu orçamento: R$ 80'), {
      sent: true,
    });
    assert.deepEqual(h.state.sent, [{ ...target, text: 'Seu orçamento: R$ 80' }]);
    assert.deepEqual(h.messages(channel).at(-1), {
      direction: 'out',
      body: 'Seu orçamento: R$ 80',
      status: 'sent',
    });
    assert.equal(h.conversation(channel).ai_paused, 0);
  });

  test(`${channel}: aviso fora da janela, sem conexão ou recusado não entra no histórico`, async (t) => {
    const h = await channelHarness(t);
    const id = h.openConversation(channel, undefined, 60_000);
    const notice = (now?: number) => sendBusinessNotice(h.env, TENANT, id, 'Aviso', now);
    assert.deepEqual(await notice(h.clock.now + 24 * 3_600_000), {
      sent: false,
      reason: 'window_closed',
    });
    h.state.onSend = unconfirmed;
    assert.deepEqual(await notice(), { sent: false, reason: 'failed' });
    h.state.onSend = rejected(190);
    assert.deepEqual(await notice(), { sent: false, reason: 'failed' });
    assert.equal(h.state.sent.length, 2);
    // A Meta recusou a conta: os dois canais passam a pedir para reconectar.
    assert.equal(h.account(channel)!.health_status, 'disconnected');
    assert.equal(h.account(channel)!.status, channel === 'whatsapp' ? 'connected' : 'error');
    h.db.sqlite
      .prepare("UPDATE channel_accounts SET status='disconnected' WHERE id=?")
      .run(h.accountId[channel]);
    assert.deepEqual(await notice(), { sent: false, reason: 'not_connected' });
    assert.equal(h.messages(channel).length, 1);
  });

  test(`${channel}: equipe envia pelo painel, pausa a IA e a mensagem fica na conversa`, async (t) => {
    const h = await channelHarness(t);
    h.openConversation(channel, undefined, 60_000);
    const result = await send(h, channel, '  Oi, sou a Bia  ');
    assert.deepEqual(result, {
      status: 200,
      body: {
        success: true,
        ai_paused: true,
        channel_sent: true,
        ...(channel === 'instagram' ? { sent_parts: 1 } : {}),
      },
    });
    assert.deepEqual(h.state.sent, [{ ...target, text: 'Oi, sou a Bia' }]);
    assert.deepEqual(h.messages(channel).at(-1), {
      direction: 'out',
      body: 'Oi, sou a Bia',
      status: 'human',
    });
    assert.equal(h.conversation(channel).ai_paused, 1);
  });

  test(`${channel}: painel sabe se dá para enviar e mostra o nome da conta`, async (t) => {
    const h = await channelHarness(t);
    const id = h.openConversation(channel);
    const sync = await panel(h, channel, `/sync?active_conversation_id=${id}&last_id=0`);
    assert.equal(sync.status, 200);
    assert.equal(sync.body.active_can_send, channel === 'instagram' ? true : undefined);
    assert.equal('active_can_send' in sync.body, channel === 'instagram');
    h.db.sqlite
      .prepare('UPDATE channel_accounts SET access_token_enc=NULL WHERE id=?')
      .run(h.accountId[channel]);
    const without = await panel(h, channel, `/sync?active_conversation_id=${id}&last_id=0`);
    assert.equal(without.body.active_can_send, channel === 'instagram' ? false : undefined);

    const [summary] = await listConnectionSummaries(h.env.DB, TENANT, { channel });
    assert.partialDeepStrictEqual(
      summary,
      channel === 'instagram'
        ? { label: '@bela', displayPhone: null, username: 'bela' }
        : { label: '+55 11 1101', displayPhone: '+55 11 1101', verifiedName: 'WA 1101' },
    );
  });
}

test('whatsapp: envio do painel que falha fica salvo com o aviso certo', async (t) => {
  const h = await channelHarness(t);
  h.openConversation('whatsapp');
  h.state.onSend = unconfirmed;
  const failed = {
    status: 200,
    body: {
      success: true,
      ai_paused: true,
      channel_sent: false,
      warning: 'Mensagem salva no painel, mas o envio pelo WhatsApp falhou.',
    },
  };
  assert.deepEqual(await send(h, 'whatsapp', 'Um'), failed);
  h.state.onSend = () => Response.json({});
  failed.body.warning = 'Mensagem salva no painel, mas o WhatsApp não confirmou o envio.';
  assert.deepEqual(await send(h, 'whatsapp', 'Dois'), failed);
  h.state.onSend = rejected(190);
  failed.body.warning = 'Mensagem salva no painel, mas o envio pelo WhatsApp falhou.';
  assert.deepEqual(await send(h, 'whatsapp', 'Três'), failed);
  assert.equal(h.account('whatsapp')!.health_status, 'disconnected');
  failed.body.warning = 'Mensagem salva no painel; esta conta do WhatsApp não está conectada.';
  assert.deepEqual(await send(h, 'whatsapp', 'Quatro'), failed);
  assert.equal(h.state.sent.length, 3);
  assert.equal(h.messages('whatsapp').length, 5);
  assert.deepEqual(await send(h, 'whatsapp', '  '), {
    status: 400,
    body: { error: 'Texto obrigatório.' },
  });
});

test('whatsapp: contato sem telefone recebe pelo identificador da Meta', async (t) => {
  const h = await channelHarness(t);
  const bsuid = 'BR.ENT.abc123';
  const id = h.openConversation('whatsapp', bsuid, 60_000);
  h.db.sqlite
    .prepare("UPDATE channel_accounts SET connection_mode='cloud' WHERE id=?")
    .run(h.accountId.whatsapp);
  assert.deepEqual(await sendBusinessNotice(h.env, TENANT, id, 'Aviso'), { sent: true });
  assert.equal((await send(h, 'whatsapp', 'Oi')).body.channel_sent, true);
  assert.deepEqual(
    h.state.sent.map(({ to }) => to),
    [bsuid, bsuid],
  );
  h.db.sqlite.prepare("UPDATE conversations SET external_contact_id='nome solto'").run();
  assert.deepEqual(await sendBusinessNotice(h.env, TENANT, id, 'Aviso'), {
    sent: false,
    reason: 'not_connected',
  });
});

test('instagram: aviso sem chave pede para reconectar; falha passageira não', async (t) => {
  const h = await channelHarness(t);
  const id = h.openConversation('instagram', undefined, 60_000);
  for (const onSend of [unconfirmed, rejected(100)]) {
    h.state.onSend = onSend;
    assert.deepEqual(await sendBusinessNotice(h.env, TENANT, id, 'Aviso'), {
      sent: false,
      reason: 'failed',
    });
    assert.equal(h.account('instagram')!.status, 'connected');
  }
  h.db.sqlite
    .prepare("UPDATE channel_accounts SET access_token_enc='ilegível' WHERE id=?")
    .run(h.accountId.instagram);
  assert.deepEqual(await sendBusinessNotice(h.env, TENANT, id, 'Aviso'), {
    sent: false,
    reason: 'not_connected',
  });
  assert.equal(h.account('instagram')!.status, 'error');
  assert.equal(h.account('instagram')!.health_status, 'disconnected');
});

test('instagram: texto longo sai em partes; a recusa no meio conta o que já foi', async (t) => {
  const h = await channelHarness(t);
  const id = h.openConversation('instagram', undefined, 60_000);
  const long = 'a'.repeat(1500);
  assert.deepEqual(await sendBusinessNotice(h.env, TENANT, id, long), { sent: true });
  assert.deepEqual(
    h.state.sent.map(({ text }) => text.length),
    [1000, 500],
  );
  h.state.onSend = (index) => (index === 4 ? rejected(100)() : undefined);
  assert.deepEqual(await send(h, 'instagram', long), {
    status: 200,
    body: {
      success: false,
      ai_paused: true,
      sent_parts: 1,
      uncertain: false,
      warning: '1 de 2 partes enviadas. A Meta rejeitou o envio pelo Instagram.',
      channel_sent: false,
    },
  });
  assert.equal(h.messages('instagram').length, 4);
});

test('instagram: erros do envio pelo painel dizem o que fazer', async (t) => {
  const h = await channelHarness(t);
  h.openConversation('instagram', undefined, 60_000);
  const failure = (warning: string, uncertain: boolean, status: number) => ({
    status,
    body: {
      success: false,
      ai_paused: true,
      sent_parts: 0,
      uncertain,
      warning,
      channel_sent: false,
    },
  });
  assert.deepEqual(await send(h, 'instagram', ' '), {
    status: 400,
    body: { error: 'Informe um texto de até 10.000 caracteres.' },
  });
  h.state.onSend = unconfirmed;
  assert.deepEqual(
    await send(h, 'instagram', 'Um'),
    failure(
      'A Meta não confirmou a entrega. Verifique a conversa no Instagram antes de reenviar.',
      true,
      200,
    ),
  );
  h.state.onSend = rejected(190);
  assert.deepEqual(
    await send(h, 'instagram', 'Dois'),
    failure('Reconecte a conta do Instagram para enviar mensagens.', false, 409),
  );
  assert.equal(h.account('instagram')!.status, 'error');
  assert.equal(h.messages('instagram').length, 1);
});

test('instagram: foto e arquivo errado pelo painel', async (t) => {
  const h = await channelHarness(t);
  h.openConversation('instagram', undefined, 60_000);
  const upload = (files: File[]) => {
    const form = new FormData();
    for (const file of files) form.append('file', file);
    return panel(h, 'instagram', '/conv-instagram/send', { method: 'POST', body: form });
  };
  assert.deepEqual(await upload([]), {
    status: 400,
    body: { error: 'Selecione um arquivo por envio.' },
  });
  assert.deepEqual(await upload([new File(['x'], 'a.txt', { type: 'text/plain' })]), {
    status: 400,
    body: {
      error: 'Envie uma foto JPEG/PNG de até 5 MB ou um áudio AAC/M4A/WAV de até 10 MB.',
    },
  });
  assert.equal(h.state.sent.length, 0);
});
