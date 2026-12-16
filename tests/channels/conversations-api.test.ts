import test from 'node:test';
import assert from 'node:assert/strict';
import { assertNotFoundWithoutChanges } from '../helpers/tenant-access';
import { createAppointmentFromConversation } from '../../src/agenda';
import {
  claimChannelInbound,
  channelMessages,
  listChannelConversations,
  channelSyncState,
  setChannelAiPaused,
  conversationForTenant,
} from '../../src/channels';
import { handleChannelConversationApi } from '../../src/routes/conversations-routes';
import worker from '../../src/index';
import { createSessionToken, encryptTenantTokenForEnv } from '../../src/account/auth';
import type { Env } from '../../src/shared/types';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { testDb } from '../helpers/fixtures';
import { ensureConversation } from '../helpers/conversation-fixtures';

function setup() {
  const db = testDb();
  return db;
}

test('inbox cursor, search and direct lookup remain scoped to the workspace and channel', async () => {
  const db = setup();
  const env = { DB: db } as unknown as Env;
  for (const id of ['page-a', 'page-b']) {
    await db.prepare('INSERT INTO tenants(id,name) VALUES(?1,?1)').bind(id).run();
    connectWhatsAppFixture(db.sqlite, id, { phone: id + '-phone' });
  }
  const call = (suffix = '', tenant = 'page-a', channel = 'whatsapp') => {
    const url = new URL('https://pazo.dev/api/channels/' + channel + '/conversations' + suffix);
    return handleChannelConversationApi(new Request(url), env, url, tenant);
  };

  const contactsUrl = new URL('https://pazo.dev/api/channels/whatsapp/conversations/contacts');
  const phoneRequest = () =>
    handleChannelConversationApi(
      new Request(contactsUrl, {
        method: 'POST',
        body: JSON.stringify({ phone: '+55 (11) 98765-4321' }),
      }),
      env,
      contactsUrl,
      'page-a',
    );
  const opened = (await (await phoneRequest()).json()) as { conversation_id: string };
  const repeated = await (await phoneRequest()).json();
  assert.deepEqual(repeated, opened);
  const dated = [];
  for (let i = 0; i < 52; i++) {
    const row = await ensureConversation(
      env.DB,
      'page-a',
      'whatsapp',
      'page-a-phone',
      'contact-' + i,
    );
    await claimChannelInbound(env.DB, row, 'inbox-' + i, 'mensagem');
    dated.unshift(row.id);
  }
  await env.DB.prepare("UPDATE messages SET created_at='2026-01-01 12:00:00'").run();

  const first = (await (await call()).json()) as {
    conversations: { id: string }[];
    next_cursor: string;
  };
  assert.deepEqual(
    first.conversations.map((row) => row.id),
    dated.slice(0, 50),
  );
  const second = (await (
    await call('?' + new URLSearchParams({ cursor: first.next_cursor }))
  ).json()) as typeof first;
  assert.deepEqual(
    second.conversations.map((row) => row.id),
    [...dated.slice(50), opened.conversation_id],
  );
  assert.equal(second.next_cursor, null);
  await env.DB.prepare(
    "UPDATE contacts SET name='Ágata [*]' WHERE id=(SELECT contact_id FROM conversations WHERE id=?1)",
  )
    .bind(opened.conversation_id)
    .run();
  const byName = (await (
    await call('?' + new URLSearchParams({ q: 'ágata [*]' }))
  ).json()) as typeof first;
  assert.deepEqual(
    byName.conversations.map((row) => row.id),
    [opened.conversation_id],
  );
  const search = (await (await call('?q=5511987654321')).json()) as typeof first;
  assert.deepEqual(
    search.conversations.map((row) => row.id),
    [opened.conversation_id],
  );
  assert.equal((await call('/' + opened.conversation_id)).status, 200);
  await assertNotFoundWithoutChanges(
    db,
    () => call('/' + opened.conversation_id, 'page-b'),
    'Leitura direta de conversa de outro negócio',
  );
  assert.equal((await call('/' + opened.conversation_id, 'page-a', 'instagram')).status, 404);
  assert.equal((await call('?cursor=invalid')).status, 400);
});

