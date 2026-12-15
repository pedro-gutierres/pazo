import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import { createSessionToken, encryptTenantTokenForEnv } from '../../src/account/auth';
import { reservePlanUsage, finishPlanUsage } from '../../src/billing/plans';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import worker from '../../src/index';
import type { Env, QueueJob } from '../../src/shared/types';
import { wavFixture } from '../helpers/audio-fixtures';
import { MockD1Database } from '../helpers/d1-mock';
import { claudeText, seedRule, handoffRule } from '../helpers/rule-fixtures';
import { seedCatalogFixture, seedChannelSettingsFixture } from '../helpers/catalog-fixtures';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

const inbox = 'pazo-inbox';
const inboxDlq = 'pazo-inbox-dlq';
const importDlq = 'pazo-whatsapp-import-dlq';
const day = 86_400_000;

function setup() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const pending: { body: QueueJob; delaySeconds?: number }[] = [];
  const env: Env = {
    DB: db as unknown as D1Database,
    INBOX: {
      async send(body: QueueJob, options?: { delaySeconds: number }) {
        pending.push({ body, delaySeconds: options?.delaySeconds });
      },
      async sendBatch(batch: { body: QueueJob }[]) {
        pending.push(...batch);
      },
    } as unknown as Queue<QueueJob>,
    AUTH_SECRET: 'auth-key-for-e2e',
    TOKEN_ENCRYPTION_KEY: 'dedicated-token-key-for-e2e',
    META_APP_SECRETS: 'meta-app-key-for-e2e',
    WA_VERIFY_TOKEN: 'wa-verify-for-e2e',
    IG_VERIFY_TOKEN: 'ig-verify-for-e2e',
    ANTHROPIC_API_KEY: 'mock-anthropic-key',
    CLAUDE_MODEL: 'test-model',
    CLAUDE_EFFORT: 'low',
    GRAPH_VERSION: 'v26.0',
    APP_BASE_DOMAIN: 'pazo.test',
  };
  return { db, env, pending };
}

function message(id: string, body: unknown, attempts = 1) {
  return { id, body, attempts, ack: () => {}, retry: (_options: { delaySeconds: number }) => {} };
}

async function deliver(env: Env, queue: string, ...messages: ReturnType<typeof message>[]) {
  const acked: string[] = [];
  const retried: { id: string; delaySeconds: number }[] = [];
  await worker.queue(
    {
      queue,
      messages: messages.map((item) => ({
        ...item,
        ack: () => acked.push(item.id),
        retry: ({ delaySeconds }: { delaySeconds: number }) =>
          retried.push({ id: item.id, delaySeconds }),
      })),
    } as unknown as MessageBatch<QueueJob>,
    env,
  );
  return { acked, retried };
}

function signedWebhook(env: Env, route: string, payload: unknown, secret = env.META_APP_SECRETS) {
  const body = JSON.stringify(payload);
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  return worker.fetch(
    new Request(`https://pazo.test${route}`, {
      method: 'POST',
      headers: { 'x-hub-signature-256': `sha256=${signature}` },
      body,
    }),
    env,
  );
}

