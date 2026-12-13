import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import { createSessionToken, encryptTenantTokenForEnv } from '../../src/account/auth';
import {
  listConnectionSummaries,
  loadConnection,
  loadConversationConnection,
  resolveInboundConnection,
  sendBusinessNotice,
} from '../../src/channels';
import worker from '../../src/index';
import type { Env, QueueJob } from '../../src/shared/types';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';
import { MockD1Database } from '../helpers/d1-mock';
import { claudeText } from '../helpers/rule-fixtures';

const INBOX = 'pazo-inbox';

function createMemoryR2(): R2Bucket {
  const store = new Map<string, { body: Uint8Array; contentType: string }>();
  return {
    async put(key: string, value: ArrayBuffer | Uint8Array | string, options?: R2PutOptions) {
      const bytes =
        typeof value === 'string'
          ? new TextEncoder().encode(value)
          : value instanceof Uint8Array
            ? value
            : new Uint8Array(value);
      const httpMeta = options?.httpMetadata as { contentType?: string } | undefined;
      store.set(key, {
        body: bytes,
        contentType: httpMeta?.contentType ?? 'application/octet-stream',
      });
      return {} as R2Object;
    },
    async get(key: string) {
      const item = store.get(key);
      if (!item) return null;
      return {
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(item.body);
            controller.close();
          },
        }),
        size: item.body.byteLength,
        httpMetadata: { contentType: item.contentType },
        async arrayBuffer() {
          return item.body.buffer.slice(
            item.body.byteOffset,
            item.body.byteOffset + item.body.byteLength,
          );
        },
      } as unknown as R2ObjectBody;
    },
    async delete(keys: string | string[]) {
      for (const key of Array.isArray(keys) ? keys : [keys]) store.delete(key);
    },
  } as unknown as R2Bucket;
}

/** Banco local com o schema consolidado (múltiplas conexões liberadas no Lote 09). */
function setupMultiConnectionEnv() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const pending: { body: QueueJob; delaySeconds?: number }[] = [];
  const bucket = createMemoryR2();
  const env: Env = {
    DB: db as unknown as D1Database,
    INBOX: {
      async send(body: QueueJob, options?: { delaySeconds?: number }) {
        pending.push({ body, delaySeconds: options?.delaySeconds });
      },
      async sendBatch(batch: { body: QueueJob; delaySeconds?: number }[]) {
        pending.push(...batch);
      },
    } as unknown as Queue<QueueJob>,
    MEDIA_BUCKET: bucket,
    AUTH_SECRET: 'lote06-auth-secret',
    TOKEN_ENCRYPTION_KEY: 'lote06-token-enc-key',
    META_APP_SECRETS: 'lote06-meta-secret',
    WA_VERIFY_TOKEN: 'lote06-wa-verify',
    IG_VERIFY_TOKEN: 'lote06-ig-verify',
    ANTHROPIC_API_KEY: 'mock-anthropic-key',
    CLAUDE_MODEL: 'test-model',
    CLAUDE_EFFORT: 'low',
    GRAPH_VERSION: 'v26.0',
    APP_BASE_DOMAIN: 'pazo.test',
  };
  return { db, env, pending, bucket };
}

function signedWebhook(env: Env, route: string, payload: unknown) {
  const body = JSON.stringify(payload);
  const signature = createHmac('sha256', env.META_APP_SECRETS).update(body).digest('hex');
  return worker.fetch(
    new Request(`https://pazo.test${route}`, {
      method: 'POST',
      headers: { 'x-hub-signature-256': `sha256=${signature}` },
      body,
    }),
    env,
  );
}

async function deliver(env: Env, body: QueueJob, attempts = 1) {
  const acked: string[] = [];
  const retried: number[] = [];
  await worker.queue(
    {
      queue: INBOX,
      messages: [
        {
          id: 'job-1',
          body,
          attempts,
          ack: () => acked.push('job-1'),
          retry: ({ delaySeconds }: { delaySeconds: number }) => retried.push(delaySeconds),
        },
      ],
    } as unknown as MessageBatch<QueueJob>,
    env,
  );
  return { acked, retried };
}