test('Instagram conversation only shows up once its first message is saved', async () => {
  const db = setup();
  db.sqlite.exec(`INSERT INTO tenants(id,name,business_profile) VALUES ('a','a','{"business_name":"a"}');
    INSERT INTO channel_accounts(tenant_id,channel,external_account_id,status,access_token_enc)
    VALUES ('a','instagram','ig-a','connected','token');`);
  const conversation = await ensureConversation(db as any, 'a', 'instagram', 'ig-a', 'cliente');
  assert.equal((await listChannelConversations(db as any, 'a', 'instagram')).length, 0);
  await claimChannelInbound(db as any, conversation, 'mid-1', 'Oi');
  assert.equal((await listChannelConversations(db as any, 'a', 'instagram')).length, 1);
});

test('conversation identity isolates businesses, channels and two accounts of one channel', async () => {
  const db = setup();
  for (const [id, phone] of [
    ['a', 'phone-a'],
    ['b', 'phone-b'],
  ]) {
    await db
      .prepare('INSERT INTO tenants(id,name,business_profile) VALUES(?1,?2,?3)')
      .bind(id, id, JSON.stringify({ business_name: id }))
      .run();
    connectWhatsAppFixture(db.sqlite, id, { phone });
  }
  connectWhatsAppFixture(db.sqlite, 'a', { phone: 'phone-a2', status: 'disconnected' });
  const a1 = await ensureConversation(db as any, 'a', 'whatsapp', 'phone-a', 'same');
  const a2 = await ensureConversation(db as any, 'a', 'whatsapp', 'phone-a2', 'same');
  const ig = await ensureConversation(db as any, 'a', 'instagram', 'ig-a', 'same');
  const b = await ensureConversation(db as any, 'b', 'whatsapp', 'phone-b', 'same');
  assert.equal(new Set([a1.id, a2.id, ig.id, b.id]).size, 4);
  assert.equal(await claimChannelInbound(db as any, a1, 'wa-1', 'WhatsApp A1'), 'new');
  assert.equal(await claimChannelInbound(db as any, a2, 'wa-2', 'WhatsApp A2'), 'new');
  assert.equal(await claimChannelInbound(db as any, ig, 'provider-1', 'Instagram'), 'new');
  assert.equal(await claimChannelInbound(db as any, ig, 'provider-1', 'Instagram'), 'retry');
  assert.equal(await claimChannelInbound(db as any, b, 'wa-3', 'WhatsApp B'), 'new');
  assert.equal((await channelMessages(db as any, 'a', 'whatsapp', a1.id))?.messages.length, 1);
  // A conversa do número desconectado fica guardada, mas não aparece no painel.
  assert.equal(await channelMessages(db as any, 'a', 'whatsapp', a2.id), null);
  assert.equal((await listChannelConversations(db as any, 'a', 'whatsapp')).length, 1);
  assert.equal((await listChannelConversations(db as any, 'a', 'instagram')).length, 0);
  assert.equal(await conversationForTenant(db as any, 'b', 'whatsapp', a1.id), null);
  assert.equal(await channelMessages(db as any, 'a', 'whatsapp', ig.id), null);
  assert.equal(await setChannelAiPaused(db as any, 'a', 'whatsapp', a1.id, true), true);
  assert.equal((await conversationForTenant(db as any, 'a', 'whatsapp', a2.id))?.ai_paused, 0);
  assert.ok((await channelSyncState(db as any, 'a', 'whatsapp', a1.id))!.active_latest_id > 0);
  assert.equal(await channelSyncState(db as any, 'a', 'whatsapp', ig.id), null);
  const professional = await db
    .prepare(`INSERT INTO business_people(tenant_id,name) VALUES ('a','Equipe')`)
    .run();
  await db
    .prepare(
      `INSERT INTO agenda_schedules(person_id,tenant_id,working_days,start_hour,end_hour)
       VALUES (?1,'a','[0,1,2,3,4,5,6]','08:00','18:00')`,
    )
    .bind(professional.meta.last_row_id)
    .run();
  assert.equal(
    (
      await createAppointmentFromConversation(
        db as any,
        'a',
        ig.id,
        'Pessoa',
        'Consulta',
        '2027-01-01 09:00',
        'scheduled',
        '',
        '30 min',
        professional.meta.last_row_id,
        'Equipe',
      )
    ).success,
    true,
  );
  const appointment = await db
    .prepare(
      "SELECT contact_phone,origin_channel,origin_conversation_id FROM appointments WHERE tenant_id='a'",
    )
    .first<any>();
  assert.equal(appointment.contact_phone, null);
  assert.equal(appointment.origin_channel, 'instagram');
  assert.equal(appointment.origin_conversation_id, ig.id);
});

