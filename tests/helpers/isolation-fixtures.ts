import { createHmac } from 'node:crypto';
import { createSessionToken, encryptTenantTokenForEnv } from '../../src/account/auth';
import worker from '../../src/index';
import type { Env, QueueJob } from '../../src/shared/types';
import { seedCatalogFixture } from './catalog-fixtures';
import type { MockD1Database } from './d1-mock';
import { connectInstagramFixture, seedBusiness, testDb } from './fixtures';

export const INBOX = 'pazo-inbox';

export function createMemoryR2(): R2Bucket {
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

/** Banco local com o schema consolidado. */
export function setupMultiConnectionEnv() {
  const db = testDb();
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
    AUTH_SECRET: 'isolation-auth-secret',
    TOKEN_ENCRYPTION_KEY: 'isolation-token-enc-key',
    META_APP_SECRETS: 'isolation-meta-secret',
    WA_VERIFY_TOKEN: 'isolation-wa-verify',
    IG_VERIFY_TOKEN: 'isolation-ig-verify',
    ANTHROPIC_API_KEY: 'mock-anthropic-key',
    CLAUDE_MODEL: 'test-model',
    CLAUDE_EFFORT: 'low',
    GRAPH_VERSION: 'v26.0',
    APP_BASE_DOMAIN: 'pazo.test',
  };
  return { db, env, pending, bucket };
}

export function signedWebhook(env: Env, route: string, payload: unknown) {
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

export async function deliver(env: Env, body: QueueJob, attempts = 1) {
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

export async function seedTenantWithMultiAccounts(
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
  const userId = seedBusiness(db.sqlite, {
    id: tenantId,
    name: `Negócio ${tenantId}`,
    preset: 'link_sales',
    profile: { business_name: `Bela ${tenantId}`, hours: 'Das 9h às 18h.' },
    owner: {
      email: ownerEmail,
      name: `Dono ${tenantId}`,
      slug: `u-${tenantId}`,
      plan: 'pro',
      subscriptionEndsAt: new Date(now + 30 * 86_400_000).toISOString(),
    },
  });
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
    return connectInstagramFixture(db.sqlite, tenantId, {
      externalId: cfg.externalId,
      username: cfg.username,
      token: await encryptTenantTokenForEnv(cfg.token, env),
      aiEnabled: cfg.aiEnabled !== false,
    });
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
