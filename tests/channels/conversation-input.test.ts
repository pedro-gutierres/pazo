import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createSessionToken, encryptTenantTokenForEnv } from '../../src/account/auth';
import { claimChannelInbound } from '../../src/channels';
import worker from '../../src/index';
import { tenantAccessFixture } from '../helpers/tenant-access';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { ensureConversation } from '../helpers/conversation-fixtures';

const contactsRoute = '/api/channels/whatsapp/conversations/contacts';

async function conversationFixture(t: TestContext) {
  const { db, env, owner } = await tenantAccessFixture(t);
  env.TOKEN_ENCRYPTION_KEY = 'token-key-for-conversation-input-tests';
  env.GRAPH_VERSION = 'v27.0';
  env.META_IG_REDIRECT_URI = 'https://pazo.test/api/channels/instagram/callback';
  env.MEDIA_BUCKET = {
    put: async () => undefined,
    delete: async () => undefined,
  } as unknown as R2Bucket;

  connectWhatsAppFixture(db.sqlite, owner.id, { phone: '100200300' });

  const wa = await ensureConversation(env.DB, owner.id, 'whatsapp', '100200300', '5511999990000');
  const ig = await ensureConversation(env.DB, owner.id, 'instagram', 'ig-1001', 'ig-contact-1');
  const igToken = await encryptTenantTokenForEnv('ig-secret-token', env);
  db.sqlite
    .prepare(
      "UPDATE channel_accounts SET status='connected', access_token_enc=?, connected_at=?, connection_version=1 WHERE id=?",
    )
    .run(igToken, new Date().toISOString(), ig.channel_account_id);
  await claimChannelInbound(env.DB, ig, 'ig-in-1', 'Oi');
  db.sqlite
    .prepare('UPDATE messages SET provider_received_at=? WHERE conversation_id=?')
    .run(new Date().toISOString(), ig.id);

  const user = db.sqlite
    .prepare('SELECT id, email, name, role FROM users WHERE tenant_id=?')
    .get(owner.id) as { id: number; email: string; name: string; role: 'user' };
  const sessionToken = await createSessionToken(
    {
      userId: user.id,
      tenantId: owner.id,
      email: user.email,
      name: user.name,
      role: user.role,
    },
    env.AUTH_SECRET,
  );
  const rawCall = (method: string, route: string, body: BodyInit | null) =>
    worker.fetch(
      new Request('https://pazo.test' + route, {
        method,
        body,
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: 'auth_session=' + sessionToken,
          'X-Workspace-Id': owner.id,
          ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        },
      }),
      env,
    );

  return {
    db,
    env,
    owner,
    wa,
    ig,
    waBase: `/api/channels/whatsapp/conversations/${wa.id}`,
    igBase: `/api/channels/instagram/conversations/${ig.id}`,
    rawCall,
  };
}

test('Conversas indicam o campo com tipo inválido sem alterar o banco', async (t) => {
  const { db, owner, waBase, igBase } = await conversationFixture(t);
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  const before = changes.get()?.total;

  for (const [method, route, body, field] of [
    ['POST', contactsRoute, { phone: 11987654321 }, 'phone'],
    ['POST', contactsRoute, { contact_id: 123 }, 'contact_id'],
    ['PATCH', waBase + '/customer-status', { returning_customer: 'sim' }, 'returning_customer'],
    ['PATCH', igBase + '/customer-status', { returning_customer: 1 }, 'returning_customer'],
    ['POST', waBase + '/pause', { paused: 'true' }, 'paused'],
    ['POST', waBase + '/pause', {}, 'paused'],
    ['POST', igBase + '/pause', { paused: 0 }, 'paused'],
    ['POST', waBase + '/send', { text: 123 }, 'text'],
    ['POST', igBase + '/send', { text: ['oi'] }, 'text'],
  ] as const) {
    const response = await owner.call(method, route, body);
    assert.equal(response.status, 400, `${method} ${route} (${field})`);
    assert.deepEqual(await response.json(), {
      error: `Confira o campo “${field}”.`,
      code: 'INVALID_BODY',
    });
    assert.equal(changes.get()?.total, before, `${method} ${route}`);
  }
});