test('channel conversation API uses IDs and rejects another business or channel', async () => {
  const db = setup();
  for (const id of ['a', 'b']) {
    await db
      .prepare('INSERT INTO tenants(id,name,business_profile) VALUES(?1,?1,?2)')
      .bind(id, JSON.stringify({ business_name: id }))
      .run();
    connectWhatsAppFixture(db.sqlite, id, { phone: 'phone-' + id });
  }
  const a = await ensureConversation(db as any, 'a', 'whatsapp', 'phone-a', 'same');
  const ig = await ensureConversation(db as any, 'a', 'instagram', 'ig-a', 'same');
  const other = await ensureConversation(db as any, 'b', 'whatsapp', 'phone-b', 'same');
  await claimChannelInbound(db as any, a, 'wa-a', 'Olá');
  await claimChannelInbound(db as any, ig, 'ig-a-1', 'Direct');
  await claimChannelInbound(db as any, other, 'wa-b', 'Privado');
  const inserted = await db
    .prepare(
      "INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES('a','a@test.com','hash','A','user')",
    )
    .run();
  await db
    .prepare("UPDATE tenants SET owner_user_id=?1 WHERE id='a'")
    .bind(inserted.meta.last_row_id)
    .run();
  const env = {
    DB: db as any,
    AUTH_SECRET: 'test-secret-long-enough',
    INBOX: { send: async () => {} },
    META_APP_SECRETS: 'secret',
  } as Env;
  const token = await createSessionToken(
    {
      userId: inserted.meta.last_row_id,
      tenantId: 'a',
      email: 'a@test.com',
      name: 'A',
      role: 'user',
    },
    env.AUTH_SECRET,
  );
  const call = (path: string, method = 'GET', body?: unknown) =>
    worker.fetch(
      new Request('https://pazo.test' + path, {
        method,
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: 'auth_session=' + token,
          'content-type': 'application/json',
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      env,
    );
  const list = await call('/api/channels/whatsapp/conversations');
  assert.equal(list.status, 200);
  assert.deepEqual(
    ((await list.json()) as any).conversations.map((c: any) => c.id),
    [a.id],
  );
  const detail = await call(`/api/channels/whatsapp/conversations/${a.id}/messages`);
  assert.equal(((await detail.json()) as any).messages[0].body, 'Olá');
  assert.equal((await call(`/api/channels/whatsapp/conversations/${ig.id}/messages`)).status, 404);
  const foreign = `/api/channels/whatsapp/conversations/${other.id}`;
  for (const route of [
    foreign,
    foreign + '/messages',
    foreign + '/sync',
    '/api/channels/whatsapp/conversations/sync?active_conversation_id=' + other.id,
  ]) {
    await assertNotFoundWithoutChanges(db, () => call(route), 'GET ' + route);
  }
  for (const [suffix, payload] of [
    ['pause', { paused: true }],
    ['send', { text: 'Mensagem manual' }],
  ] as const) {
    const route = foreign + '/' + suffix;
    await assertNotFoundWithoutChanges(db, () => call(route, 'POST', payload), 'POST ' + route);
  }
  const sync = await call(
    `/api/channels/whatsapp/conversations/sync?active_conversation_id=${a.id}&last_id=0`,
  );
  assert.equal(((await sync.json()) as any).has_new_global, true);
  const pause = await call(`/api/channels/whatsapp/conversations/${a.id}/pause`, 'POST', {
    paused: true,
  });
  assert.equal(pause.status, 200);
  assert.equal((await conversationForTenant(db as any, 'a', 'whatsapp', a.id))?.ai_paused, 1);
});

test('WhatsApp conversation API sends, pauses and clears only the selected account', async () => {
  const db = setup();
  const env = {
    DB: db as any,
    AUTH_SECRET: 'test-secret-long-enough',
    TOKEN_ENCRYPTION_KEY: 'test-token-key-multichannel',
    INBOX: { send: async () => {} },
    META_APP_SECRETS: 'secret',
    GRAPH_VERSION: 'v26.0',
  } as Env;
  const encryptedToken = await encryptTenantTokenForEnv('token-test', env);
  await db
    .prepare(
      `INSERT INTO tenants(id,name,business_profile) VALUES('a','A','{"business_name":"A"}')`,
    )
    .run();
  connectWhatsAppFixture(db.sqlite, 'a', { phone: 'phone-current', token: encryptedToken });
  connectWhatsAppFixture(db.sqlite, 'a', { phone: 'phone-previous', status: 'disconnected' });
  const current = await ensureConversation(db as any, 'a', 'whatsapp', 'phone-current', 'same');
  const previous = await ensureConversation(db as any, 'a', 'whatsapp', 'phone-previous', 'same');
  await claimChannelInbound(db as any, current, 'in-current', 'Oi');
  await claimChannelInbound(db as any, previous, 'in-previous', 'Antigo');
  const inserted = await db
    .prepare(
      "INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES('a','a@test.com','hash','A','user')",
    )
    .run();
  await db
    .prepare("UPDATE tenants SET owner_user_id=?1 WHERE id='a'")
    .bind(inserted.meta.last_row_id)
    .run();
  const token = await createSessionToken(
    {
      userId: inserted.meta.last_row_id,
      tenantId: 'a',
      email: 'a@test.com',
      name: 'A',
      role: 'user',
    },
    env.AUTH_SECRET,
  );
  const call = (id: string, action: string, body: unknown) =>
    worker.fetch(
      new Request(`https://pazo.test/api/channels/whatsapp/conversations/${id}/${action}`, {
        method: 'POST',
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: 'auth_session=' + token,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
      env,
    );
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = async (input) => {
    calls.push(String(input));
    return new Response(JSON.stringify({ messages: [{ id: 'out-current' }] }), { status: 200 });
  };
  try {
    const sent = await call(current.id, 'send', { text: 'Olá' });
    assert.equal(sent.status, 200);
    assert.equal(((await sent.json()) as any).channel_sent, true);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes('/phone-current/messages'));
    assert.equal(
      (await conversationForTenant(db as any, 'a', 'whatsapp', current.id))?.ai_paused,
      1,
    );
    // A conversa do número anterior some do painel, mas não é apagada.
    const old = await call(previous.id, 'send', { text: 'Teste' });
    assert.equal(old.status, 404);
    assert.equal(calls.length, 1);
    assert.equal(await channelMessages(db as any, 'a', 'whatsapp', previous.id), null);
    assert.deepEqual(
      (await listChannelConversations(db as any, 'a', 'whatsapp')).map((row) => row.id),
      [current.id],
    );
    db.sqlite.exec(`UPDATE channel_accounts SET status='disconnected' WHERE external_account_id='phone-current';
      UPDATE channel_accounts SET status='connected' WHERE external_account_id='phone-previous';`);
    assert.equal(
      (await channelMessages(db as any, 'a', 'whatsapp', previous.id))?.messages.length,
      1,
    );
  } finally {
    globalThis.fetch = original;
  }
});
