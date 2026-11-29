import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import { createSessionToken, encryptTenantTokenForEnv } from '../../src/account/auth';
import worker from '../../src/index';
import type { Env, QueueJob } from '../../src/shared/types';
import { MockD1Database } from '../helpers/d1-mock';
import { claudeText, seedRule, triageRule } from '../helpers/rule-fixtures';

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
  const tenantId = 'workspace-e2e';
  const phoneNumberId = '301001';
  const instagramId = '302001';
  const instagramContact = '302002';
  const whatsappContact = '5511990000001';
  const waToken = await encryptTenantTokenForEnv('wa-provider-token', env);
  const igToken = await encryptTenantTokenForEnv('ig-provider-token', env);
  db.sqlite
    .prepare(`INSERT INTO tenants (
    id, slug, name, phone_number_id, access_token_enc, whatsapp_ai_enabled,
    wa_health_status, whatsapp_diagnosed_at, bot_config
  ) VALUES (?, ?, 'Workspace E2E', ?, ?, 1, 'connected', datetime('now'), '{}')`)
    .run(tenantId, tenantId, phoneNumberId, waToken);
  db.sqlite
    .prepare(`INSERT INTO channel_accounts (
    tenant_id, channel, external_account_id, access_token_enc, connected_at, ai_enabled
  ) VALUES (?, 'instagram', ?, ?, ?, 1)`)
    .run(tenantId, instagramId, igToken, new Date(now - day).toISOString());
  const whatsappRule = await seedRule(
    env.DB,
    tenantId,
    {
      ...triageRule,
      behavior: { response_delay_seconds: 3, custom_instructions: 'REGRA_WHATSAPP_E2E' },
    },
    'whatsapp',
  );
  const instagramRule = await seedRule(
    env.DB,
    tenantId,
    {
      ...triageRule,
      behavior: { response_delay_seconds: 3, custom_instructions: 'REGRA_INSTAGRAM_E2E' },
    },
    'instagram',
  );
  db.sqlite.prepare('UPDATE tenants SET bot_config = ? WHERE id = ?').run(
    JSON.stringify({
      clinic_name: 'Workspace E2E',
      hours: 'Das 8h às 18h.',
      channels: { whatsapp: { rule_id: whatsappRule }, instagram: { rule_id: instagramRule } },
    }),
    tenantId,
  );

  let aiCalls = 0;
  const sent: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === 'api.anthropic.com') {
      aiCalls++;
      const { system, messages } = JSON.parse(String(init?.body));
      const inputText = JSON.stringify(messages);
      if (inputText.includes(failureText)) return new Response('{}', { status: 503 });
      const instagram = inputText.includes(instagramText);
      assert.ok(instagram || inputText.includes(whatsappText));
      assert.match(
        JSON.stringify(system),
        instagram ? /REGRA_INSTAGRAM_E2E/ : /REGRA_WHATSAPP_E2E/,
      );
      return Response.json(claudeText(replyText));
    }
    assert.equal(url.hostname, 'graph.facebook.com');
    const authorization = new Headers(init?.headers).get('authorization');
    if (url.pathname === `/v27.0/${instagramContact}`) {
      assert.equal(authorization, 'Bearer ig-provider-token');
      return Response.json({ name: 'Contato IG', username: 'contato.ig' });
    }
    assert.equal(init?.method, 'POST');
    const body = JSON.parse(String(init?.body));
    if (url.pathname === `/v26.0/${phoneNumberId}/messages`) {
      assert.equal(authorization, 'Bearer wa-provider-token');
      assert.equal(body.to, whatsappContact);
      assert.equal(body.text.body, replyText);
      sent.push('whatsapp');
      return Response.json({ messages: [{ id: 'wamid.out-e2e' }] });
    }
    assert.equal(url.pathname, `/v27.0/${instagramId}/messages`);
    assert.equal(authorization, 'Bearer ig-provider-token');
    assert.equal(body.recipient.id, instagramContact);
    assert.equal(body.message.text, replyText);
    sent.push('instagram');
    return Response.json({ recipient_id: instagramContact, message_id: 'mid.out-e2e' });
  });

  const whatsappPayload = (id: string, body: string) => ({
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
              contacts: [{ wa_id: whatsappContact, profile: { name: 'Contato WA' } }],
              messages: [
                {
                  id,
                  from: whatsappContact,
                  timestamp: String(Math.floor(now / 1000)),
                  type: 'text',
                  text: { body },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const instagramPayload = {
    object: 'instagram',
    entry: [
      {
        id: instagramId,
        messaging: [
          {
            sender: { id: instagramContact },
            recipient: { id: instagramId },
            timestamp: now,
            message: { mid: 'mid.in-e2e', text: instagramText },
          },
        ],
      },
    ],
  };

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
    '/webhook',
    whatsappPayload('wamid.in-e2e', whatsappText),
    'whatsapp',
  );
  const igReply = await inboundThenTakeReply('/webhook/instagram', instagramPayload, 'instagram');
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
      { channel: 'whatsapp', external_message_id: 'wamid.out-e2e', body: replyText },
      { channel: 'instagram', external_message_id: 'mid.out-e2e', body: replyText },
    ],
  );

  const failedReply = await inboundThenTakeReply(
    '/webhook',
    whatsappPayload('wamid.failed', failureText),
    'whatsapp',
  );
  for (let attempt = 1; attempt <= 5; attempt++) {
    const result = await deliver(env, inbox, message('exhausted-reply', failedReply, attempt));
    assert.deepEqual(result, {
      acked: [],
      retried: [{ id: 'exhausted-reply', delaySeconds: 30 * attempt }],
    });
    now += 30_000 * attempt;
  }
  assert.deepEqual(sent, ['whatsapp', 'instagram']);
  assert.deepEqual(await deliver(env, inboxDlq, message('exhausted-reply', failedReply)), {
    acked: ['exhausted-reply'],
    retried: [],
  });
  assert.deepEqual(
    { ...db.sqlite.prepare('SELECT channel, job_kind FROM queue_dead_letters').get() },
    { channel: 'whatsapp', job_kind: 'reply' },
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
    message('within-retention', { phoneNumberId: secret, text: secret }),
  );
  now = scheduledTime - 31 * day;
  await deliver(env, inboxDlq, message('expired', { channel: 'instagram', text: secret }));
  now = scheduledTime;
  assert.equal(
    logs.mock.calls.filter((call) => call.arguments[0] === '[QUEUE_DLQ_CAPTURED]').length,
    5,
  );
  assert.ok(!JSON.stringify(logs.mock.calls.map((call) => call.arguments)).includes(secret));
  assert.ok(
    !JSON.stringify(db.sqlite.prepare('SELECT * FROM queue_dead_letters').all()).includes(secret),
  );

  db.sqlite.exec(`INSERT INTO tenants (id, slug, name, phone_number_id, bot_config)
    VALUES ('qa', 'qa', 'QA', 'unconfigured:qa', '{}');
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
