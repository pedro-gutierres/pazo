import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { MockD1Database } from '../helpers/d1-mock';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { encryptTenantTokenForEnv } from '../../src/account/auth';
import {
  receiveWhatsAppCoexistence,
  processWhatsAppImport,
  markWhatsAppImportExhausted,
} from '../../src/channels';
import {
  listDueWhatsAppHealthAlerts,
  completeWhatsAppHealthAlert,
  claimWhatsAppHealthAlert,
} from '../../src/channels/whatsapp/whatsapp-health-repo';
import type { Env } from '../../src/shared/types';

test('T26 · histórico, mídia, eco, cursor e alerta distinguem duas contas com a mesma geração', async (t) => {
  const db = new MockD1Database();
  const sql = db.sqlite;
  t.after(() => sql.close());
  db.applyMigrations(path.resolve('migrations'));
  sql.exec(`INSERT INTO tenants(id,name) VALUES('demo','Demo');
 INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES('demo','a@pazo.test','hash','Ana','user');
 UPDATE tenants SET owner_user_id=1 WHERE id='demo';`);
  const queue: string[] = [];
  const objects = new Map<string, unknown>();
  const env = {
    DB: db,
    TOKEN_ENCRYPTION_KEY: 'test-crypt-key-for-coexistence-32',
    GRAPH_VERSION: 'v26.0',
    WA_IMPORT: { send: async ({ objectKey }: { objectKey: string }) => queue.push(objectKey) },
    MEDIA_BUCKET: {
      put: async (key: string, data: unknown) => objects.set(key, data),
      head: async (key: string) => (objects.has(key) ? {} : null),
      get: async (key: string) => ({ json: async () => JSON.parse(String(objects.get(key))) }),
      delete: async (key: string) => objects.delete(key),
    },
  } as unknown as Env;
  const now = Date.now(),
    timestamp = Math.floor(now / 1000),
    contact = '5511999991234';
  const numbers = ['110101', '110202'];
  for (const phone of numbers) {
    const id = connectWhatsAppFixture(sql, 'demo', {
      phone,
      waba: '999999',
      mode: 'coexistence',
      generation: 7,
      health: 'connected',
      connectedAt: new Date(now).toISOString(),
      token: await encryptTenantTokenForEnv(phone, env),
    });
    sql
      .prepare(
        "INSERT INTO whatsapp_sync(tenant_id,channel_account_id,generation,kind,status,requested_by,deadline,updated_at) VALUES('demo',?,7,'history','syncing',1,?,?)",
      )
      .run(id, now + 60000, now);
  }
  const send = (phone: string, body: object, field = 'history') =>
    receiveWhatsAppCoexistence(env, {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: '999999',
          time: timestamp,
          changes: [{ field, value: { metadata: { phone_number_id: phone }, ...body } }],
        },
      ],
    });
  const drain = async () => {
    let limit = 30;
    while (queue.length) {
      assert.ok(--limit > 0);
      await processWhatsAppImport(env, queue.shift()!);
    }
  };
  const history = (prefix: string) => ({
    history: [
      {
        metadata: { progress: 60, phase: 1, chunk_order: 1 },
        threads: [
          {
            id: contact,
            messages: Array.from({ length: 15 }, (_, i) => ({
              id: prefix + i,
              from: contact,
              timestamp: timestamp - 100 + i,
              type: 'text',
              text: { body: prefix + i },
            })),
          },
        ],
      },
    ],
  });
  for (const phone of numbers) await send(phone, history('same'));
  assert.equal(queue.length, 2);
  for (const key of queue.splice(0, 2)) await processWhatsAppImport(env, key);
  assert.deepEqual(
    sql
      .prepare('SELECT position FROM whatsapp_import_batches ORDER BY channel_account_id')
      .all()
      .map((r) => r.position),
    [12, 12],
  );
  await drain();
  for (const phone of numbers) {
    await send(
      phone,
      {
        message_echoes: [
          {
            id: 'same-echo',
            from: '5511987654321',
            to: contact,
            timestamp,
            type: 'text',
            text: { body: phone },
          },
        ],
      },
      'smb_message_echoes',
    );
    await send(phone, {
      messages: [{ id: 'same-image', type: 'image', image: { id: phone, caption: phone } }],
    });
  }
  await drain();
  assert.deepEqual(
    sql
      .prepare('SELECT media_id FROM whatsapp_history_media ORDER BY channel_account_id')
      .all()
      .map((r) => r.media_id),
    numbers,
  );
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('lookaside.fbsbx.com'))
      return new Response(new Uint8Array([255, 216, 255]), {
        headers: { 'content-type': 'image/jpeg' },
      });
    const id = url.split('/').at(-1);
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + id);
    return Response.json({ url: 'https://lookaside.fbsbx.com/' + id, mime_type: 'image/jpeg' });
  });
  for (const phone of numbers)
    await send(phone, {
      history: [
        {
          threads: [
            {
              id: contact,
              messages: [
                {
                  id: 'same-image',
                  from: contact,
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
  const media = sql
    .prepare(
      "SELECT media_key,body FROM messages WHERE external_message_id='same-image' ORDER BY channel_account_id",
    )
    .all();
  assert.deepEqual(
    media.map((m) => m.body),
    numbers,
  );
  assert.equal(new Set(media.map((m) => m.media_key)).size, 2);
  assert.deepEqual(
    sql
      .prepare('SELECT count(*) n FROM messages GROUP BY channel_account_id')
      .all()
      .map((r) => r.n),
    [17, 17],
  );
  for (const phone of numbers) await send(phone, history('more'));
  await markWhatsAppImportExhausted(env, queue[0]!);
  assert.deepEqual(
    sql
      .prepare('SELECT status FROM whatsapp_sync ORDER BY channel_account_id')
      .all()
      .map((r) => r.status),
    ['failed', 'syncing'],
  );
  sql.exec('UPDATE channel_accounts SET connection_version=8 WHERE id=1');
  await drain();
  assert.deepEqual(
    sql
      .prepare(
        "SELECT DISTINCT channel_account_id FROM messages WHERE external_message_id LIKE 'more%'",
      )
      .all()
      .map((r) => r.channel_account_id),
    [2],
  );
  sql.exec(
    "UPDATE channel_accounts SET health_status='disconnected',health_error='test',health_updated_at='2030-01-01'",
  );
  const alerts = await listDueWhatsAppHealthAlerts(env.DB, Date.now());
  assert.equal(alerts.length, 2);
  const alert = alerts.find((a) => a.channel_account_id === 1)!;
  assert.equal(alert.account_label, numbers[0]);
  await claimWhatsAppHealthAlert(env.DB, alert.id, now + 60000, now);
  await completeWhatsAppHealthAlert(env.DB, alert, now, now + 60000, new Date(now).toISOString());
  assert.equal(
    sql.prepare('SELECT alert_sent_at FROM channel_accounts WHERE id=2').get()?.alert_sent_at,
    null,
  );
  assert.ok(
    sql.prepare('SELECT alert_sent_at FROM channel_accounts WHERE id=1').get()?.alert_sent_at,
  );
});
