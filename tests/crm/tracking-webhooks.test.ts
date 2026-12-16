import assert from 'node:assert/strict';
import test from 'node:test';
import {
  processIntegrationDeliveries,
  purgeIntegrationDeliveries,
} from '../../src/crm/integration-deliveries';
import { verifyWebhookDestination } from '../../src/crm/webhook-destination';
import { assertNotFoundWithoutChanges } from '../helpers/tenant-access';
import { roleSession } from '../helpers/session-fixtures';
import {
  addHook,
  events,
  hooks,
  inbound,
  seedWorkspace,
  setup,
} from '../helpers/tracking-fixtures';

test('Destino de webhook de outro negócio não pode ser editado, excluído ou testado', async (t) => {
  const { db, env } = setup();
  seedWorkspace(db, 'b');
  const owner = await roleSession(db, env, 'owner');
  const other = await roleSession(db, env, 'owner', 'b');
  addHook(db);
  const upstream = t.mock.method(globalThis, 'fetch', () => assert.fail('Envio indevido'));
  const response = await owner(events);
  assert.equal(response.status, 200);
  const { webhooks } = (await response.json()) as { webhooks: { id: string }[] };
  assert.equal(webhooks.length, 1);
  const route = hooks + '/' + webhooks[0].id;

  await assertNotFoundWithoutChanges(
    db,
    () => other(route, 'PATCH', { name: 'Alterado' }),
    'PATCH ' + route,
  );
  await assertNotFoundWithoutChanges(db, () => other(route, 'DELETE'), 'DELETE ' + route);
  await assertNotFoundWithoutChanges(
    db,
    () => other(route + '/test', 'POST'),
    'POST ' + route + '/test',
  );
  assert.equal(upstream.mock.callCount(), 0);
});

test('API de webhooks preserva os códigos e status dos erros de destino', async (t) => {
  const { db, env } = setup();
  t.after(() => db.sqlite.close());
  const owner = await roleSession(db, env, 'owner');
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  const save = (url: string) =>
    owner(hooks, 'POST', { name: 'Saída', url, events: ['conversion.recorded'] });

  const invalid = await save('http://webhook.example');
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), {
    error: 'Use um destino HTTPS público e sem credenciais.',
    code: 'INVALID_DESTINATION',
  });

  const unavailable = await save('https://webhook.example');
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), {
    error: 'Não foi possível verificar a resolução DNS do destino.',
    code: 'DNS_UNAVAILABLE',
  });
});

test('blocks private HTTP destinations and inconclusive DNS, and bounds retry and retention', async (t) => {
  const { db, env } = setup();
  for (const url of [
    'http://8.8.8.8',
    'https://127.0.0.1',
    'https://[::1]',
    'https://[::ffff:192.168.0.1]',
    'https://user:pass@8.8.8.8',
    'https://target.internal',
    'https://169.254.169.254',
  ]) {
    await assert.rejects(verifyWebhookDestination(url), { code: 'INVALID_DESTINATION' });
  }
  const answer = (data: string) =>
    Response.json({ Status: 0, TC: false, Answer: [{ type: 1, TTL: 0, data }] });
  await assert.rejects(
    verifyWebhookDestination('https://private-dns.example', async (url) =>
      url.endsWith('type=A') ? answer('10.0.0.2') : Response.json({ Status: 0, TC: false }),
    ),
    { code: 'INVALID_DESTINATION' },
  );
  await assert.rejects(
    verifyWebhookDestination('https://unknown-dns.example', async (url) =>
      url.endsWith('type=A') ? answer('8.8.8.8') : new Response(null, { status: 503 }),
    ),
    { code: 'DNS_UNAVAILABLE' },
  );

  addHook(db);
  await inbound(env, 'retry');
  const now = Date.now();
  let deliveries = 0;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    deliveries++;
    assert.equal(init.redirect, 'manual');
    assert.ok(init.signal);
    return deliveries === 1
      ? new Response(null, { status: 503 })
      : new Response(null, { status: 302 });
  });
  await processIntegrationDeliveries(env, { now });
  const pending = db.sqlite
    .prepare('SELECT attempts,next_attempt_at,status FROM integration_deliveries')
    .get();
  assert.deepEqual(
    { ...pending },
    { attempts: 1, next_attempt_at: now + 60_000, status: 'pending' },
  );
  await processIntegrationDeliveries(env, { now: now + 59_999 });
  assert.equal(deliveries, 1);
  await processIntegrationDeliveries(env, { now: now + 60_000 });
  assert.equal(
    db.sqlite.prepare('SELECT error_code FROM integration_deliveries').get()?.error_code,
    'REDIRECT_BLOCKED',
  );
  await purgeIntegrationDeliveries(env.DB, now + 31 * 86400_000);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM integration_deliveries').get()?.n, 0);
});

