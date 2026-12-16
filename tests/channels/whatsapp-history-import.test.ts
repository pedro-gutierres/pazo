import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../src/index';
import type { Env, QueueJob } from '../../src/shared/types';
import { processWhatsAppSyncRequests, receiveWhatsAppCoexistence } from '../../src/channels';
import { recordWhatsAppInbound } from '../../src/channels';
import { assertNotFoundWithoutChanges } from '../helpers/tenant-access';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { testDb } from '../helpers/fixtures';
import { createTestEnv } from '../helpers/registration-fixtures';
import { loginAndGetCookie, seedWorkspacesAndUsers } from '../helpers/clinic-fixtures';
import { ensureConversation } from '../helpers/conversation-fixtures';

test('WhatsApp Coexistence imports contacts and chronological history, and mirrors mobile replies once', async () => {
  const db = testDb();
  await seedWorkspacesAndUsers(db);
  const objects = new Map<string, string>();
  const queue: { objectKey: string }[] = [];
  const env = createTestEnv(db, {
    META_APP_SECRET: 'coexistence-app-secret',
    META_APP_SECRETS: '',
    WA_IMPORT: {
      send: async (value: { objectKey: string }) => {
        queue.push(value);
      },
    } as unknown as Env['WA_IMPORT'],
    MEDIA_BUCKET: {
      put: async (key: string, value: string) => {
        objects.set(key, value);
      },
      head: async (key: string) => (objects.has(key) ? {} : null),
      get: async (key: string) =>
        objects.has(key) ? { json: async () => JSON.parse(objects.get(key)!) } : null,
      delete: async (key: string | string[]) => {
        for (const item of [key].flat()) objects.delete(item);
      },
    } as unknown as R2Bucket,
  });
  const cookie = await loginAndGetCookie(env, 'admin@alpha.com', 'secret123');
  const beta = await loginAndGetCookie(env, 'admin@beta.com', 'other123');
  const customer = '5511999991234',
    owner = '5511987654321',
    phoneId = '123456',
    waba = '543210';
  // Anotado logo depois da conexão, mais abaixo.
  let timestamp = 0;
  const api = (path: string, body?: unknown, session = cookie) =>
    worker.fetch(
      new Request('https://pazo.test' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: session,
          'content-type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
    );
  const secret = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env.META_APP_SECRET!),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const deliver = async (field: string, value: unknown, time = timestamp, id = waba) => {
    const raw = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id, time, changes: [{ field, value }] }],
    });
    const signature = Buffer.from(
      await crypto.subtle.sign('HMAC', secret, new TextEncoder().encode(raw)),
    ).toString('hex');
    const result = await worker.fetch(
      new Request('https://pazo.test/webhook', {
        method: 'POST',
        headers: { 'x-hub-signature-256': 'sha256=' + signature },
        body: raw,
      }),
      env,
    );
    assert.equal(result.status, 200);
  };
  const drain = async () => {
    let count = 0;
    while (queue.length) {
      assert.ok(++count < 40);
      await worker.queue(
        {
          queue: 'pazo-whatsapp-import',
          messages: [
            {
              body: queue.shift(),
              attempts: 1,
              ack() {},
              retry() {
                assert.fail('Import unexpectedly retried');
              },
            },
          ],
        } as unknown as MessageBatch<QueueJob>,
        env,
      );
    }
  };
  const requestKinds: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    if (url.includes('/oauth/access_token'))
      return Response.json({ access_token: 'coexistence-token' });
    if (url.includes('/debug_token'))
      return Response.json({
        data: {
          app_id: env.META_APP_ID,
          is_valid: true,
          scopes: ['whatsapp_business_messaging', 'whatsapp_business_management'],
        },
      });
    if (url.includes('/phone_numbers?')) return Response.json({ data: [{ id: phoneId }] });
    if (url.includes('/subscribed_apps')) return Response.json({ success: true });
    if (url.includes('/register')) assert.fail('Coexistence must not register or rotate PIN');
    if (url.endsWith('/987654'))
      return Response.json({
        url: 'https://lookaside.fbsbx.com/coexistence-photo',
        mime_type: 'image/jpeg',
      });
    if (url.endsWith('/coexistence-photo'))
      return new Response(new Uint8Array([255, 216, 255]), {
        headers: { 'content-type': 'image/jpeg' },
      });
    if (url.includes('/smb_app_data')) {
      const kind = JSON.parse(String(init?.body)).sync_type;
      requestKinds.push(kind);
      return Response.json({ request_id: 'req-' + kind });
    }
    return Response.json({
      id: phoneId,
      platform_type: 'CLOUD_API',
      status: 'CONNECTED',
      display_phone_number: '+' + owner,
      is_on_biz_app: true,
    });
  }) as typeof fetch;

  try {
    const path = '/api/channels/whatsapp/embedded-signup';
    const { attempt_id } = (await (await api(path + '/start', {})).json()) as any;
    const response = await api(path, {
      attempt_id,
      code: 'sample',
      phone_number_id: phoneId,
      is_on_biz_app: true,
      messaging_account_ids: [waba],
    });
    assert.equal(response.status, 200);
    assert.equal(((await response.json()) as any).whatsapp.connection_mode, 'coexistence');
    await processWhatsAppSyncRequests(env);
    assert.deepEqual(requestKinds, ['smb_app_state_sync', 'history']);
    await processWhatsAppSyncRequests(env);
    assert.equal(requestKinds.length, 2);
    // A Meta só entrega eventos depois da conexão, então o horário deles é anotado agora.
    // Anotado antes, uma virada de segundo durante a conexão fazia o webhook descartar os
    // eventos como anteriores a ela, e o teste falhava de vez em quando.
    timestamp = Math.floor(Date.now() / 1000);
    const metadata = { phone_number_id: phoneId, display_phone_number: '+55 11 98765-4321' };
    await deliver('smb_app_state_sync', {
      metadata,
      state_sync: [
        {
          type: 'contact',
          action: 'add',
          metadata: { timestamp },
          contact: { phone_number: customer, full_name: 'Maria Oliveira' },
        },
      ],
    });
    const conversation = await ensureConversation(
      env.DB,
      'clinica-a',
      'whatsapp',
      phoneId,
      customer,
    );
    const newer = await db
      .prepare(`INSERT INTO messages(tenant_id,channel,channel_account_id,conversation_id,direction,
      body,status,created_at,provider_received_at) VALUES('clinica-a','whatsapp',?1,?2,'in','Atual','received',?3,?3) RETURNING id`)
      .bind(
        conversation.channel_account_id,
        conversation.id,
        new Date((timestamp - 5) * 1000).toISOString(),
      )
      .first<number>('id');
    await db
      .prepare('UPDATE conversations SET last_inbound_msg_id=?2,reply_scheduled_for=?3 WHERE id=?1')
      .bind(conversation.id, newer, Date.now() + 30_000)
      .run();

    const echo = (id: string, time: number) => ({
      metadata,
      message_echoes: [
        {
          id,
          from: owner,
          to: customer,
          timestamp: time,
          type: 'text',
          text: { body: 'Respondi pelo celular' },
        },
      ],
    });
    await deliver('smb_message_echoes', echo('wamid-older', timestamp - 10));
    assert.ok(
      await db
        .prepare('SELECT reply_scheduled_for FROM conversations WHERE id=?1')
        .bind(conversation.id)
        .first('reply_scheduled_for'),
    );
    await deliver('smb_message_echoes', echo('wamid-human', timestamp));
    await deliver('smb_message_echoes', echo('wamid-human', timestamp));
    const state = await db
      .prepare('SELECT reply_scheduled_for,reply_epoch,ai_paused FROM conversations WHERE id=?1')
      .bind(conversation.id)
      .first<any>();
    assert.deepEqual({ ...state }, { reply_scheduled_for: null, reply_epoch: 1, ai_paused: 0 });

    const chunk = (first: number, total: number, progress: number) => ({
      metadata,
      history: [
        {
          metadata: { phase: 1, chunk_order: first, progress },
          threads: [
            {
              id: customer,
              messages: Array.from({ length: total }, (_, index) => ({
                id: 'wamid-history-' + (first + index),
                from: customer,
                timestamp: timestamp - 1000 + first + index,
                type: 'text',
                text: { body: 'Antiga ' + (first + index) },
              })),
            },
          ],
        },
      ],
    });
    await deliver('history', chunk(100, 5, 100));
    await deliver('history', chunk(0, 100, 90));
    await deliver('history', chunk(0, 100, 90));
    await drain();
    assert.equal(objects.size, 0);
    await processWhatsAppSyncRequests(env);
    const status = ((await (await api('/api/channels/whatsapp/status')).json()) as any).whatsapp;
    assert.equal(status.sync.find((s: any) => s.kind === 'history').status, 'complete');
    const after = await db
      .prepare('SELECT count(*) AS count FROM messages WHERE message_origin=?1')
      .bind('history')
      .first<number>('count');
    assert.equal(after, 105);
    assert.equal(
      await db
        .prepare("SELECT count(*) AS count FROM messages WHERE message_origin='business_app'")
        .first<number>('count'),
      2,
    );
    assert.equal(
      await db.prepare('SELECT count(*) AS count FROM tracking_events').first<number>('count'),
      0,
    );

    const messages = '/api/channels/whatsapp/conversations/' + conversation.id + '/messages';
    const newest = (await (await api(messages)).json()) as any;
    assert.equal(newest.messages.length, 100);
    assert.equal(newest.messages.at(-1).body, 'Respondi pelo celular');
    assert.ok(newest.before);
    const older = (await (await api(messages + '?before=' + newest.before)).json()) as any;
    assert.equal(older.messages.length, 8);
    assert.equal(older.messages[0].body, 'Antiga 0');
    const contacts = '/api/channels/whatsapp/conversations/contacts?q=Maria';
    assert.equal(((await (await api(contacts)).json()) as any).contacts[0].contact_id, customer);
    assert.deepEqual(((await (await api(contacts, undefined, beta)).json()) as any).contacts, []);
    const openContact = '/api/channels/whatsapp/conversations/contacts';
    const selected = { contact_id: customer };
    await assertNotFoundWithoutChanges(
      db,
      () => api(openContact, selected, beta),
      'POST ' + openContact,
    );
    assert.deepEqual(await (await api(openContact, selected)).json(), {
      conversation_id: conversation.id,
    });

    const imageId = 'wamid-imported-image';
    await deliver('history', {
      metadata,
      messages: [{ id: imageId, type: 'image', image: { id: '987654', caption: 'Foto antiga' } }],
    });
    await drain();
    await deliver('history', {
      metadata,
      history: [
        {
          threads: [
            {
              id: customer,
              messages: [
                {
                  id: imageId,
                  from: customer,
                  timestamp: timestamp - 90,
                  type: 'media_placeholder',
                },
              ],
            },
          ],
        },
      ],
    });
    await drain();
    const attachment = await db
      .prepare('SELECT media_type,media_key,body FROM messages WHERE external_message_id=?1')
      .bind(imageId)
      .first<any>();
    assert.equal(attachment.media_type, 'image');
    assert.equal(attachment.body, 'Foto antiga');
    assert.ok(objects.has(attachment.media_key));

    await db.prepare("UPDATE whatsapp_sync SET status='syncing' WHERE kind='history'").run();
    await deliver('history', { metadata, history: [{ errors: [{ code: 2593109 }] }] });
    await drain();
    const declined = ((await (await api('/api/channels/whatsapp/status')).json()) as any).whatsapp;
    assert.equal(declined.sync.find((s: any) => s.kind === 'history').status, 'declined');
    assert.equal(declined.health_status, 'connected');
    await deliver('history', chunk(110, 5, 100));
    assert.equal(queue.length, 0, 'A recusa deve bloquear qualquer lote de histórico posterior.');

    await deliver(
      'account_update',
      { event: 'PARTNER_REMOVED', waba_info: { waba_id: waba } },
      timestamp + 5,
      '999999',
    );
    const offboarded = ((await (await api('/api/channels/whatsapp/status')).json()) as any)
      .whatsapp;
    assert.equal(offboarded.health_status, 'disconnected');
    assert.equal(offboarded.has_custom_token, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('mobile replies preserve an unreferenced new turn with the same timestamp regardless of delivery order', async () => {
  const db = testDb();
  const env = createTestEnv(db);
  const phone = '123456',
    waba = '543210',
    contact = '5511999991234';
  const bsuid = 'BR.123456a';
  const second = Math.floor(Date.now() / 1000) - 10;
  const connectedAt = new Date((second - 60) * 1000).toISOString();
  await db.prepare(`INSERT INTO tenants(id,name) VALUES('demo','Demo')`).run();
  connectWhatsAppFixture(db.sqlite, 'demo', {
    phone,
    waba,
    mode: 'coexistence',
    health: 'connected',
    connectedAt,
    token: 'token',
    aiEnabled: true,
  });
  const conversation = await ensureConversation(env.DB, 'demo', 'whatsapp', phone, contact);
  const due = Date.now() + 60_000;
  const inbound = (id: string, timestamp: number) =>
    recordWhatsAppInbound(
      env.DB,
      conversation,
      {
        phoneNumberId: phone,
        from: contact,
        channel: 'whatsapp' as const,
        waMessageId: id,
        type: 'text',
        text: id,
        timestamp,
      },
      id,
      due,
      true,
      0,
    );
  const echo = (id: string, timestamp: number, replyTo?: string, knownPhone?: string) =>
    receiveWhatsAppCoexistence(env, {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: waba,
          time: second,
          changes: [
            {
              field: 'smb_message_echoes',
              value: {
                metadata: { phone_number_id: phone },
                message_echoes: [
                  {
                    id,
                    to: knownPhone,
                    to_user_id: bsuid,
                    timestamp,
                    type: 'text',
                    text: { body: 'Resposta pelo celular' },
                    ...(replyTo ? { context: { id: replyTo } } : {}),
                  },
                ],
              },
            },
          ],
        },
      ],
    });
  const state = () =>
    db
      .prepare(
        'SELECT last_inbound_msg_id,reply_scheduled_for,reply_epoch FROM conversations WHERE id=?1',
      )
      .bind(conversation.id)
      .first();
  const status = (id: string) =>
    db.prepare('SELECT status FROM messages WHERE external_message_id=?1').bind(id).first('status');

  await inbound('pergunta-anterior', second - 3);
  const next = await inbound('nova-pergunta', second - 2);
  await echo('resposta-anterior', second - 2, undefined, contact);
  await echo('resposta-anterior', second - 2);
  await echo('resposta-com-citacao-anterior', second - 1, 'pergunta-anterior');
  assert.equal(await status('pergunta-anterior'), 'answered');
  assert.equal(await status('nova-pergunta'), 'received');
  assert.deepEqual(
    { ...(await state()) },
    { last_inbound_msg_id: next?.id, reply_scheduled_for: due, reply_epoch: 0 },
  );

  await echo('resposta-citando-nova', second - 2, 'nova-pergunta');
  await echo('resposta-citando-nova', second - 2, 'nova-pergunta');
  assert.equal(await status('nova-pergunta'), 'answered');
  assert.deepEqual(
    { ...(await state()) },
    { last_inbound_msg_id: next?.id, reply_scheduled_for: null, reply_epoch: 1 },
  );

  await echo('resposta-primeiro', second);
  assert.equal((await inbound('webhook-depois-empate', second))?.status, 'received');
  assert.equal((await inbound('webhook-depois-antiga', second - 1))?.status, 'answered');
  await echo('resposta-com-citacao-primeiro', second, 'webhook-depois-citada');
  assert.equal((await inbound('webhook-depois-citada', second))?.status, 'answered');
  assert.equal(await status('webhook-depois-empate'), 'received');
  assert.equal(
    await db
      .prepare('SELECT count(*) AS n FROM conversations WHERE tenant_id=?1')
      .bind('demo')
      .first('n'),
    1,
  );
});