test('WhatsApp e Instagram: webhook assinado, fila de entrada, fila de resposta, IA e Graph', async (t) => {
  const { db, env, pending } = setup();
  t.after(() => db.sqlite.close());
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const whatsappText = 'Uma dúvida pelo WhatsApp';
  const instagramText = 'Uma dúvida pelo Instagram';
  const failureText = 'Mensagem privada que não pode ir para a DLQ';
  const replyText = 'O prazo é de dois dias.';
  const failureNotice =
    'O atendimento automático está temporariamente indisponível. Você pode mandar sua mensagem por aqui e tentar novamente mais tarde.';
  const audioNotice = 'Não consegui entender seu áudio. Pode me enviar sua dúvida por escrito?';
  const audioUrl = 'https://lookaside.fbsbx.com/test-audio.wav';
  const missingAudioUrl = 'https://lookaside.fbsbx.com/missing-audio.wav';
  const tenantId = 'workspace-e2e';
  const phoneNumberId = '301001';
  const instagramId = '302001';
  const instagramContact = '302002';
  const whatsappContact = '5511990000001';
  const photoContact = '5511990000003';
  const photoUrl = (index: number) => `https://lookaside.fbsbx.com/photo-${index}.jpg`;
  const waToken = await encryptTenantTokenForEnv('wa-provider-token', env);
  const igToken = await encryptTenantTokenForEnv('ig-provider-token', env);
  db.sqlite
    .prepare(
      `INSERT INTO tenants (id, slug, name, business_profile, preset_id) VALUES (?, ?, 'Workspace E2E', '{}', 'consultive_leads')`,
    )
    .run(tenantId, tenantId);
  connectWhatsAppFixture(db.sqlite, tenantId, {
    phone: phoneNumberId,
    token: waToken,
    aiEnabled: true,
    health: 'connected',
    diagnosedAt: new Date(now).toISOString(),
  });
  const igRow = db.sqlite
    .prepare(`INSERT INTO channel_accounts (
    tenant_id, channel, external_account_id, access_token_enc, connected_at, ai_enabled
  ) VALUES (?, 'instagram', ?, ?, ?, 1)`)
    .run(tenantId, instagramId, igToken, new Date(now - day).toISOString());
  db.sqlite
    .prepare(
      "INSERT OR IGNORE INTO attendance_bindings(tenant_id,channel_account_id,attendance_id) VALUES(?,?,'default')",
    )
    .run(tenantId, Number(igRow.lastInsertRowid));
  db.sqlite
    .prepare("UPDATE tenants SET preset_id='link_sales',business_profile=? WHERE id=?")
    .run(JSON.stringify({ business_name: 'Workspace E2E', hours: 'Das 8h às 18h.' }), tenantId);
  seedCatalogFixture(db.sqlite, tenantId, [
    {
      id: 'kit',
      kind: 'physical',
      name: 'Kit',
      note: 'Kit completo.',
      pricing: 'paid',
      price: '10',
      fulfillment: 'Retirada',
      checkout_url: 'https://example.test/kit',
    },
  ]);
  db.sqlite
    .prepare('INSERT INTO store_attendance(tenant_id,featured_products_json) VALUES (?,?)')
    .run(tenantId, JSON.stringify([{ id: 'kit' }]));
  db.sqlite
    .prepare('INSERT INTO attendance_settings(tenant_id,behavior_json) VALUES (?,?)')
    .run(
      tenantId,
      JSON.stringify({ response_delay_seconds: 3, custom_instructions: 'PREFERENCIAS_E2E' }),
    );

  let aiCalls = 0;
  const modelImages: string[][] = [];
  const storedMedia = new Map<string, ArrayBuffer>();
  env.MEDIA_BUCKET = {
    async put(key: string, bytes: ArrayBuffer) {
      storedMedia.set(key, bytes);
    },
    async get(key: string) {
      const bytes = storedMedia.get(key);
      return bytes ? { size: bytes.byteLength, arrayBuffer: async () => bytes } : null;
    },
  } as unknown as R2Bucket;
  let onModelFailure: (() => Promise<void>) | undefined;
  let transcriptions = 0;
  env.AI = {
    run: async () => {
      transcriptions++;
      return { text: '' };
    },
  } as unknown as Ai;
  const sent: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === 'api.anthropic.com') {
      aiCalls++;
      const { system, messages } = JSON.parse(String(init?.body));
      const inputText = JSON.stringify(messages);
      const content = messages.at(-1).content;
      if (Array.isArray(content)) {
        const images = content.filter((block) => block.type === 'image');
        if (images.length) modelImages.push(images.map((block) => block.source.data));
      }
      assert.doesNotMatch(JSON.stringify(messages.at(-1)), /\[Mensagem de áudio recebida\]/);
      if (inputText.includes(failureText)) {
        await onModelFailure?.();
        return new Response('{}', { status: 503 });
      }
      const instagram = inputText.includes(instagramText);
      assert.ok(instagram || inputText.includes(whatsappText));
      assert.match(JSON.stringify(system), /PREFERENCIAS_E2E/);
      return Response.json(claudeText(replyText));
    }
    if (url.href === audioUrl) {
      return new Response(wavFixture(), { headers: { 'content-type': 'audio/wav' } });
    }
    if (url.href === missingAudioUrl) return new Response('', { status: 404 });
    const photo = /\/photo-(\d+)\.jpg$/.exec(url.pathname);
    if (url.hostname === 'lookaside.fbsbx.com' && photo) {
      return new Response(Uint8Array.of(Number(photo[1])), {
        headers: { 'content-type': 'image/jpeg' },
      });
    }
    assert.equal(url.hostname, 'graph.facebook.com');
    const authorization = new Headers(init?.headers).get('authorization');
    if (url.pathname === `/v27.0/${instagramContact}`) {
      assert.equal(authorization, 'Bearer ig-provider-token');
      return Response.json({ name: 'Contato IG', username: 'contato.ig' });
    }
    if (url.pathname === '/v26.0/wa-missing-audio') return new Response('', { status: 404 });
    if (url.pathname === '/v26.0/wa-empty-audio') {
      return Response.json({ url: audioUrl, mime_type: 'audio/wav' });
    }
    const waPhoto = /^\/v26\.0\/wa-photo-(\d+)$/.exec(url.pathname);
    if (waPhoto)
      return Response.json({ url: photoUrl(Number(waPhoto[1])), mime_type: 'image/jpeg' });
    assert.equal(init?.method, 'POST');
    const body = JSON.parse(String(init?.body));
    if (url.pathname === `/v26.0/${phoneNumberId}/messages`) {
      assert.equal(authorization, 'Bearer wa-provider-token');
      assert.ok([whatsappContact, photoContact].includes(body.to));
      assert.ok(
        [replyText, failureNotice, audioNotice].includes(body.text.body) ||
          body.text.body.startsWith(replyText + '\n\nConsegui analisar'),
      );
      sent.push('whatsapp');
      return Response.json({ messages: [{ id: `wamid.out-e2e-${sent.length}` }] });
    }
    assert.equal(url.pathname, `/v27.0/${instagramId}/messages`);
    assert.equal(authorization, 'Bearer ig-provider-token');
    assert.equal(body.recipient.id, instagramContact);
    assert.ok(
      [replyText, audioNotice].includes(body.message.text) ||
        body.message.text.startsWith(replyText + '\n\nConsegui analisar'),
    );
    sent.push('instagram');
    return Response.json({
      recipient_id: instagramContact,
      message_id: `mid.out-e2e-${sent.length}`,
    });
  });

  const whatsappPayload = (
    id: string,
    body: string | { audioId: string } | { imageId: string; caption?: string },
    from = whatsappContact,
  ) => ({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '401001',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { phone_number_id: phoneNumberId },
              contacts: [{ wa_id: from, profile: { name: 'Contato WA' } }],
              messages: [
                {
                  id,
                  from,
                  timestamp: String(Math.floor(now / 1000)),
                  ...(typeof body === 'string'
                    ? { type: 'text', text: { body } }
                    : 'audioId' in body
                      ? { type: 'audio', audio: { id: body.audioId } }
                      : { type: 'image', image: { id: body.imageId, caption: body.caption } }),
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const instagramPayload = (id: string, text?: string, audio?: string, photos: number[] = []) => ({
    object: 'instagram',
    entry: [
      {
        id: instagramId,
        messaging: [
          {
            sender: { id: instagramContact },
            recipient: { id: instagramId },
            timestamp: now,
            message: {
              mid: id,
              text,
              attachments: [
                ...(audio ? [{ type: 'audio', payload: { url: audio } }] : []),
                ...photos.map((number) => ({ type: 'image', payload: { url: photoUrl(number) } })),
              ],
            },
          },
        ],
      },
    ],
  });

  async function inboundThenTakeReply(route: string, payload: unknown, channel: string) {
    assert.equal((await signedWebhook(env, route, payload, 'wrong-secret')).status, 401);
    assert.equal(pending.length, 0);
    assert.equal((await signedWebhook(env, route, payload)).status, 200);
    assert.equal(pending.length, 1);
    const incoming = pending.shift()!.body;
    assert.equal(incoming.channel, channel);
    assert.equal('kind' in incoming, false);
    const id = `in-${channel}`;
    const beforeQueue = aiCalls;
    assert.deepEqual(await deliver(env, inbox, message(id, incoming)), {
      acked: [id],
      retried: [],
    });
    assert.equal(aiCalls, beforeQueue);
    assert.equal(pending.length, 1);
    const reply = pending.shift()!;
    assert.equal(reply.delaySeconds, 3);
    assert.ok('kind' in reply.body && reply.body.kind === 'reply');
    assert.equal(reply.body.channel, channel);
    now += 3000;
    return reply.body;
  }

  const waReply = await inboundThenTakeReply(
    '/webhook/whatsapp',
    whatsappPayload('wamid.in-e2e', whatsappText),
    'whatsapp',
  );
  const igReply = await inboundThenTakeReply(
    '/webhook/instagram',
    instagramPayload('mid.in-e2e', instagramText),
    'instagram',
  );
  for (const [id, reply] of [
    ['reply-wa', waReply],
    ['reply-ig', igReply],
  ] as const) {
    assert.deepEqual(await deliver(env, inbox, message(id, reply)), { acked: [id], retried: [] });
    assert.deepEqual(await deliver(env, inbox, message(id, reply, 2)), {
      acked: [id],
      retried: [],
    });
  }
  assert.equal(aiCalls, 2);
  assert.deepEqual(sent, ['whatsapp', 'instagram']);
  assert.deepEqual(
    db.sqlite
      .prepare(
        "SELECT channel, external_message_id, body FROM messages WHERE direction = 'out' ORDER BY id",
      )
      .all()
      .map((row) => ({ ...row })),
    [
      { channel: 'whatsapp', external_message_id: 'wamid.out-e2e-1', body: replyText },
      { channel: 'instagram', external_message_id: 'mid.out-e2e-2', body: replyText },
    ],
  );

  const outbound = () =>
    db.sqlite
      .prepare("SELECT body FROM messages WHERE direction='out' ORDER BY id")
      .all()
      .map((row) => row.body);
  for (const [channel, route, id, payload] of [
    [
      'whatsapp',
      '/webhook',
      'wa-missing',
      whatsappPayload('wa-missing', { audioId: 'wa-missing-audio' }),
    ],
    [
      'whatsapp',
      '/webhook',
      'wa-empty',
      whatsappPayload('wa-empty', { audioId: 'wa-empty-audio' }),
    ],
    [
      'instagram',
      '/webhook/instagram',
      'ig-missing',
      instagramPayload('ig-missing', undefined, missingAudioUrl),
    ],
    [
      'instagram',
      '/webhook/instagram',
      'ig-empty',
      instagramPayload('ig-empty', undefined, audioUrl),
    ],
  ] as const) {
    const reply = await inboundThenTakeReply(route, payload, channel);
    assert.deepEqual(await deliver(env, inbox, message(id, reply)), { acked: [id], retried: [] });
    assert.equal(outbound().at(-1), audioNotice);
    assert.equal(
      db.sqlite
        .prepare('SELECT audio_unavailable FROM messages WHERE external_message_id=?')
        .get(id)?.audio_unavailable,
      1,
    );
  }
  assert.equal(transcriptions, 2);
  assert.equal(aiCalls, 2);

  await inboundThenTakeReply(
    '/webhook',
    whatsappPayload('wa-mixed-audio', { audioId: 'wa-missing-audio' }),
    'whatsapp',
  );
  const waMixed = await inboundThenTakeReply(
    '/webhook',
    whatsappPayload('wa-mixed-text', whatsappText),
    'whatsapp',
  );
  const igMixed = await inboundThenTakeReply(
    '/webhook/instagram',
    instagramPayload('ig-mixed', instagramText, missingAudioUrl),
    'instagram',
  );
  for (const [id, reply] of [
    ['wa-mixed', waMixed],
    ['ig-mixed', igMixed],
  ] as const) {
    assert.deepEqual(await deliver(env, inbox, message(id, reply)), { acked: [id], retried: [] });
    assert.equal(outbound().at(-1), replyText);
  }
  assert.equal(aiCalls, 4);

  const failedReply = await inboundThenTakeReply(
    '/webhook',
    whatsappPayload('wamid.failed', failureText),
    'whatsapp',
  );
  for (let attempt = 1; attempt <= 5; attempt++) {
    const result = await deliver(env, inbox, message('exhausted-reply', failedReply, attempt));
    assert.deepEqual(
      result,
      attempt === 5
        ? {
            acked: ['exhausted-reply'],
            retried: [],
          }
        : {
            acked: [],
            retried: [{ id: 'exhausted-reply', delaySeconds: 30 * attempt }],
          },
    );
    now += 30_000 * attempt;
  }
  assert.equal(outbound().at(-1), failureNotice);
  assert.deepEqual(await deliver(env, inbox, message('exhausted-reply', failedReply)), {
    acked: ['exhausted-reply'],
    retried: [],
  });
  assert.equal(outbound().filter((body) => body === failureNotice).length, 1);
  assert.equal(aiCalls, 9);
  const failedConversation = db.sqlite
    .prepare(
      'SELECT ai_paused,handoff_reason,reply_scheduled_for FROM conversations WHERE external_contact_id=?',
    )
    .get(whatsappContact);
  assert.deepEqual(
    { ...failedConversation },
    {
      ai_paused: 0,
      handoff_reason: null,
      reply_scheduled_for: null,
    },
  );
  const failedInbound = db.sqlite
    .prepare(
      "SELECT id,conversation_id,status FROM messages WHERE external_message_id='wamid.failed'",
    )
    .get();
  assert.equal(failedInbound?.status, 'answered');
  assert.equal(
    db.sqlite
      .prepare("SELECT status FROM plan_usage WHERE request_id=? AND metric='responses'")
      .get(`reply:${failedInbound?.conversation_id}:${failedInbound?.id}`)?.status,
    'released',
  );
  assert.equal(
    db.sqlite
      .prepare("SELECT count(*) AS n FROM tracking_events WHERE webhook_event='ai.handoff'")
      .get()?.n,
    0,
  );
  assert.deepEqual(await deliver(env, inboxDlq, message('exhausted-reply', failedReply)), {
    acked: ['exhausted-reply'],
    retried: [],
  });
  assert.deepEqual(
    { ...db.sqlite.prepare('SELECT channel, job_kind FROM queue_dead_letters').get() },
    { channel: 'whatsapp', job_kind: 'reply' },
  );

  const anotherContact = '5511990000002';
  const staleReply = await inboundThenTakeReply(
    '/webhook',
    whatsappPayload('wamid.stale', failureText, anotherContact),
    'whatsapp',
  );
  const sendsBeforeSupersession = sent.length;
  onModelFailure = async () => {
    await inboundThenTakeReply(
      '/webhook',
      whatsappPayload('wamid.newer', whatsappText, anotherContact),
      'whatsapp',
    );
  };
  assert.deepEqual(await deliver(env, inbox, message('stale-reply', staleReply, 5)), {
    acked: ['stale-reply'],
    retried: [],
  });
  assert.equal(sent.length, sendsBeforeSupersession);
  const newer = db.sqlite
    .prepare(`SELECT c.ai_paused,c.handoff_reason,c.reply_scheduled_for,m.status
    FROM conversations c JOIN messages m ON m.id=c.last_inbound_msg_id WHERE m.external_message_id='wamid.newer'`)
    .get();
  assert.equal(newer?.ai_paused, 0);
  assert.equal(newer?.handoff_reason, null);
  assert.ok(newer?.reply_scheduled_for);
  assert.equal(newer?.status, 'received');

  for (const index of [1, 2, 3]) {
    await inboundThenTakeReply(
      '/webhook',
      whatsappPayload(`img-${index}`, { imageId: `wa-photo-${index}` }, photoContact),
      'whatsapp',
    );
  }
  const photosReply = await inboundThenTakeReply(
    '/webhook',
    whatsappPayload('img-4', { imageId: 'wa-photo-4', caption: whatsappText }, photoContact),
    'whatsapp',
  );
  assert.deepEqual(await deliver(env, inbox, message('photos-wa', photosReply)), {
    acked: ['photos-wa'],
    retried: [],
  });
  assert.match(String(outbound().at(-1)), /3 de 4 fotos/);
  assert.deepEqual(await deliver(env, inbox, message('photos-wa', photosReply, 2)), {
    acked: ['photos-wa'],
    retried: [],
  });

  const igPhotos = await inboundThenTakeReply(
    '/webhook/instagram',
    instagramPayload('ig-photos', instagramText, undefined, [5, 6, 7]),
    'instagram',
  );
  assert.deepEqual(await deliver(env, inbox, message('photos-ig', igPhotos)), {
    acked: ['photos-ig'],
    retried: [],
  });
  assert.equal(outbound().at(-1), replyText);

  const tenant = (await getTenantById(env.DB, tenantId))!;
  assert.equal(await reservePlanUsage(env, tenant, 'images', 'existing-usage', 8), 'reserved');
  await finishPlanUsage(env, tenant.id, 'images', 'existing-usage');
  const igQuota = await inboundThenTakeReply(
    '/webhook/instagram',
    instagramPayload('ig-photos-quota', instagramText, undefined, [8, 9]),
    'instagram',
  );
  assert.deepEqual(await deliver(env, inbox, message('photos-quota', igQuota)), {
    acked: ['photos-quota'],
    retried: [],
  });
  assert.match(String(outbound().at(-1)), /1 de 2 fotos/);
  assert.deepEqual(
    modelImages,
    [[2, 3, 4], [5, 6, 7], [9]].map((group) =>
      group.map((number) => Buffer.from([number]).toString('base64')),
    ),
  );
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT count(*) AS n FROM plan_usage WHERE metric='images' AND status='completed' AND amount=1",
      )
      .get()?.n,
    7,
  );
  assert.deepEqual(db.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
});

test('DLQ deduplica, retenta gravação por mensagem, omite payload do admin e aplica retenção no cron', async (t) => {
  const { db, env } = setup();
  t.after(() => db.sqlite.close());
  const scheduledTime = Date.now();
  let now = scheduledTime;
  t.mock.method(Date, 'now', () => now);
  const secret = 'segredo-nao-persistido';
  const logs = t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  let failNextInsert = true;
  const originalPrepare = db.prepare.bind(db);
  t.mock.method(db, 'prepare', (sql: string) => {
    if (failNextInsert && sql.includes('INSERT INTO queue_dead_letters')) {
      failNextInsert = false;
      throw new Error(secret);
    }
    return originalPrepare(sql);
  });
  const importJob = message('import-job', { objectKey: secret });
  const inboxJob = message('inbox-job', { channel: 'instagram', text: secret, kind: 'reply' });
  assert.deepEqual(await deliver(env, inboxDlq, inboxJob, message('invalid', null)), {
    acked: ['invalid'],
    retried: [{ id: 'inbox-job', delaySeconds: 300 }],
  });
  assert.deepEqual(await deliver(env, inboxDlq, inboxJob, inboxJob), {
    acked: ['inbox-job', 'inbox-job'],
    retried: [],
  });
  now = scheduledTime - 3 * day;
  assert.deepEqual(await deliver(env, importDlq, importJob), {
    acked: ['import-job'],
    retried: [],
  });
  now = scheduledTime - 10 * day;
  await deliver(
    env,
    inboxDlq,
    message('within-retention', { channel: 'whatsapp', phoneNumberId: secret, text: secret }),
  );
  now = scheduledTime - 31 * day;
  await deliver(env, inboxDlq, message('expired', { channel: 'instagram', text: secret }));
  now = scheduledTime;
  assert.equal(
    logs.mock.calls.filter(
      (call) => JSON.parse(String(call.arguments[0])).event === 'QUEUE_DLQ_CAPTURED',
    ).length,
    5,
  );
  assert.ok(!JSON.stringify(logs.mock.calls.map((call) => call.arguments)).includes(secret));
  assert.ok(
    !JSON.stringify(db.sqlite.prepare('SELECT * FROM queue_dead_letters').all()).includes(secret),
  );

  db.sqlite.exec(`INSERT INTO tenants (id, slug, name, business_profile)
    VALUES ('qa', 'qa', 'QA', '{}');
    INSERT INTO users (id, tenant_id, slug, email, password_hash, name, role)
    VALUES (1, 'qa', 'qa-admin', 'admin@pazo.test', 'unused', 'Admin', 'superadmin'),
           (2, 'qa', 'qa-user', 'user@pazo.test', 'unused', 'Usuário', 'user')`);
  const adminOverview = async (role?: 'superadmin' | 'user') => {
    const token =
      role &&
      (await createSessionToken(
        {
          userId: role === 'superadmin' ? 1 : 2,
          tenantId: 'qa',
          email: role === 'superadmin' ? 'admin@pazo.test' : 'user@pazo.test',
          name: 'QA',
          role,
          sessionVersion: 1,
        },
        env.AUTH_SECRET,
      ));
    return worker.fetch(
      new Request('https://pazo.test/api/admin/overview', {
        headers: token ? { cookie: `auth_session=${token}` } : {},
      }),
      env,
    );
  };
  assert.equal((await adminOverview()).status, 401);
  assert.equal((await adminOverview('user')).status, 403);
  const response = await adminOverview('superadmin');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const content = await response.text();
  assert.ok(!content.includes(secret));
  const overview = JSON.parse(content);
  assert.equal(overview.stats.dlq_24h, 2);
  assert.equal(overview.stats.dlq_7d, 3);
  assert.deepEqual(
    overview.dead_letters.map(({ job_kind }: { job_kind: string }) => job_kind),
    ['reply', 'unknown', 'import', 'inbound'],
  );

  await worker.scheduled({ cron: '0 * * * *', scheduledTime } as ScheduledController, env);
  assert.equal(
    db.sqlite.prepare("SELECT 1 FROM queue_dead_letters WHERE message_id = 'expired'").get(),
    undefined,
  );
  assert.equal(
    db.sqlite.prepare('SELECT COUNT(*) AS total FROM queue_dead_letters').get()?.total,
    4,
  );
});

test('Rastreio ponta a ponta propaga o mesmo trace_id do webhook até a entrega da resposta', async (t) => {
  const { db, env, pending } = setup();
  t.after(() => db.sqlite.close());
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const tenantId = 'ws-trace';
  const phoneNumberId = '409001';
  const waToken = await encryptTenantTokenForEnv('wa-trace-token', env);
  db.sqlite
    .prepare(
      `INSERT INTO tenants (id, slug, name, business_profile, preset_id) VALUES (?, ?, 'Workspace Trace', '{}', 'consultive_leads')`,
    )
    .run(tenantId, tenantId);
  connectWhatsAppFixture(db.sqlite, tenantId, {
    phone: phoneNumberId,
    token: waToken,
    aiEnabled: true,
    health: 'connected',
    diagnosedAt: new Date(now).toISOString(),
  });
  const ruleId = await seedRule(
    env.DB,
    tenantId,
    { ...handoffRule, behavior: { response_delay_seconds: 2, custom_instructions: 'TRACE_RULE' } },
    'whatsapp',
  );
  db.sqlite.prepare('UPDATE tenants SET business_profile = ? WHERE id = ?').run(
    JSON.stringify({
      business_name: 'Workspace Trace',
      hours: 'Das 8h às 18h.',
    }),
    tenantId,
  );
  seedChannelSettingsFixture(db.sqlite, tenantId, 'whatsapp', { rule_id: ruleId });

  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    if (url.hostname === 'api.anthropic.com') {
      now += 15;
      return Response.json(claudeText('Resposta rastreada com sucesso.'));
    }
    now += 10;
    return Response.json({ messages: [{ id: 'wamid.out-trace-1' }] });
  });

  const infoLogs: Array<Record<string, unknown>> = [];
  t.mock.method(console, 'log', (raw: unknown) => {
    try {
      const parsed = JSON.parse(String(raw));
      if (parsed && typeof parsed === 'object') infoLogs.push(parsed as Record<string, unknown>);
    } catch {
      // ignora linhas não-JSON
    }
  });

  const payload = {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '409002',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { phone_number_id: phoneNumberId },
              contacts: [{ wa_id: '5511991112222', profile: { name: 'Cliente Trace' } }],
              messages: [
                {
                  id: 'wamid.in-trace-1',
                  from: '5511991112222',
                  timestamp: String(Math.floor(now / 1000)),
                  type: 'text',
                  text: { body: 'Quero testar o rastreio.' },
                },
              ],
            },
          },
        ],
      },
    ],
  };
  const body = JSON.stringify(payload);
  const signature = createHmac('sha256', env.META_APP_SECRETS).update(body).digest('hex');
  const webhookRes = await worker.fetch(
    new Request('https://pazo.test/webhook', {
      method: 'POST',
      headers: {
        'x-hub-signature-256': `sha256=${signature}`,
        'cf-ray': '7a6b5c4d3e2f-GRU',
      },
      body,
    }),
    env,
  );
  assert.equal(webhookRes.status, 200);
  assert.equal(pending.length, 1);

  const inboundJob = pending.shift()!.body;
  now += 5;
  assert.deepEqual(await deliver(env, inbox, message('trace-in', inboundJob)), {
    acked: ['trace-in'],
    retried: [],
  });
  assert.equal(pending.length, 1);

  const replyJob = pending.shift()!.body;
  now += 2500;
  assert.deepEqual(await deliver(env, inbox, message('trace-reply', replyJob)), {
    acked: ['trace-reply'],
    retried: [],
  });

  const findEvent = (name: string) => infoLogs.find((entry) => entry.event === name);
  const received = findEvent('WA_WEBHOOK_RECEIVED');
  const ingested = findEvent('CHANNEL_INBOUND_PROCESSED');
  const generated = findEvent('ATTENDANCE_REPLY_GENERATED');
  const firstReply = findEvent('ATTENDANCE_FIRST_REPLY');
  const delivered = findEvent('CHANNEL_REPLY_DELIVERED');

  assert.ok(received, 'WA_WEBHOOK_RECEIVED deveria ser registrado');
  assert.ok(ingested, 'CHANNEL_INBOUND_PROCESSED deveria ser registrado');
  assert.ok(generated, 'ATTENDANCE_REPLY_GENERATED deveria ser registrado');
  assert.ok(firstReply, 'ATTENDANCE_FIRST_REPLY deveria ser registrado');
  assert.ok(delivered, 'CHANNEL_REPLY_DELIVERED deveria ser registrado');

  const traceId = received.trace_id;
  assert.equal(typeof traceId, 'string');
  assert.match(String(traceId), /^[0-9a-f-]{36}$/i);
  assert.equal(received.request_id, '7a6b5c4d3e2f-GRU');
  for (const stage of [received, ingested, generated, firstReply, delivered]) {
    assert.equal(stage.trace_id, traceId, `trace_id divergente em ${String(stage.event)}`);
    assert.equal(
      typeof stage.duration_ms,
      'number',
      `duration_ms ausente em ${String(stage.event)}`,
    );
  }
});