test('limits a drain to 15 attempts and five connections, and respects all four retry slots', async (t) => {
  const { db, env } = setup();
  addHook(db);
  for (let i = 10; i < 28; i++) await inbound(env, 'batch-' + i, { from: '55119990000' + i });
  let running = 0;
  let peak = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    running++;
    peak = Math.max(peak, running);
    await new Promise((resolve) => setImmediate(resolve));
    running--;
    return new Response(null, { status: 503 });
  });
  const first = Date.now();
  await processIntegrationDeliveries(env, { now: first });
  assert.equal(peak, 5);
  assert.equal(
    db.sqlite.prepare('SELECT count(*) AS n FROM integration_deliveries WHERE attempts=1').get()?.n,
    15,
  );
  db.sqlite.exec(
    'DELETE FROM integration_deliveries WHERE id<>(SELECT id FROM integration_deliveries WHERE attempts=1 LIMIT 1)',
  );

  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms: number) => timeout(ms === 8000 ? 2 : ms));
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    try {
      await new Promise((resolve) => setTimeout(resolve, 12));
    } finally {
      init.signal?.throwIfAborted();
    }
    return new Response();
  });
  await processIntegrationDeliveries(env, { now: first + 60_000 });
  const retrying = db.sqlite
    .prepare(
      "SELECT count(*) AS n FROM integration_deliveries WHERE attempts=2 AND error_code='TIMEOUT' AND next_attempt_at=?",
    )
    .get(first + 180_000);
  assert.equal(retrying?.n, 1);
  await processIntegrationDeliveries(env, { now: first + 180_000 });
  const retryingAgain = db.sqlite
    .prepare(
      "SELECT count(*) AS n FROM integration_deliveries WHERE attempts=3 AND error_code='TIMEOUT' AND next_attempt_at=?",
    )
    .get(first + 420_000);
  assert.equal(retryingAgain?.n, 1);
  await processIntegrationDeliveries(env, { now: first + 420_000 });
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT count(*) AS n FROM integration_deliveries WHERE attempts=4 AND status='failed'",
      )
      .get()?.n,
    1,
  );
});

test('rejects the sixth webhook and cancels old work when a configured target changes', async () => {
  const { db, env } = setup();
  const owner = await roleSession(db, env, 'owner');
  for (let i = 1; i <= 5; i++) {
    assert.equal(
      (
        await owner(hooks, 'POST', {
          name: 'Webhook ' + i,
          url: 'https://8.8.8.8/' + i,
          events: ['lead.created'],
        })
      ).status,
      201,
    );
  }
  assert.equal(
    (
      await owner(hooks, 'POST', {
        name: 'Excesso',
        url: 'https://8.8.8.8/overflow',
        events: ['lead.created'],
      })
    ).status,
    409,
  );
  await inbound(env, 'toggle-destination');
  const { id } = db.sqlite
    .prepare("SELECT id FROM workspace_webhooks WHERE name='Webhook 1'")
    .get()!;
  assert.equal(
    (await owner(hooks + '/' + id, 'PATCH', { url: 'https://1.1.1.1/changed' })).status,
    200,
  );
  assert.equal(
    db.sqlite.prepare('SELECT status FROM integration_deliveries WHERE target_id=?').get(id)
      ?.status,
    'failed',
  );
  assert.equal(
    db.sqlite
      .prepare("SELECT count(*) AS n FROM integration_deliveries WHERE status='pending'")
      .get()?.n,
    4,
  );
  const { id: secondId } = db.sqlite
    .prepare("SELECT id FROM workspace_webhooks WHERE name='Webhook 2'")
    .get()!;
  assert.equal((await owner(hooks + '/' + secondId, 'DELETE')).status, 200);
  const removedDelivery = db.sqlite
    .prepare('SELECT status, error_code FROM integration_deliveries WHERE target_id=?')
    .get(secondId);
  assert.deepEqual({ ...removedDelivery }, { status: 'failed', error_code: 'DESTINATION_REMOVED' });
  assert.equal(
    db.sqlite
      .prepare("SELECT count(*) AS n FROM integration_deliveries WHERE status='pending'")
      .get()?.n,
    3,
  );
  await owner('/api/workspace/settings', 'PATCH', { addons: ['crm'] });
  assert.equal(
    db.sqlite
      .prepare("SELECT count(*) AS n FROM integration_deliveries WHERE status='pending'")
      .get()?.n,
    0,
  );
  assert.equal((await owner(events)).status, 403);
});