async function seedTenantWithMultiAccounts(
  db: MockD1Database,
  env: Env,
  now: number,
  tenantId: string,
  ownerEmail: string,
  accounts: {
    wa1: { phone: string; waba: string; token: string; aiEnabled?: boolean };
    wa2: { phone: string; waba: string; token: string; aiEnabled?: boolean };
    ig1: { externalId: string; username: string; token: string; aiEnabled?: boolean };
    ig2: { externalId: string; username: string; token: string; aiEnabled?: boolean };
  },
) {
  db.sqlite
    .prepare(
      `INSERT INTO tenants (id, slug, name, business_profile, preset_id)
       VALUES (?, ?, ?, ?, 'link_sales')`,
    )
    .run(
      tenantId,
      tenantId,
      `Negócio ${tenantId}`,
      JSON.stringify({ business_name: `Bela ${tenantId}`, hours: 'Das 9h às 18h.' }),
    );
  const userId = Number(
    db.sqlite
      .prepare(
        `INSERT INTO users (tenant_id, email, password_hash, name, slug, plan_tier, subscription_ends_at)
         VALUES (?, ?, 'hash', ?, ?, 'pro', ?)`,
      )
      .run(
        tenantId,
        ownerEmail,
        `Dono ${tenantId}`,
        `u-${tenantId}`,
        new Date(now + 30 * 86_400_000).toISOString(),
      ).lastInsertRowid,
  );
  db.sqlite.prepare('UPDATE tenants SET owner_user_id = ? WHERE id = ?').run(userId, tenantId);
  seedCatalogFixture(db.sqlite, tenantId, [
    {
      id: 'curso-a',
      kind: 'digital',
      name: 'Curso Inicial',
      note: 'Curso completo online.',
      pricing: 'paid',
      price: '197',
      fulfillment: 'Acesso imediato por e-mail',
      checkout_url: 'https://example.test/curso-a',
    },
  ]);
  db.sqlite
    .prepare('INSERT INTO store_attendance(tenant_id, featured_products_json) VALUES (?, ?)')
    .run(tenantId, JSON.stringify([{ id: 'curso-a' }]));
  db.sqlite
    .prepare('INSERT INTO attendance_settings(tenant_id, behavior_json) VALUES (?, ?)')
    .run(tenantId, JSON.stringify({ response_delay_seconds: 0, split_messages: true }));

  const connectedAt = new Date(now - 60_000).toISOString();
  const insertWa = async (cfg: {
    phone: string;
    waba: string;
    token: string;
    aiEnabled?: boolean;
  }) => {
    const enc = await encryptTenantTokenForEnv(cfg.token, env);
    const accountId = Number(
      db.sqlite
        .prepare(
          `INSERT INTO channel_accounts (
            tenant_id, channel, external_account_id, access_token_enc, waba_id,
            status, health_status, connected_at, diagnosed_at, connection_version,
            ai_enabled, ai_version, metadata_json
          ) VALUES (?, 'whatsapp', ?, ?, ?, 'connected', 'connected', ?, ?, 1, ?, 1, ?)`,
        )
        .run(
          tenantId,
          cfg.phone,
          enc,
          cfg.waba,
          connectedAt,
          connectedAt,
          cfg.aiEnabled === false ? 0 : 1,
          JSON.stringify({
            display_phone: `+55 11 ${cfg.phone}`,
            verified_name: `WA ${cfg.phone}`,
          }),
        ).lastInsertRowid,
    );
    db.sqlite
      .prepare(
        "INSERT OR IGNORE INTO attendance_bindings(tenant_id,channel_account_id,attendance_id) VALUES(?,?,'default')",
      )
      .run(tenantId, accountId);
    return accountId;
  };
  const insertIg = async (cfg: {
    externalId: string;
    username: string;
    token: string;
    aiEnabled?: boolean;
  }) => {
    const enc = await encryptTenantTokenForEnv(cfg.token, env);
    return Number(
      db.sqlite
        .prepare(
          `INSERT INTO channel_accounts (
            tenant_id, channel, external_account_id, access_token_enc,
            username, display_name, status, connected_at, connection_version,
            ai_enabled, ai_version
          ) VALUES (?, 'instagram', ?, ?, ?, ?, 'connected', ?, 1, ?, 1)`,
        )
        .run(
          tenantId,
          cfg.externalId,
          enc,
          cfg.username,
          `Perfil ${cfg.username}`,
          connectedAt,
          cfg.aiEnabled === false ? 0 : 1,
        ).lastInsertRowid,
    );
  };

  const wa1Id = await insertWa(accounts.wa1);
  const wa2Id = await insertWa(accounts.wa2);
  const ig1Id = await insertIg(accounts.ig1);
  const ig2Id = await insertIg(accounts.ig2);
  const token = await createSessionToken(
    {
      userId,
      email: ownerEmail,
      tenantId,
      name: `Dono ${tenantId}`,
      role: 'user',
      sessionVersion: 1,
    },
    env.AUTH_SECRET!,
  );
  return { userId, cookie: `auth_session=${token}`, wa1Id, wa2Id, ig1Id, ig2Id };
}