test('Conversas recusam JSON malformado e corpo nulo com 400 em vez de 500', async (t) => {
  const { db, waBase, igBase, rawCall } = await conversationFixture(t);
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  const before = changes.get()?.total;

  for (const [method, route] of [
    ['POST', contactsRoute],
    ['PATCH', waBase + '/customer-status'],
    ['POST', waBase + '/pause'],
    ['POST', igBase + '/pause'],
    ['POST', waBase + '/send'],
    ['POST', igBase + '/send'],
  ] as const) {
    const malformed = await rawCall(method, route, '{"incompleto":');
    assert.equal(malformed.status, 400, `${method} ${route} malformed`);
    assert.deepEqual(await malformed.json(), {
      error: 'Envie um corpo com JSON válido.',
      code: 'INVALID_JSON',
    });
    assert.equal(changes.get()?.total, before);

    const nullBody = await rawCall(method, route, 'null');
    assert.equal(nullBody.status, 400, `${method} ${route} null`);
    assert.deepEqual(await nullBody.json(), {
      error: 'O corpo da requisição tem formato inválido.',
      code: 'INVALID_BODY',
    });
    assert.equal(changes.get()?.total, before);
  }
});

test('Conversas limitam o tamanho do JSON em 32 KiB e o envio de texto em 64 KiB', async (t) => {
  const { db, owner, waBase, igBase } = await conversationFixture(t);
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  const before = changes.get()?.total;

  const over32KiB = { extra: 'é'.repeat(16_384) };
  for (const [method, route] of [
    ['POST', contactsRoute],
    ['PATCH', waBase + '/customer-status'],
    ['PATCH', igBase + '/customer-status'],
    ['POST', waBase + '/pause'],
    ['POST', igBase + '/pause'],
  ] as const) {
    const response = await owner.call(method, route, over32KiB);
    assert.equal(response.status, 413, `${method} ${route}`);
    assert.deepEqual(await response.json(), {
      error: 'Conteúdo maior que o limite permitido.',
      code: 'BODY_TOO_LARGE',
    });
    assert.equal(changes.get()?.total, before);
  }

  const over64KiB = { text: 'oi', extra: 'é'.repeat(32_768) };
  for (const route of [waBase + '/send', igBase + '/send']) {
    const response = await owner.call('POST', route, over64KiB);
    assert.equal(response.status, 413, `POST ${route}`);
    assert.deepEqual(await response.json(), {
      error: 'Conteúdo maior que o limite permitido.',
      code: 'BODY_TOO_LARGE',
    });
    assert.equal(changes.get()?.total, before);
  }
});

test('Conversas preservam abertura por telefone, status de cliente, pausa e envio com emojis e mídia', async (t) => {
  const { owner, waBase, igBase, rawCall } = await conversationFixture(t);
  const originalFetch = globalThis.fetch;
  let igSendCount = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, 'graph.facebook.com');
    igSendCount++;
    return Response.json({ message_id: `ig-out-${igSendCount}` });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const missingStatus = await owner.call('PATCH', waBase + '/customer-status', {});
  assert.equal(missingStatus.status, 400);
  assert.deepEqual(await missingStatus.json(), {
    error: 'Informe se o contato é um cliente antigo.',
  });

  const opened = await owner.call('POST', contactsRoute, {
    phone: '+55 (11) 98765-4321',
    extra: 'ignorado',
  });
  assert.equal(opened.status, 200);
  const { conversation_id: openedId } = (await opened.json()) as { conversation_id: string };
  assert.equal(typeof openedId, 'string');

  const marked = await owner.call('PATCH', waBase + '/customer-status', {
    returning_customer: true,
    extra: true,
  });
  assert.equal(marked.status, 200);
  assert.deepEqual(await marked.json(), { returning_customer: 1 });

  const paused = await owner.call('POST', waBase + '/pause', { paused: true, extra: true });
  assert.equal(paused.status, 200);
  assert.deepEqual(await paused.json(), {
    success: true,
    ai_paused: true,
    handoff_reason: null,
    handoff_at: null,
  });

  const emojiPayload = {
    text: 'Olá! 🙂 '.repeat(400),
    extra: 'x'.repeat(35_000),
  };
  const waSent = await owner.call('POST', waBase + '/send', emojiPayload);
  assert.equal(waSent.status, 200);
  assert.equal(((await waSent.json()) as { success: boolean }).success, true);

  const igSent = await owner.call('POST', igBase + '/send', emojiPayload);
  assert.equal(igSent.status, 200);
  assert.equal(((await igSent.json()) as { success: boolean }).success, true);
  assert.ok(igSendCount >= 1);

  const form = new FormData();
  form.set(
    'file',
    new File([new Uint8Array([255, 216, 255, 0])], 'foto.jpg', { type: 'image/jpeg' }),
  );
  const mediaSent = await rawCall('POST', igBase + '/send', form);
  assert.equal(mediaSent.status, 200);
  assert.equal(((await mediaSent.json()) as { success: boolean }).success, true);
});