for (const route of ['/webhook', '/webhook/whatsapp']) {
  test('WhatsApp valida desafio e assinatura em ' + route, async (t) => {
    const { db, env } = setup();
    t.after(() => db.sqlite.close());
    const url =
      'https://pazo.test' +
      route +
      '?hub.mode=subscribe&hub.verify_token=' +
      env.WA_VERIFY_TOKEN +
      '&hub.challenge=123';
    assert.equal(await (await worker.fetch(new Request(url), env)).text(), '123');
    const payload = { object: 'whatsapp_business_account', entry: [] };
    assert.equal((await signedWebhook(env, route, payload, 'wrong-secret')).status, 401);
    assert.equal((await signedWebhook(env, route, payload)).status, 200);
  });
}

test('capacidades e canal obrigatório na fila', async (t) => {
  const { db, env } = setup();
  t.after(() => db.sqlite.close());
  const { parseRequiredChannel, channelCapabilities } = await import(
    '../../src/channels/core/channel-registry'
  );
  for (const value of [undefined, null, '', 'sms']) {
    assert.throws(() => parseRequiredChannel(value));
    const result = await deliver(
      env,
      inbox,
      message('invalid', { channel: value, phoneNumberId: '123' }),
    );
    assert.equal(result.retried.length, 1);
  }
  for (const channel of ['whatsapp', 'instagram'] as const) {
    const caps = channelCapabilities(parseRequiredChannel(channel));
    assert.equal(caps.channel, channel);
    assert.equal(caps.supportsTemplatesOutside24h, channel === 'whatsapp');
    assert.equal(caps.supportsContactDirectory, channel === 'whatsapp');
    assert.equal(caps.supportsFollowupCadence, channel === 'whatsapp');
    assert.equal(caps.supportsVoiceOutbound, channel === 'whatsapp');
  }
});