test('T17: lote com 2 WhatsApps e 2 Instagrams, mesmo contato e mesmo ID externo gera 4 conversas isoladas, sem colisão nem vazamento', async (t) => {
  const { db, env, pending } = setupMultiConnectionEnv();
  t.after(() => db.sqlite.close());
  const now = Date.UTC(2026, 6, 15, 14, 0, 0);
  t.mock.method(Date, 'now', () => now);

  const tenantA = await seedTenantWithMultiAccounts(db, env, now, 'bela-a', 'a@bela.test', {
    wa1: { phone: 'wa-1101', waba: '100001', token: 'tok-wa-1101', aiEnabled: false },
    wa2: { phone: 'wa-1102', waba: '100001', token: 'tok-wa-1102', aiEnabled: false },
    ig1: {
      externalId: '2101001',
      username: 'bela_formacao',
      token: 'tok-ig-2101',
      aiEnabled: false,
    },
    ig2: {
      externalId: '2102002',
      username: 'bela_avancado',
      token: 'tok-ig-2102',
      aiEnabled: false,
    },
  });
  await seedTenantWithMultiAccounts(db, env, now, 'bela-b', 'b@bela.test', {
    wa1: { phone: 'wa-9901', waba: '200001', token: 'tok-wa-9901', aiEnabled: false },
    wa2: { phone: 'wa-9902', waba: '200001', token: 'tok-wa-9902', aiEnabled: false },
    ig1: { externalId: '9901001', username: 'outro_1', token: 'tok-ig-9901', aiEnabled: false },
    ig2: { externalId: '9902002', username: 'outro_2', token: 'tok-ig-9902', aiEnabled: false },
  });

  t.mock.method(globalThis, 'fetch', async () => {
    return new Response(JSON.stringify({ name: 'Cliente Comum', username: 'cliente' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });

  // Lote WhatsApp com os dois números (mesmo contato, mesmo wamid) + evento com WABA errada + número desconhecido
  const waBatch = {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '100001',
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: 'wa-1101' },
              contacts: [{ wa_id: '5511988887777', profile: { name: 'Cliente Comum' } }],
              messages: [
                {
                  id: 'wamid.shared-01',
                  from: '5511988887777',
                  timestamp: String(Math.floor(now / 1000)),
                  type: 'text',
                  text: { body: 'Oi no 1101' },
                },
              ],
            },
          },
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: 'wa-1102' },
              contacts: [{ wa_id: '5511988887777', profile: { name: 'Cliente Comum' } }],
              messages: [
                {
                  id: 'wamid.shared-01',
                  from: '5511988887777',
                  timestamp: String(Math.floor(now / 1000)),
                  type: 'text',
                  text: { body: 'Oi no 1102' },
                },
              ],
            },
          },
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: 'wa-desconhecido' },
              contacts: [{ wa_id: '5511988887777', profile: { name: 'Estranho' } }],
              messages: [
                {
                  id: 'wamid.unknown-01',
                  from: '5511988887777',
                  timestamp: String(Math.floor(now / 1000)),
                  type: 'text',
                  text: { body: 'Não pode entrar em nenhum negócio' },
                },
              ],
            },
          },
        ],
      },
      {
        // WABA errada para wa-1101 não pode ser aceita nem redirecionada
        id: '999999',
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: 'wa-1101' },
              contacts: [{ wa_id: '5511988887777', profile: { name: 'Cliente' } }],
              messages: [
                {
                  id: 'wamid.wrong-waba',
                  from: '5511988887777',
                  timestamp: String(Math.floor(now / 1000)),
                  type: 'text',
                  text: { body: 'WABA inválida' },
                },
              ],
            },
          },
        ],
      },
    ],
  };

  assert.equal((await signedWebhook(env, '/webhook', waBatch)).status, 200);
  // Só os 2 eventos válidos de wa-1101 e wa-1102 foram enfileirados (desconhecido e WABA errada barrados!)
  assert.equal(pending.length, 2);
  assert.deepEqual(
    pending.map((item) =>
      'channelAccountId' in item.body ? [item.body.tenantId, item.body.channelAccountId] : null,
    ),
    [
      ['bela-a', tenantA.wa1Id],
      ['bela-a', tenantA.wa2Id],
    ],
  );

  // Lote Instagram com os dois perfis (mesmo contato, mesmo mid) + perfil desconhecido
  const igBatch = {
    object: 'instagram',
    entry: [
      {
        id: '2101001',
        messaging: [
          {
            sender: { id: '770011' },
            recipient: { id: '2101001' },
            timestamp: now,
            message: { mid: 'mid.shared-01', text: 'DM no perfil 1' },
          },
        ],
      },
      {
        id: '2102002',
        messaging: [
          {
            sender: { id: '770011' },
            recipient: { id: '2102002' },
            timestamp: now,
            message: { mid: 'mid.shared-01', text: 'DM no perfil 2' },
          },
        ],
      },
      {
        id: '8888888',
        messaging: [
          {
            sender: { id: '770011' },
            recipient: { id: '8888888' },
            timestamp: now,
            message: { mid: 'mid.unknown-01', text: 'Conta desconhecida' },
          },
        ],
      },
    ],
  };
  assert.equal((await signedWebhook(env, '/webhook/instagram', igBatch)).status, 200);
  assert.equal(pending.length, 4);

  // Processar todos os 4 jobs
  for (const job of pending.splice(0)) {
    const res = await deliver(env, job.body);
    assert.deepEqual(res, { acked: ['job-1'], retried: [] });
  }

  // Repetir os mesmos webhooks: não pode duplicar mensagens nem criar conversas novas
  assert.equal((await signedWebhook(env, '/webhook', waBatch)).status, 200);
  assert.equal((await signedWebhook(env, '/webhook/instagram', igBatch)).status, 200);
  for (const job of pending.splice(0)) {
    await deliver(env, job.body);
  }

  // Conferir 4 conversas independentes em bela-a e 0 em bela-b
  const convsA = db.sqlite
    .prepare(
      'SELECT id, channel, channel_account_id, external_contact_id FROM conversations WHERE tenant_id=? ORDER BY channel, channel_account_id',
    )
    .all('bela-a') as Array<{
    id: string;
    channel: string;
    channel_account_id: number;
    external_contact_id: string;
  }>;
  assert.equal(convsA.length, 4);
  assert.deepEqual(
    convsA.map((c) => [c.channel, c.channel_account_id]),
    [
      ['instagram', tenantA.ig1Id],
      ['instagram', tenantA.ig2Id],
      ['whatsapp', tenantA.wa1Id],
      ['whatsapp', tenantA.wa2Id],
    ],
  );
  const convsB = db.sqlite
    .prepare('SELECT COUNT(*) AS n FROM conversations WHERE tenant_id=?')
    .get('bela-b') as { n: number };
  assert.equal(convsB.n, 0);

  // Conferir exatamente 4 mensagens (sem colisão entre contas e sem duplicidade na mesma conta)
  const msgsA = db.sqlite
    .prepare(
      'SELECT channel, channel_account_id, external_message_id, wa_message_id, body FROM messages WHERE tenant_id=? ORDER BY channel, channel_account_id',
    )
    .all('bela-a') as Array<{
    channel: string;
    channel_account_id: number;
    external_message_id: string;
    wa_message_id: string | null;
    body: string;
  }>;
  assert.equal(msgsA.length, 4);
  assert.deepEqual(
    msgsA.map((m) => [m.channel, m.channel_account_id, m.external_message_id, m.body]),
    [
      ['instagram', tenantA.ig1Id, 'mid.shared-01', 'DM no perfil 1'],
      ['instagram', tenantA.ig2Id, 'mid.shared-01', 'DM no perfil 2'],
      ['whatsapp', tenantA.wa1Id, 'wamid.shared-01', 'Oi no 1101'],
      ['whatsapp', tenantA.wa2Id, 'wamid.shared-01', 'Oi no 1102'],
    ],
  );

  // Echo no perfil IG 1 e mensagem apagada no perfil IG 2 afetam SOMENTE a conversa exata
  const echoAndUnsent = {
    object: 'instagram',
    entry: [
      {
        id: '2101001',
        messaging: [
          {
            sender: { id: '2101001' },
            recipient: { id: '770011' },
            timestamp: now + 5_000,
            message: {
              mid: 'mid.echo-1',
              text: 'Resposta humana pelo app no perfil 1',
              is_echo: true,
            },
          },
        ],
      },
      {
        id: '2102002',
        messaging: [
          {
            sender: { id: '770011' },
            recipient: { id: '2102002' },
            timestamp: now + 6_000,
            message: { mid: 'mid.shared-01', is_deleted: true },
          },
        ],
      },
    ],
  };
  assert.equal((await signedWebhook(env, '/webhook/instagram', echoAndUnsent)).status, 200);
  assert.equal(pending.length, 2);
  for (const job of pending.splice(0)) {
    await deliver(env, job.body);
  }

  const ig1Bodies = db.sqlite
    .prepare(
      'SELECT direction, body FROM messages WHERE tenant_id=? AND channel_account_id=? ORDER BY id',
    )
    .all('bela-a', tenantA.ig1Id)
    .map((r) => ({ ...r }));
  assert.deepEqual(ig1Bodies, [
    { direction: 'in', body: 'DM no perfil 1' },
    { direction: 'out', body: 'Resposta humana pelo app no perfil 1' },
  ]);

  const ig2Bodies = db.sqlite
    .prepare(
      'SELECT direction, body FROM messages WHERE tenant_id=? AND channel_account_id=? ORDER BY id',
    )
    .all('bela-a', tenantA.ig2Id)
    .map((r) => ({ ...r }));
  assert.deepEqual(ig2Bodies, [{ direction: 'in', body: '[Mensagem apagada pelo cliente]' }]);
});

