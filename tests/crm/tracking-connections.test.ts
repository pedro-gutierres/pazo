import assert from 'node:assert/strict';
import test from 'node:test';
import { encryptTenantTokenForEnv } from '../../src/account/auth';
import { claimChannelInbound } from '../../src/channels';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { signedInStore } from '../helpers/session-fixtures';
import { ensureConversation } from '../helpers/conversation-fixtures';

test('Tráfego por conexão deduplica WABA e Conversas filtra por channelAccountId com account_label', async (t) => {
  const { db, env, call } = await signedInStore(t, { addons: ['tracking'] });

  const tok = await encryptTenantTokenForEnv('wa_token_shared', env);
  const acc1 = connectWhatsAppFixture(db.sqlite, 'bela', {
    phone: '1101',
    waba: 'waba_shared',
    displayPhone: '+55 11 91101-1101',
    token: tok,
  });
  const acc2 = connectWhatsAppFixture(db.sqlite, 'bela', {
    phone: '1102',
    waba: 'waba_shared',
    displayPhone: '+55 11 91102-1102',
    token: tok,
  });

  let datasetRequests = 0;
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/debug_token')) {
      return Response.json({
        data: {
          is_valid: true,
          app_id: '123456789012345',
          scopes: ['whatsapp_business_manage_events'],
        },
      });
    }
    if (url.includes('/dataset')) {
      datasetRequests++;
      return Response.json({ id: '987654321' });
    }
    return Response.json({ events_received: 1 });
  });

  // GET /api/workspace/tracking consulta dataset uma vez para a WABA compartilhada e devolve as 2 conexões.
  const trGet = await call('GET', '/api/workspace/tracking');
  assert.equal(trGet.status, 200);
  const trData = (await trGet.json()) as {
    connections: Array<{
      channel_account_id: number;
      label: string;
      enabled: boolean;
      status: string;
    }>;
  };
  assert.equal(datasetRequests, 1);
  assert.equal(trData.connections.length, 2);
  assert.deepEqual(
    trData.connections.map((c) => [c.channel_account_id, c.label, c.enabled, c.status]),
    [
      [acc1, '+55 11 91101-1101', true, 'ready'],
      [acc2, '+55 11 91102-1102', true, 'ready'],
    ],
  );

  // PATCH /api/workspace/tracking desliga só acc2 sem tocar em acc1.
  const trPatch = await call('PATCH', '/api/workspace/tracking', {
    connections: [{ channel_account_id: acc2, enabled: false }],
  });
  assert.equal(trPatch.status, 200);
  const trAfter = (await trPatch.json()) as typeof trData;
  assert.deepEqual(
    trAfter.connections.map((c) => [c.channel_account_id, c.enabled, c.status]),
    [
      [acc1, true, 'ready'],
      [acc2, false, 'off'],
    ],
  );

  // Conversas com filtro ?channelAccountId= e account_label visível.
  const conv1 = await ensureConversation(
    env.DB,
    'bela',
    'whatsapp',
    '1101',
    '5511988881111',
    'Ana',
  );
  const conv2 = await ensureConversation(
    env.DB,
    'bela',
    'whatsapp',
    '1102',
    '5511988881111',
    'Ana',
  );
  await claimChannelInbound(env.DB, conv1, 'wamid.1101', 'Oi na 1101', 'Ana');
  await claimChannelInbound(env.DB, conv2, 'wamid.1102', 'Oi na 1102', 'Ana');

  const filtered = await call(
    'GET',
    `/api/channels/whatsapp/conversations?channelAccountId=${acc2}`,
  );
  assert.equal(filtered.status, 200);
  const filteredJson = (await filtered.json()) as {
    conversations: Array<{ id: string; channel_account_id: number; account_label: string }>;
  };
  assert.equal(filteredJson.conversations.length, 1);
  assert.equal(filteredJson.conversations[0]!.id, conv2.id);
  assert.equal(filteredJson.conversations[0]!.channel_account_id, acc2);
  assert.equal(filteredJson.conversations[0]!.account_label, '+55 11 91102-1102');

  // CAPI test rejeita conversa que não pertence ao channel_account_id informado.
  const wrongAccountTest = await call('POST', '/api/workspace/tracking/capi-test', {
    channel: 'whatsapp',
    channel_account_id: acc1,
    conversation_id: conv2.id,
    test_code: 'TEST1234',
  });
  assert.equal(wrongAccountTest.status, 404);
});
