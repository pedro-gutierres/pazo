import { claudeText, claudeToolUse, lastToolResult } from '../helpers/rule-fixtures';
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertNotFoundWithoutChanges } from '../helpers/tenant-access';
import worker, { runDayBeforeConfirmations } from '../../src/index';
import { createSessionToken, encryptTenantTokenForEnv } from '../../src/account/auth';
import type { Env, QueueJob } from '../../src/shared/types';
import {
  extractInstagramJobs,
  hexBytes,
  instagramWindowMs,
  splitInstagramText,
} from '../../src/channels';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';
import { testDb } from '../helpers/fixtures';

function setup() {
  const db = testDb();
  return db;
}

function instagramPayload(now: number, ...events: Record<string, unknown>[]) {
  return {
    object: 'instagram',
    entry: [
      {
        id: '1001',
        messaging: events.map((event) => ({
          sender: { id: '2001' },
          recipient: { id: '1001' },
          timestamp: now,
          ...event,
        })),
      },
    ],
  };
}

test('Instagram normalizes DMs, rejects non-inbound events and splits text by UTF-8 bytes', () => {
  const events = extractInstagramJobs(
    instagramPayload(
      Date.now(),
      { message: { mid: 'text', text: 'Olá' } },
      {
        message: {
          mid: 'media',
          attachments: [
            { type: 'image', payload: { url: 'https://scontent.cdninstagram.com/photo.jpg' } },
            { type: 'audio', payload: { url: 'https://cdn.fbsbx.com/audio.m4a' } },
            { type: 'image', payload: { url: 'https://cdninstagram.com.example.test/private' } },
          ],
        },
      },
      { message: { mid: 'echo', is_echo: true, text: 'Oi' } },
      { message: { mid: 'delete', is_deleted: true, text: 'Oi' } },
      { message: { mid: 'self', text: 'Oi' }, sender: { id: '1001' } },
      { message: { mid: 'recipient', text: 'Oi' }, recipient: { id: '9999' } },
      {
        message: {
          mid: 'story',
          attachments: [
            {
              type: 'story_mention',
              payload: { url: 'https://scontent.cdninstagram.com/story.jpg' },
            },
          ],
        },
      },
      { read: { mid: 'read' } },
      { delivery: { mids: ['delivery'] } },
    ),
  );
  assert.deepEqual(
    events.map((event) => [event.externalMessageId, event.unsent ?? false]),
    [
      ['text', false],
      ['media', false],
      ['delete', true],
    ],
  );
  assert.deepEqual(
    events[1].attachments.map((file) => file.type),
    ['image', 'audio'],
  );
  const original = 'ç🙂'.repeat(500);
  const parts = splitInstagramText(original);
  assert.equal(parts.join(''), original);
  assert.ok(parts.every((part) => new TextEncoder().encode(part).byteLength <= 1000));
});

test('preserves WhatsApp account aliases and enforces ownership of connected Instagram accounts', () => {
  const db = setup();
  db.sqlite.exec(`INSERT INTO tenants(id,name) VALUES ('a','A'),('b','B');
    INSERT INTO channel_accounts(tenant_id,channel,external_account_id,status,access_token_enc)
    VALUES ('a','whatsapp','wa-a','connected','old-token'),('b','whatsapp','wa-b','connected',NULL),
      ('a','whatsapp','historical','disconnected',NULL),('b','whatsapp','historical','disconnected',NULL);`);
  assert.equal(
    db.sqlite.prepare("SELECT access_token_enc FROM whatsapp_accounts WHERE tenant_id='a'").get()!
      .access_token_enc,
    'old-token',
  );
  assert.equal(
    db.sqlite
      .prepare("SELECT COUNT(*) AS n FROM channel_accounts WHERE external_account_id='historical'")
      .get()!.n,
    2,
  );
  const connect = db.sqlite.prepare(
    "INSERT INTO channel_accounts(tenant_id,channel,external_account_id,status) VALUES (?,'instagram',?,?)",
  );
  connect.run('a', '1001', 'connected');
  assert.throws(() => connect.run('b', '1001', 'connected'), /UNIQUE/);
  // Um mesmo negócio pode conectar mais de uma conta Instagram; a posse exclusiva por conta externa continua ativa.
  connect.run('a', '1002', 'connected');
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT COUNT(*) AS n FROM channel_accounts WHERE tenant_id='a' AND channel='instagram' AND status='connected'",
      )
      .get()!.n,
    2,
  );
  connect.run('b', '1001', 'disconnected');
  db.sqlite.exec(
    "UPDATE channel_accounts SET status='disconnected' WHERE tenant_id='a' AND channel='instagram' AND external_account_id='1001'",
  );
  db.sqlite.exec(
    "UPDATE channel_accounts SET status='connected' WHERE tenant_id='b' AND channel='instagram'",
  );
});