test('T18: pausa, desconexão e reconexão entre entrada, partes da resposta e repetição nunca trocam de conta nem duplicam consumo', async (t) => {
  const { db, env, pending } = setupMultiConnectionEnv();
  t.after(() => db.sqlite.close());
  const now = Date.UTC(2026, 6, 15, 15, 0, 0);
  t.mock.method(Date, 'now', () => now);

  const tenantA = await seedTenantWithMultiAccounts(db, env, now, 'bela-18', 't18@bela.test', {
    wa1: { phone: 'wa-1101', waba: 'waba-1', token: 'tok-wa-1101', aiEnabled: true },
    wa2: { phone: 'wa-1102', waba: 'waba-1', token: 'tok-wa-1102', aiEnabled: false },
    ig1: { externalId: 'ig-2101', username: 'bela_1', token: 'tok-ig-2101', aiEnabled: true },
    ig2: { externalId: 'ig-2102', username: 'bela_2', token: 'tok-ig-2102', aiEnabled: true },
  });

  // 1) Conta 1102 pausada: recebe mensagem no histórico, mas NÃO agenda nem envia resposta
  const sentCalls: Array<{ phone: string; token: string; text: string }> = [];
  let aiCallCount = 0;
  let disconnectAfterPart0 = false;

  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('api.anthropic.com')) {
      aiCallCount++;
      // Duas partes separadas por linha dupla
      return new Response(
        JSON.stringify(
          claudeText(
            'Primeira parte da resposta sobre o Curso Inicial com detalhes completos de acesso.\n\nSegunda parte que só pode sair se a conexão continuar na mesma versão.',
          ),
        ),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (url.includes('graph.facebook.com') && url.endsWith('/messages')) {
      const phone = url.split('/').slice(-2)[0]!;
      const auth = new Headers(init?.headers).get('authorization') ?? '';
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { text?: { body?: string } };
      sentCalls.push({ phone, token: auth, text: parsed.text?.body ?? '' });
      if (disconnectAfterPart0) {
        // Simula desconexão e reconexão (bump connection_version 1 -> 2) entre parte 0 e parte 1!
        disconnectAfterPart0 = false;
        db.sqlite
          .prepare(
            'UPDATE channel_accounts SET connection_version = connection_version + 1 WHERE id = ?',
          )
          .run(tenantA.wa1Id);
      }
      return new Response(JSON.stringify({ messages: [{ id: `wamid.out.${sentCalls.length}` }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 200 });
  });

  // Mensagem para 1102 (IA pausada) -> histórico salvo, zero envios
  assert.equal(
    (
      await signedWebhook(env, '/webhook', {
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba-1',
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: 'wa-1102' },
                  contacts: [{ wa_id: '5511977770001', profile: { name: 'Ana' } }],
                  messages: [
                    {
                      id: 'wamid.paused-1',
                      from: '5511977770001',
                      timestamp: String(Math.floor(now / 1000)),
                      type: 'text',
                      text: { body: 'Oi com IA pausada' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
    ).status,
    200,
  );
  assert.equal(pending.length, 1);
  await deliver(env, pending.shift()!.body);
  assert.equal(sentCalls.length, 0);
  const pausedRow = db.sqlite
    .prepare(
      "SELECT body, status FROM messages WHERE tenant_id=? AND external_message_id='wamid.paused-1'",
    )
    .get('bela-18') as { body: string; status: string };
  assert.deepEqual({ ...pausedRow }, { body: 'Oi com IA pausada', status: 'answered' });

  // 2) Mensagem para 1101 (IA ligada): desconexão/reconexão entre parte 0 e parte 1 interrompe parte 1!
  disconnectAfterPart0 = true;
  assert.equal(
    (
      await signedWebhook(env, '/webhook', {
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba-1',
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: 'wa-1101' },
                  contacts: [{ wa_id: '5511977770002', profile: { name: 'Bia' } }],
                  messages: [
                    {
                      id: 'wamid.multipart-1',
                      from: '5511977770002',
                      timestamp: String(Math.floor(now / 1000)),
                      type: 'text',
                      text: { body: 'Quero saber sobre o curso' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
    ).status,
    200,
  );
  assert.equal(pending.length, 1);
  const jobMultipart = pending.shift()!.body;
  await deliver(env, jobMultipart);
  // Só a parte 0 foi enviada pelo número 1101 com o token do 1101; parte 1 foi bloqueada pela mudança de versão!
  assert.equal(sentCalls.length, 1);
  assert.equal(sentCalls[0]!.phone, 'wa-1101');
  assert.equal(sentCalls[0]!.token, 'Bearer tok-wa-1101');
  assert.equal(aiCallCount, 1);

  // Repetição da entrega do mesmo job antigo NÃO reenvia parte 0 nem envia parte 1 nem consome outra cota!
  await deliver(env, jobMultipart, 2);
  assert.equal(sentCalls.length, 1);
  const usageRows = db.sqlite
    .prepare("SELECT metric, status FROM plan_usage WHERE tenant_id=? AND metric='responses'")
    .all('bela-18') as Array<{ metric: string; status: string }>;
  assert.equal(usageRows.length, 1);
  assert.equal(usageRows[0]!.status, 'completed');

  // 3) Job antigo enfileirado antes da desconexão (connectionVersion=2) não grava nem envia após reconexão (version=3)
  assert.equal(
    (
      await signedWebhook(env, '/webhook', {
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba-1',
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: 'wa-1101' },
                  contacts: [{ wa_id: '5511977770003', profile: { name: 'Carla' } }],
                  messages: [
                    {
                      id: 'wamid.stale-before-reconnect',
                      from: '5511977770003',
                      timestamp: String(Math.floor(now / 1000)),
                      type: 'text',
                      text: { body: 'Mensagem de versão obsoleta' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
    ).status,
    200,
  );
  const staleJob = pending.shift()!.body;
  // Desconecta e reconecta 1101 (version 2 -> 3) antes do consumidor processar
  db.sqlite
    .prepare('UPDATE channel_accounts SET connection_version = connection_version + 1 WHERE id = ?')
    .run(tenantA.wa1Id);
  await deliver(env, staleJob);
  assert.equal(sentCalls.length, 1);
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT COUNT(*) AS n FROM messages WHERE external_message_id='wamid.stale-before-reconnect'",
      )
      .get()!.n,
    0,
  );
  // Histórico já recebido anteriormente permanece intacto sob a mesma identidade!
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT COUNT(*) AS n FROM messages WHERE tenant_id=? AND external_message_id='wamid.multipart-1'",
      )
      .get('bela-18')!.n,
    1,
  );
});

test('T19: mistura de IDs entre contas/negócios falha fechado sem revelar dados; envio humano respeita pausa, janela e remetente da conversa', async (t) => {
  const { db, env, bucket } = setupMultiConnectionEnv();
  t.after(() => db.sqlite.close());
  const now = Date.UTC(2026, 6, 15, 16, 0, 0);
  t.mock.method(Date, 'now', () => now);

  const tenantA = await seedTenantWithMultiAccounts(db, env, now, 'bela-19a', 'a19@bela.test', {
    wa1: { phone: 'wa-1101', waba: 'waba-1', token: 'tok-wa-1101', aiEnabled: false },
    wa2: { phone: 'wa-1102', waba: 'waba-1', token: 'tok-wa-1102', aiEnabled: true },
    ig1: { externalId: 'ig-2101', username: 'bela_ig1', token: 'tok-ig-2101', aiEnabled: false },
    ig2: { externalId: 'ig-2102', username: 'bela_ig2', token: 'tok-ig-2102', aiEnabled: true },
  });
  const tenantB = await seedTenantWithMultiAccounts(db, env, now, 'bela-19b', 'b19@bela.test', {
    wa1: { phone: 'wa-9101', waba: 'waba-b', token: 'tok-wa-9101', aiEnabled: true },
    wa2: { phone: 'wa-9102', waba: 'waba-b', token: 'tok-wa-9102', aiEnabled: true },
    ig1: { externalId: 'ig-9101', username: 'outro_ig1', token: 'tok-ig-9101', aiEnabled: true },
    ig2: { externalId: 'ig-9102', username: 'outro_ig2', token: 'tok-ig-9102', aiEnabled: true },
  });

  // Criar conversas e mídias em wa2 de A e ig1 de A (IA pausada em ambas para envio humano)
  const convWa2 = 'conv-wa2-a';
  const convIg1 = 'conv-ig1-a';
  db.sqlite
    .prepare(
      `INSERT INTO conversations (id, tenant_id, channel, channel_account_id, external_contact_id, ai_paused, last_inbound_at)
       VALUES (?, 'bela-19a', 'whatsapp', ?, '5511966660002', 1, ?)`,
    )
    .run(convWa2, tenantA.wa2Id, new Date(now - 60_000).toISOString());
  db.sqlite
    .prepare(
      `INSERT INTO conversations (id, tenant_id, channel, channel_account_id, external_contact_id, ai_paused, last_inbound_at)
       VALUES (?, 'bela-19a', 'instagram', ?, 'ig-user-55', 1, ?)`,
    )
    .run(convIg1, tenantA.ig1Id, new Date(now - 60_000).toISOString());

  await bucket.put('tenants/bela-19a/2026-07/secret.jpg', new Uint8Array([255, 216, 255, 0]), {
    httpMetadata: { contentType: 'image/jpeg' },
  });
  const waMsgId = Number(
    db.sqlite
      .prepare(
        `INSERT INTO messages (tenant_id, channel, channel_account_id, conversation_id, external_contact_id, direction, external_message_id, wa_message_id, body, media_key, media_mime, media_type, media_prepared)
         VALUES ('bela-19a', 'whatsapp', ?, ?, '5511966660002', 'in', 'wamid.media-1', 'wamid.media-1', 'Foto', 'tenants/bela-19a/2026-07/secret.jpg', 'image/jpeg', 'image', 1)`,
      )
      .run(tenantA.wa2Id, convWa2).lastInsertRowid,
  );
  const igMsgId = Number(
    db.sqlite
      .prepare(
        `INSERT INTO messages (tenant_id, channel, channel_account_id, conversation_id, external_contact_id, direction, external_message_id, body, provider_received_at, media_prepared)
         VALUES ('bela-19a', 'instagram', ?, ?, 'ig-user-55', 'in', 'mid.ig-media-1', 'DM com anexo', ?, 1)`,
      )
      .run(tenantA.ig1Id, convIg1, new Date(now - 60_000).toISOString()).lastInsertRowid,
  );
  db.sqlite
    .prepare(
      `INSERT INTO message_attachments (message_id, position, media_key, media_mime, media_type)
       VALUES (?, 0, 'tenants/bela-19a/2026-07/secret.jpg', 'image/jpeg', 'image')`,
    )
    .run(igMsgId);

  // 1) Resolvedores rejeitam qualquer mistura de tenantId, channelAccountId, channel ou version
  assert.equal(
    await loadConnection(env.DB, {
      tenantId: 'bela-19b',
      channelAccountId: tenantA.wa2Id,
      channel: 'whatsapp',
    }),
    null,
  );
  assert.equal(
    await loadConnection(env.DB, {
      tenantId: 'bela-19a',
      channelAccountId: tenantA.wa2Id,
      channel: 'instagram',
    }),
    null,
  );
  assert.equal(
    await loadConversationConnection(env.DB, {
      tenantId: 'bela-19a',
      conversationId: convWa2,
      expectedAccountId: tenantA.wa1Id, // conta errada do mesmo negócio!
    }),
    null,
  );
  assert.equal(
    await resolveInboundConnection(env.DB, {
      channel: 'whatsapp',
      externalAccountId: 'wa-1102',
      wabaId: 'waba-errada',
    }),
    null,
  );

  // 2) listConnectionSummaries nunca vaza segredos e omite detalhes administrativos para operador
  const operatorList = await listConnectionSummaries(env.DB, 'bela-19a', { canManage: false });
  assert.equal(operatorList.length, 4);
  for (const item of operatorList) {
    assert.equal('access_token_enc' in item, false);
    assert.equal('registration_pin_enc' in item, false);
    assert.equal(item.wabaId, undefined);
    assert.equal(item.connectionMode, undefined);
    assert.equal(item.diagnosedAt, undefined);
  }
  const managerList = await listConnectionSummaries(env.DB, 'bela-19a', {
    channel: 'whatsapp',
    canManage: true,
  });
  assert.equal(managerList.length, 2);
  assert.equal(managerList[0]!.wabaId, 'waba-1');

  // 3) Mídia nega acesso cruzado de negócio, conversa errada ou conta errada sem vazar dados
  const fetchApi = (pathname: string, cookie: string, init?: RequestInit) =>
    worker.fetch(
      new Request(`https://pazo.test${pathname}`, {
        ...init,
        headers: {
          cookie,
          'sec-fetch-site': 'same-origin',
          'x-requested-with': 'XMLHttpRequest',
          ...(init?.headers ?? {}),
        },
      }),
      env,
    );
  assert.equal((await fetchApi(`/api/media?msg_id=${waMsgId}`, tenantA.cookie)).status, 200);
  assert.equal((await fetchApi(`/api/media?msg_id=${waMsgId}`, tenantB.cookie)).status, 404);
  assert.equal(
    (
      await fetchApi(
        `/api/media?msg_id=${waMsgId}&channel_account_id=${tenantA.wa1Id}`,
        tenantA.cookie,
      )
    ).status,
    404,
  );
  assert.equal(
    (await fetchApi(`/api/media?msg_id=${waMsgId}&conversation_id=${convIg1}`, tenantA.cookie))
      .status,
    404,
  );
  assert.equal(
    (
      await fetchApi(
        `/api/media?msg_id=${igMsgId}&attachment=0&channel_account_id=${tenantA.ig2Id}`,
        tenantA.cookie,
      )
    ).status,
    404,
  );
  assert.equal(
    (await fetchApi(`/api/media?msg_id=${igMsgId}&attachment=0`, tenantB.cookie)).status,
    404,
  );

  // 4) Envio manual em conversa com IA pausada usa o remetente EXATO da conversa (wa-1102, não wa-1101!)
  const sentTargets: Array<{ url: string; auth: string }> = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const auth = new Headers(init?.headers).get('authorization') ?? '';
    sentTargets.push({ url, auth });
    if (url.includes('/wa-1102/messages')) {
      return new Response(
        JSON.stringify({ messages: [{ id: `wamid.human-1102-${sentTargets.length}` }] }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      );
    }
    if (url.includes('/ig-2101/messages') || url.includes('graph.instagram.com')) {
      return new Response(JSON.stringify({ message_id: 'mid.human-ig1' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 200 });
  });

  // Negócio B tentando enviar na conversa de A -> 404 e zero envios
  const crossSend = await fetchApi(
    `/api/channels/whatsapp/conversations/${convWa2}/send`,
    tenantB.cookie,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://pazo.test' },
      body: JSON.stringify({ text: 'Tentativa cruzada' }),
    },
  );
  assert.equal(crossSend.status, 404);
  assert.equal(sentTargets.length, 0);

  // Negócio A enviando manualmente na conversa do wa-1102 (IA pausada) -> envia EXATAMENTE por wa-1102!
  const waManual = await fetchApi(
    `/api/channels/whatsapp/conversations/${convWa2}/send`,
    tenantA.cookie,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://pazo.test' },
      body: JSON.stringify({ text: 'Atendimento humano no 1102' }),
    },
  );
  assert.equal(waManual.status, 200);
  assert.equal(sentTargets.length, 1);
  assert.match(sentTargets[0]!.url, /\/wa-1102\/messages$/);
  assert.equal(sentTargets[0]!.auth, 'Bearer tok-wa-1102');

  // Aviso do negócio (sendBusinessNotice) para conversa de A também envia por wa-1102 e rejeita tenant errado
  const wrongNotice = await sendBusinessNotice(env, 'bela-19b', convWa2, 'Aviso cruzado', now);
  assert.deepEqual(wrongNotice, { sent: false, reason: 'not_connected' });
  const okNotice = await sendBusinessNotice(env, 'bela-19a', convWa2, 'Seu pedido saiu!', now);
  assert.deepEqual(okNotice, { sent: true });
  assert.equal(sentTargets.length, 2);
  assert.match(sentTargets[1]!.url, /\/wa-1102\/messages$/);

  // Instagram manual respeita janela de 24h: dentro da janela envia por ig-2101; fora da janela recusa!
  const igManualOk = await fetchApi(
    `/api/channels/instagram/conversations/${convIg1}/send`,
    tenantA.cookie,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://pazo.test' },
      body: JSON.stringify({ text: 'Oi no IG 1 com IA pausada' }),
    },
  );
  assert.equal(igManualOk.status, 200);
  assert.equal(sentTargets.length, 3);
  assert.equal(sentTargets[2]!.auth, 'Bearer tok-ig-2101');

  // Expirar janela de 24h no Instagram -> recusa sem chamar Graph
  db.sqlite
    .prepare('UPDATE messages SET provider_received_at = ? WHERE id = ?')
    .run(new Date(now - 25 * 3_600_000).toISOString(), igMsgId);
  const igExpired = await fetchApi(
    `/api/channels/instagram/conversations/${convIg1}/send`,
    tenantA.cookie,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://pazo.test' },
      body: JSON.stringify({ text: 'Fora da janela' }),
    },
  );
  assert.equal(igExpired.status, 409);
  assert.equal(sentTargets.length, 3);
});