test('Instagram webhook feeds the shared queue, agenda, manual media and disconnect without crossing channels', async () => {
  const db = setup();
  const config = {
    business_name: 'Pazo',
    hours: 'Todos os dias das 08:00 às 18:00.',
  };
  const items = [
    {
      id: 'consulta',
      kind: 'service' as const,
      modality: 'presencial' as const,
      checked: true,
      name: 'Consulta',
      duration: '30 min',
      pricing: 'paid' as const,
      price: '125',
      note: 'Consulta inicial.',
    },
    {
      id: 'outro',
      kind: 'service' as const,
      modality: 'online' as const,
      checked: true,
      name: 'Serviço fora da regra',
      duration: '45 min',
      pricing: 'paid' as const,
      price: '190',
    },
  ];
  db.sqlite
    .prepare(`INSERT INTO tenants(id,slug,name,business_profile)
    VALUES ('a','a','A',?),('b','b','B',?)`)
    .run(JSON.stringify(config), JSON.stringify(config));
  db.sqlite.exec(`INSERT INTO agenda_config(tenant_id,schedule_mode,agenda_ready_at)
    VALUES ('a','pazo',datetime('now')),('b','pazo',datetime('now'))`);
  seedCatalogFixture(db.sqlite, 'a', items);
  seedCatalogFixture(db.sqlite, 'b', items);
  db.sqlite.exec(`INSERT INTO users(id,tenant_id,email,password_hash,name,role)
    VALUES (1,'a','integration@example.test','hash','Owner','user');
    UPDATE tenants SET owner_user_id=1;
    INSERT INTO business_people(id,tenant_id,name) VALUES (1,'a','Equipe');
    INSERT INTO agenda_schedules(person_id,tenant_id,working_days,start_hour,end_hour)
      VALUES (1,'a','[0,1,2,3,4,5,6]','08:00','18:00');
    UPDATE agenda_config SET agenda_ready_at=datetime('now') WHERE tenant_id='a';`);
  db.sqlite
    .prepare(
      `INSERT INTO agenda_attendance(tenant_id,service_ids_json,updated_at) VALUES ('a','["consulta"]',?)`,
    )
    .run('2026-12-05T12:00:00.000Z');
  db.sqlite.prepare('INSERT INTO attendance_settings(tenant_id,behavior_json) VALUES (?,?)').run(
    'a',
    JSON.stringify({
      custom_instructions: 'MARCADOR_INSTAGRAM',
      response_delay_seconds: 0,
      voice_replies: true,
    }),
  );
  const queue: QueueJob[] = [];
  const objects = new Map<string, { bytes: ArrayBuffer; contentType: string }>();
  const env = {
    DB: db,
    AUTH_SECRET: 'instagram-test-secret',
    TOKEN_ENCRYPTION_KEY: 'instagram-token-key-test',
    META_APP_SECRETS: 'meta-secret',
    IG_VERIFY_TOKEN: 'verify',
    META_IG_REDIRECT_URI: 'https://pazo.test/api/channels/instagram/callback',
    ANTHROPIC_API_KEY: 'ai-secret',
    INBOX: {
      send: async (body: QueueJob) => {
        queue.push(body);
      },
      sendBatch: async (batch: { body: QueueJob }[]) => {
        queue.push(...batch.map((item) => item.body));
      },
    },
    MEDIA_BUCKET: {
      put: async (
        key: string,
        bytes: ArrayBuffer,
        info: { httpMetadata: { contentType: string } },
      ) => {
        objects.set(key, { bytes, contentType: info.httpMetadata.contentType });
      },
      delete: async (key: string) => {
        objects.delete(key);
      },
      get: async (key: string) => {
        const item = objects.get(key);
        return item
          ? {
              body: new Response(item.bytes).body,
              size: item.bytes.byteLength,
              httpMetadata: { contentType: item.contentType },
              arrayBuffer: async () => item.bytes,
            }
          : null;
      },
    },
  } as unknown as Env;
  const igRes = db.sqlite
    .prepare(`INSERT INTO channel_accounts(tenant_id,channel,external_account_id,access_token_enc,connected_at,connection_version)
    VALUES ('a','instagram','1001',?,?,1)`)
    .run(
      await encryptTenantTokenForEnv('portfolio-secret', env),
      new Date(Date.now() - instagramWindowMs * 2).toISOString(),
    );
  const igAccountId = Number(igRes.lastInsertRowid);
  db.sqlite
    .prepare(
      "INSERT OR IGNORE INTO attendance_bindings(tenant_id,channel_account_id,attendance_id) VALUES('a',?,'default')",
    )
    .run(igAccountId);
  const token = await createSessionToken(
    { userId: 1, tenantId: 'a', email: 'integration@example.test', name: 'Owner', role: 'user' },
    env.AUTH_SECRET,
  );
  const call = (path: string, init?: RequestInit, workspace = 'a') =>
    worker.fetch(
      new Request('https://pazo.test' + path, {
        ...init,
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: 'auth_session=' + token,
          'X-Workspace-Slug': workspace,
          ...init?.headers,
        },
      }),
      env,
    );
  const hook = async (payload: unknown, key = 'meta-secret') => {
    const body = JSON.stringify(payload);
    const encoder = new TextEncoder();
    const hmac = await crypto.subtle.importKey(
      'raw',
      encoder.encode(key),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const signature = hexBytes(await crypto.subtle.sign('HMAC', hmac, encoder.encode(body)));
    return call('/webhook/instagram', {
      method: 'POST',
      headers: { 'x-hub-signature-256': 'sha256=' + signature },
      body,
    });
  };
  const drain = async () => {
    while (queue.length) {
      const body = queue.shift()!;
      let acked = false;
      await worker.queue(
        {
          messages: [
            {
              body,
              attempts: 1,
              ack: () => {
                acked = true;
              },
              retry: () => {},
            },
          ],
        } as unknown as MessageBatch<QueueJob>,
        env,
      );
      assert.ok(acked);
    }
  };
  assert.equal(
    await (
      await call(
        '/webhook/instagram?hub.mode=subscribe&hub.verify_token=verify&hub.challenge=sample',
      )
    ).text(),
    'sample',
  );
  const review = await call(`/api/workspace/operational?channelAccountId=${igAccountId}`);
  assert.equal(review.status, 200);
  const {
    review: { id: previousReviewId },
  } = (await review.json()) as { review: { id: string } };
  const commonSettings = await call('/api/attendance/settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      ...((await (await call('/api/attendance/settings')).json()) as any).settings,
    }),
  });
  assert.equal(commonSettings.status, 200);
  const staleReview = await call('/api/workspace/operational', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      channelAccountId: igAccountId,
      enabled: true,
      expectedConnectionVersion: 1,
      expectedAiVersion: 0,
      reviewId: previousReviewId,
    }),
  });
  assert.equal(staleReview.status, 409);
  const currentReview = await call(`/api/workspace/operational?channelAccountId=${igAccountId}`);
  const {
    review: { id: reviewId },
  } = (await currentReview.json()) as { review: { id: string } };
  assert.notEqual(reviewId, previousReviewId);
  const activate = await call('/api/workspace/operational', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      channelAccountId: igAccountId,
      enabled: true,
      expectedConnectionVersion: 1,
      expectedAiVersion: 0,
      reviewId,
    }),
  });
  const activation = (await activate.json()) as any;
  assert.equal(activate.status, 200, JSON.stringify(activation));
  assert.equal(activation.access.channels.instagram.can_operate, true);
  const original = globalThis.fetch;
  let aiCalls = 0;
  let profileCalls = 0;
  const sentTypes: string[] = [];
  let failNext = 0;
  let rejectSecond = false;
  let supportTurn = false;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === 'api.anthropic.com') {
      const body = JSON.parse(String(init?.body));
      const prompt = JSON.stringify(body.system);
      if (supportTurn) {
        aiCalls++;
        assert.match(prompt, /Cliente com algo que já existe/);
        assert.match(prompt, /Este contato já interagiu anteriormente/);
        assert.match(JSON.stringify(body.messages), /meu agendamento/);
        return Response.json(claudeText('A equipe pode consultar seu agendamento.'));
      }
      const toolResult = lastToolResult(body);
      if (toolResult) {
        assert.equal(toolResult.ok, true);
        return Response.json(claudeText('Agendamento anotado.'));
      }
      aiCalls++;
      assert.match(prompt, /MARCADOR_INSTAGRAM/);
      assert.match(prompt, /Instagram Direct/);
      assert.doesNotMatch(prompt, /MARCADOR_WHATSAPP/);
      assert.match(prompt, /Ações fora da regra DESATIVADAS/);
      assert.match(prompt, /Consulta \(Agendável, duração: 30 min\) \[Preço: R\$ 125,00\]/);
      return Response.json(
        claudeToolUse('agendar_horario', {
          customer_name: 'Contato',
          service_name: 'Consulta',
          scheduled_at: '2030-01-02 09:00',
          professional_id: 1,
        }),
      );
    }
    if (url.hostname === 'scontent.cdninstagram.com')
      return new Response(new Uint8Array([255, 216, 255, 0]), {
        headers: { 'content-type': 'image/jpeg' },
      });
    if (url.hostname === 'cdn.fbsbx.com')
      return new Response('audio', { headers: { 'content-type': 'audio/mp4' } });
    assert.equal(url.hostname, 'graph.facebook.com');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer portfolio-secret');
    if (url.pathname.endsWith('/2001')) {
      profileCalls++;
      return Response.json({ name: 'Contato', username: 'contato.ig' });
    }
    assert.equal(url.pathname, '/v27.0/1001/messages');
    const { recipient, message } = JSON.parse(String(init?.body));
    assert.equal(recipient.id, '2001');
    if (rejectSecond && ++failNext === 2)
      return Response.json({ error: { code: 100 } }, { status: 400 });
    if (message.attachment) {
      const media = await worker.fetch(new Request(message.attachment.payload.url), env);
      assert.equal(media.status, 200);
      assert.ok((await media.arrayBuffer()).byteLength);
      sentTypes.push(message.attachment.type);
    } else {
      assert.ok(new TextEncoder().encode(message.text).byteLength <= 1000);
      sentTypes.push('text');
    }
    return Response.json({ message_id: 'sent-' + sentTypes.length });
  };
  try {
    const payload = instagramPayload(
      Date.now(),
      {
        message: {
          mid: 'inbound',
          text: 'Quero agendar',
          attachments: [
            { type: 'image', payload: { url: 'https://scontent.cdninstagram.com/photo.jpg' } },
            { type: 'audio', payload: { url: 'https://cdn.fbsbx.com/audio.m4a' } },
          ],
        },
      },
      { message: { mid: 'echo', text: 'oi', is_echo: true } },
    );
    assert.equal((await hook(payload, 'wrong-key')).status, 401);
    assert.equal(queue.length, 0);
    assert.equal((await hook(payload)).status, 200);
    assert.equal((await hook(payload)).status, 200);
    await drain();
    assert.equal(aiCalls, 1);
    assert.equal(profileCalls, 1);
    assert.deepEqual(sentTypes, ['text']);
    const convo = db.sqlite
      .prepare("SELECT id,contact_username FROM conversations WHERE channel='instagram'")
      .get()!;
    const id = String(convo.id);
    const base = '/api/channels/instagram/conversations/' + id;
    assert.equal(convo.contact_username, 'contato.ig');
    const appointment = db.sqlite
      .prepare('SELECT contact_phone,origin_channel,origin_conversation_id FROM appointments')
      .get()!;
    assert.equal(appointment.origin_channel, 'instagram');
    assert.equal(appointment.contact_phone, null);
    assert.equal(appointment.origin_conversation_id, id);
    const tomorrow = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(Date.now() + instagramWindowMs));
    const manualAppointment = await call('/api/appointments', {
      method: 'POST',
      body: JSON.stringify({
        contactName: 'Outro contato',
        serviceId: 'consulta',
        conversationId: id,
        scheduledAt: tomorrow + ' 10:00',
        professionalId: 1,
      }),
    });
    assert.equal(manualAppointment.status, 200);
    const manual = db.sqlite
      .prepare(
        "SELECT contact_phone,origin_channel,origin_conversation_id FROM appointments WHERE contact_name='Outro contato'",
      )
      .get()!;
    assert.equal(manual.origin_channel, 'instagram');
    assert.equal(manual.contact_phone, null);
    assert.equal(manual.origin_conversation_id, id);
    assert.deepEqual(await runDayBeforeConfirmations(env, 'a'), {
      total: 1,
      sent: 0,
      skipped: 1,
      failed: 0,
    });
    assert.equal(
      db.sqlite
        .prepare(
          "SELECT count(*) AS n FROM messages WHERE channel='instagram' AND external_message_id IS NOT NULL",
        )
        .get()!.n,
      2,
    );
    assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM followup_jobs').get()!.n, 0);
    const messages = await call(base + '/messages');
    const [inbound] = ((await messages.json()) as any).messages;
    assert.equal(inbound.media_type, 'image');
    assert.equal(inbound.attachments[0].media_type, 'audio');
    const media = '/api/media?msg_id=' + inbound.id;
    const attachment = media + '&attachment=' + inbound.attachments[0].position;
    const mainImage = await call(media);
    assert.equal(mainImage.status, 200);
    assert.match(mainImage.headers.get('content-type') ?? '', /^image\//);
    assert.equal(await (await call(attachment)).text(), 'audio');
    for (const route of [media, attachment, base + '/messages']) {
      await assertNotFoundWithoutChanges(db, () => call(route, {}, 'b'), 'GET ' + route);
    }
    for (const [action, payload] of [
      ['pause', { paused: true }],
      ['send', { text: 'Mensagem manual' }],
    ] as const) {
      const route = base + '/' + action;
      await assertNotFoundWithoutChanges(
        db,
        () => call(route, { method: 'POST', body: JSON.stringify(payload) }, 'b'),
        'POST ' + route,
      );
    }
    assert.equal(
      (await call('/api/channels/whatsapp/conversations/' + id + '/messages')).status,
      404,
    );

    for (const [name, body, type] of [
      ['photo.jpg', new Uint8Array([255, 216, 255, 0]), 'image/jpeg'],
      ['audio.wav', 'RIFF0000WAVE', 'audio/wav'],
    ] as const) {
      const form = new FormData();
      form.set('file', new File([body], name, { type }));
      assert.equal((await call(base + '/send', { method: 'POST', body: form })).status, 200);
    }
    assert.deepEqual(sentTypes, ['text', 'image', 'audio']);
    const mark = { method: 'PATCH', body: JSON.stringify({ returning_customer: true }) };
    await assertNotFoundWithoutChanges(
      db,
      () => call(base + '/customer-status', mark, 'b'),
      'PATCH ' + base + '/customer-status',
    );
    assert.equal(
      (await call('/api/channels/whatsapp/conversations/' + id + '/customer-status', mark)).status,
      404,
    );
    assert.deepEqual(await (await call(base + '/customer-status', mark)).json(), {
      returning_customer: 1,
    });
    const sync = await call(
      '/api/channels/instagram/conversations/sync?active_conversation_id=' + id,
    );
    assert.equal(
      ((await sync.json()) as { active_returning_customer: boolean }).active_returning_customer,
      true,
    );
    await call(base + '/pause', { method: 'POST', body: '{"paused":false}' });
    supportTurn = true;
    await hook(
      instagramPayload(Date.now(), {
        message: { mid: 'support', text: 'Preciso de ajuda com meu agendamento' },
      }),
    );
    await drain();
    assert.equal(aiCalls, 2);
    assert.equal(
      db.sqlite
        .prepare("SELECT body FROM messages WHERE direction='out' ORDER BY id DESC LIMIT 1")
        .get()?.body,
      'A equipe pode consultar seu agendamento.',
    );
    await call(base + '/pause', { method: 'POST', body: '{"paused":true}' });
    await hook(
      instagramPayload(Date.now(), {
        message: { mid: 'support-paused', text: 'Meu agendamento ainda está confirmado?' },
      }),
    );
    await drain();
    assert.equal(aiCalls, 2);
    supportTurn = false;
    rejectSecond = true;
    const partial = await call(base + '/send', {
      method: 'POST',
      body: JSON.stringify({ text: '🙂'.repeat(300) }),
    });
    assert.equal(partial.status, 200);
    assert.equal(((await partial.json()) as { sent_parts: number }).sent_parts, 1);
    db.sqlite
      .prepare("UPDATE messages SET provider_received_at=? WHERE direction='in'")
      .run(new Date(Date.now() - instagramWindowMs - 1000).toISOString());
    assert.equal(
      (await call(base + '/send', { method: 'POST', body: '{"text":"tarde"}' })).status,
      409,
    );
    await call(base + '/pause', { method: 'POST', body: '{"paused":false}' });
    const preferences = '/api/attendance/settings';
    const { settings } = (await (await call(preferences)).json()) as any;
    const patch = { ...settings, behavior: { ...settings.behavior, response_delay_seconds: 90 } };
    assert.equal(
      (await call(preferences, { method: 'PUT', body: JSON.stringify(patch) })).status,
      200,
    );
    await hook(
      instagramPayload(Date.now(), {
        message: { mid: 'scheduled', text: 'mensagem antes de sair' },
      }),
    );
    const scheduled = queue.shift()!;
    await worker.queue(
      {
        messages: [
          {
            body: scheduled,
            attempts: 1,
            ack: () => {},
            retry: () => assert.fail('Inbound retry'),
          },
        ],
      } as unknown as MessageBatch<QueueJob>,
      env,
    );
    assert.equal(queue.length, 1);
    assert.equal('kind' in queue[0] && queue[0].kind, 'reply');
    await hook(
      instagramPayload(Date.now(), { message: { mid: 'queued', text: 'mensagem em trânsito' } }),
    );
    assert.equal(queue.length, 2);
    assert.equal(
      (await call('/api/channels/instagram/disconnect', { method: 'POST' })).status,
      200,
    );
    await drain();
    assert.equal(aiCalls, 2);
    assert.equal(
      db.sqlite.prepare("SELECT status FROM messages WHERE external_message_id='scheduled'").get()!
        .status,
      'answered',
    );
    assert.equal(
      db.sqlite
        .prepare("SELECT count(*) AS n FROM messages WHERE external_message_id='queued'")
        .get()!.n,
      0,
    );
    assert.equal(
      (await call(base + '/send', { method: 'POST', body: '{"text":"off"}' })).status,
      404,
    );
    assert.equal((await call(base + '/messages')).status, 404);
    assert.equal(
      db.sqlite
        .prepare("SELECT count(*) AS n FROM messages WHERE external_message_id='scheduled'")
        .get()!.n,
      1,
    );
  } finally {
    globalThis.fetch = original;
  }
});
