import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import test from 'node:test';
import { encryptTenantTokenForEnv } from '../../src/account/auth';
import { periodRange } from '../../src/app/workspace/overview';
import { aggregateMetrics } from '../../src/app/workspace/overview-repo';
import {
  buildMetaPayload,
  processIntegrationDeliveries,
} from '../../src/crm/integration-deliveries';
import { ensureInstagramConversation, instagramTransport } from '../../src/channels';
import { recordInstagramInbound } from '../../src/channels';
import { assertNotFoundWithoutChanges } from '../helpers/tenant-access';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { roleSession } from '../helpers/session-fixtures';
import {
  addHook,
  chats,
  events,
  hooks,
  inbound,
  phone,
  phoneId,
  rules,
  second,
  seedWorkspace,
  setup,
} from '../helpers/tracking-fixtures';

test('entregas CAPI sem canal válido falham sem nova tentativa nem alteração da conexão', async (t) => {
  const { db, env } = setup();
  t.after(() => db.sqlite.close());
  db.sqlite.exec(`INSERT OR REPLACE INTO connection_tracking_configs
    (tenant_id,channel_account_id,dataset_id,dataset_account,revision)
    SELECT tenant_id,id,'33333',waba_id,3 FROM channel_accounts WHERE tenant_id='a' AND channel='whatsapp'`);
  const config = () => db.sqlite.prepare('SELECT * FROM connection_tracking_configs').all();
  const before = config();
  const insert = db.sqlite.prepare(`INSERT INTO integration_deliveries
    (id,tenant_id,kind,target_id,event_name,event_id,payload_json,channel_account_id,connection_version)
    SELECT ?,tenant_id,'meta_capi','whatsapp','Purchase',?,?,id,connection_version
    FROM channel_accounts WHERE tenant_id='a' AND channel='whatsapp'`);
  insert.run('missing-channel', 'test-missing', '{}');
  insert.run('invalid-channel', 'test-invalid', '{"channel":"sms"}');
  insert.run('malformed-payload', 'test-malformed', '{');
  let requests = 0;
  await processIntegrationDeliveries(env, {
    request: async () => {
      requests++;
      return new Response(null, { status: 500 });
    },
  });
  const deliveries = db.sqlite
    .prepare(
      'SELECT status,error_code,attempts,next_attempt_at FROM integration_deliveries ORDER BY id',
    )
    .all()
    .map((row) => ({ ...row }));
  const failed = {
    status: 'failed',
    error_code: 'INVALID_CHANNEL',
    attempts: 1,
    next_attempt_at: 0,
  };
  assert.deepEqual(deliveries, [failed, { ...failed, error_code: 'INVALID_PAYLOAD' }, failed]);
  assert.deepEqual(config(), before);
  assert.equal(requests, 0);
});

test('Instagram registra origem e lead uma vez e usa o conjunto de dados da conexão na CAPI', async (t) => {
  const { db, env } = setup();
  t.after(() => db.sqlite.close());
  env.META_APP_ID = '12345';
  env.META_APP_SECRETS = 'meta-app-secret-test';
  const owner = await roleSession(db, env, 'owner');
  seedWorkspace(db, 'b');
  const otherOwner = await roleSession(db, env, 'owner', 'b');
  const profile = '17840000000000111';
  const profileToken = 'ig-token-test';
  const { lastInsertRowid: channelAccountId } = db.sqlite
    .prepare(`INSERT INTO channel_accounts(tenant_id,channel,external_account_id,access_token_enc,connected_at,connection_version)
      VALUES('a','instagram',?,?,datetime('now'),1)`)
    .run(profile, await encryptTenantTokenForEnv(profileToken, env));
  addHook(db);
  const sent: Record<string, any>[] = [];
  let permitted = false;
  let datasetRequests = 0;
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    assert.equal(url.hostname, 'graph.facebook.com');
    if (url.pathname.endsWith('/debug_token')) {
      return Response.json({
        data: {
          is_valid: true,
          app_id: env.META_APP_ID,
          scopes:
            permitted && url.searchParams.get('input_token') === profileToken
              ? ['instagram_manage_events']
              : [],
        },
      });
    }
    assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${profileToken}`);
    if (url.pathname === `/v26.0/${profile}/dataset`) {
      datasetRequests++;
      return Response.json({ id: '900' });
    }
    assert.equal(url.pathname, '/v26.0/900/events');
    sent.push(JSON.parse(String(init?.body)));
    return Response.json({ events_received: 1 });
  });
  assert.equal(
    (
      await owner(events, 'PATCH', {
        text_rules: rules,
        capi_events: { schedule_on_appointment: true },
      })
    ).status,
    200,
  );

  async function receive(mid: string, sender: string, text: string, referral?: object) {
    const [message] = instagramTransport.extractJobs({
      object: 'instagram',
      entry: [
        {
          id: profile,
          messaging: [
            {
              sender: { id: sender },
              recipient: { id: profile },
              timestamp: Date.now(),
              message: { mid, text, referral },
            },
          ],
        },
      ],
    });
    assert.ok(message);
    const job = {
      ...message,
      tenantId: 'a',
      channelAccountId: Number(channelAccountId),
      connectionVersion: 1,
    };
    const conversation = await ensureInstagramConversation(env.DB, job);
    assert.ok(conversation);
    await recordInstagramInbound(env.DB, conversation, job, text, Date.now(), false, 0);
    return conversation.id;
  }

  const organicSender = '17840000000000222';
  const organic = await receive('ig-organic', organicSender, 'Oi');
  const ruled = await receive('ig-rule', '17840000000000333', 'Encontrei o CÓDIGO 42');
  const source = (id: string) =>
    db.sqlite.prepare('SELECT attribution_source FROM conversations WHERE id=?').get(id)
      ?.attribution_source;
  assert.equal(source(organic), 'organic');
  assert.equal(source(ruled), 'text_rule');
  assert.equal(
    db.sqlite
      .prepare("SELECT count(*) AS n FROM integration_deliveries WHERE kind='meta_capi'")
      .get()?.n,
    0,
  );
  const channels = async () =>
    ((await (await owner(events)).json()) as { channels: Record<string, { status: string }> })
      .channels;
  assert.equal((await channels()).instagram.status, 'needs_reconnect');
  assert.equal(datasetRequests, 0);
  permitted = true;
  assert.equal((await channels()).instagram.status, 'ready');
  assert.equal(datasetRequests, 1);
  assert.deepEqual(
    {
      ...db.sqlite
        .prepare(
          "SELECT k.dataset_id AS id,k.dataset_account AS account FROM connection_tracking_configs k JOIN channel_accounts a ON a.id=k.channel_account_id AND a.tenant_id=k.tenant_id WHERE k.tenant_id='a' AND a.channel='instagram'",
        )
        .get(),
    },
    { id: '900', account: profile },
  );
  await channels();
  assert.equal(datasetRequests, 1);
  const testEvent = await owner(events + '/capi-test', 'POST', {
    channel: 'instagram',
    conversation_id: organic,
    test_code: 'TESTIG',
  });
  assert.equal(testEvent.status, 200);
  assert.equal(((await testEvent.json()) as { success: boolean }).success, true);
  db.sqlite
    .prepare(`INSERT INTO channel_accounts(tenant_id,channel,external_account_id,access_token_enc,connected_at,connection_version)
      VALUES('b','instagram','17840000000000555',?,datetime('now'),1)`)
    .run(await encryptTenantTokenForEnv('other-ig-token', env));
  await assertNotFoundWithoutChanges(
    db,
    () =>
      otherOwner(events + '/capi-test', 'POST', {
        channel: 'instagram',
        conversation_id: organic,
        test_code: 'OTHER_TEST',
      }),
    'Teste da CAPI do Instagram com conversa de outro negócio',
  );
  assert.equal(sent.length, 1);
  assert.equal(sent[0].test_event_code, 'TESTIG');
  assert.deepEqual(sent[0].data[0].user_data, {
    ig_account_id: profile,
    ig_sid: organicSender,
  });

  const paidSender = '17840000000000444';
  const referral = {
    source: 'ADS',
    type: 'OPEN_THREAD',
    ad_id: '8800',
    ads_context_data: { ad_title: 'Anúncio de teste' },
  };
  const paid = await receive('ig-paid', paidSender, 'Oi', referral);
  await receive('ig-paid', paidSender, 'Oi', referral);
  await receive('ig-late-ad', organicSender, 'Voltei', referral);
  assert.equal(source(paid), 'meta_instagram');
  assert.equal(source(organic), 'meta_instagram');
  const ownerId = Number(
    db.sqlite.prepare("SELECT owner_user_id FROM tenants WHERE id='a'").get()?.owner_user_id,
  );
  const overview = (await aggregateMetrics(env.DB, ownerId, periodRange('today')!)).get('a');
  assert.equal(overview?.paid, 2);
  assert.equal(overview?.leads, 3);
  const leadEvents = db.sqlite
    .prepare(
      "SELECT conversation_id,payload_json FROM integration_deliveries WHERE event_name='lead.created'",
    )
    .all();
  assert.equal(leadEvents.length, 3);
  assert.ok(
    leadEvents.every(
      (event) => JSON.parse(String(event.payload_json)).data.channel === 'instagram',
    ),
  );
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT count(*) AS n FROM conversation_attributions WHERE source_type='meta_instagram'",
      )
      .get()?.n,
    2,
  );

  const conversion = `/api/channels/instagram/conversations/${paid}/conversion`;
  await assertNotFoundWithoutChanges(
    db,
    () => otherOwner(conversion, 'POST', { value: 25 }, 'separate'),
    'POST ' + conversion,
  );
  assert.equal((await owner(conversion, 'POST', { value: 25 })).status, 400);
  assert.equal((await owner(conversion, 'POST', { value: 25 }, 'bad key')).status, 400);
  const sales = await Promise.all([
    owner(conversion, 'POST', { value: 25 }, 'ig-sale'),
    owner(conversion, 'POST', { value: 25 }, 'ig-sale'),
  ]);
  assert.deepEqual(sales.map((result) => result.status).sort(), [200, 201]);
  assert.equal((await owner(conversion, 'POST', { value: 30 }, 'ig-sale')).status, 409);
  db.sqlite
    .prepare(`INSERT INTO tracking_events(tenant_id,conversation_id,event_key,occurred_at,capi_event,capi_flag)
    VALUES('a',?,'ig-handoff',?,'QualifiedLead','qualified_on_handoff'),('a',?,'ig-booking',?,'LeadSubmitted','schedule_on_appointment')`)
    .run(paid, new Date().toISOString(), paid, new Date().toISOString());
  await processIntegrationDeliveries(env, {
    request: async (url, init) => {
      if (new URL(url).hostname !== 'graph.facebook.com') return new Response('ok');
      return fetch(url, init);
    },
  });
  const automatic = sent.slice(1).map((payload) => payload.data[0]);
  assert.equal(sent.length, 6);
  assert.ok(sent.slice(1).every((payload) => payload.test_event_code === undefined));
  assert.ok(
    automatic.every(
      (data) =>
        data.messaging_channel === 'instagram' && data.action_source === 'business_messaging',
    ),
  );
  assert.equal(new Set(automatic.map((data) => data.event_id)).size, 5);
  assert.deepEqual(automatic.find((event) => event.event_name === 'Purchase').custom_data, {
    currency: 'BRL',
    value: 25,
  });
  const state = (await (await owner(events)).json()) as { deliveries: { channel: string }[] };
  assert.ok(state.deliveries.every(({ channel }) => channel === 'instagram'));
  assert.deepEqual(
    ((await (await otherOwner(events)).json()) as { deliveries: unknown[] }).deliveries,
    [],
  );
  assert.deepEqual(db.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
});

test('builds Meta business messaging payloads and falls back when the click is expired', async () => {
  const event = { event_name: 'Purchase', event_id: 'pazo_evt_purchase' };
  const now = second();
  const input = {
    channel: 'whatsapp' as const,
    wabaId: '12',
    eventTime: now,
    clickId: 'CLID_-',
    clickTime: now - 10,
    valueCents: 12345,
  };
  const ctwa = await buildMetaPayload(event, { ...input, testCode: 'TEST' }, '777', phone, now);
  assert.deepEqual(ctwa.payload, {
    data: [
      {
        ...event,
        event_time: now,
        action_source: 'business_messaging',
        messaging_channel: 'whatsapp',
        user_data: { whatsapp_business_account_id: '12', ctwa_clid: 'CLID_-' },
        custom_data: { currency: 'BRL', value: 123.45 },
      },
    ],
    test_event_code: 'TEST',
  });
  const expired = { ...input, clickTime: now - 8 * 86400 };
  const fallback = await buildMetaPayload(event, expired, '777', '+55 (11) 99988-7766', now);
  assert.deepEqual(fallback.payload?.data[0].user_data, {
    whatsapp_business_account_id: '12',
    whatsapp_phone_number_id: '777',
    ph: [createHash('sha256').update(phone).digest('hex')],
  });
  assert.equal(Object.hasOwn(fallback.payload!, 'test_event_code'), false);
  assert.equal((await buildMetaPayload(event, expired, null, null, now)).error, 'CLICK_EXPIRED');
  assert.equal(
    (await buildMetaPayload(event, { ...expired, eventTime: now - 8 * 86400 }, null, phone, now))
      .error,
    'EVENT_EXPIRED',
  );
});

test('workspace API encrypts the own pixel key, enforces roles and records member purchases once per key', async (t) => {
  const { db, env } = setup();
  seedWorkspace(db, 'b');
  const owner = await roleSession(db, env, 'owner');
  const member = await roleSession(db, env, 'member');
  const admin = await roleSession(db, env, 'admin');
  const outsider = await roleSession(db, env, 'owner', 'b');
  const pixels: Record<string, string> = { '456': 'test-meta-token', '457': 'other-test-token' };
  const bearer = (pixel: string) => ['Bearer', pixels[pixel]].join(' ');
  const requests: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const parsed = new URL(url);
    const pixel = parsed.pathname.match(/^\/v26\.0\/(\d+)$/)?.[1];
    if (pixel) {
      return new Headers(init.headers).get('authorization') === bearer(pixel)
        ? Response.json({ id: pixel, name: 'Pixel ' + pixel })
        : Response.json({ error: { code: 100 } }, { status: 400 });
    }
    requests.push({ url, init });
    return parsed.hostname === 'graph.facebook.com'
      ? Response.json({ events_received: 1 })
      : new Response('Recebido');
  });
  const wrongKey = await admin(events, 'PATCH', {
    custom_pixel: { dataset_id: '456', token: 'wrong-token' },
  });
  assert.equal(wrongKey.status, 400);
  assert.equal(
    ((await wrongKey.json()) as { error: string }).error,
    'Essa chave não abre esse pixel. Confira o número e a chave.',
  );
  const configBody = { custom_pixel: { dataset_id: '456', token: pixels['456'] } };
  assert.equal((await admin(events, 'PATCH', configBody)).status, 200);
  const id = await inbound(env, 'sale-click', {
    referral: { ctwa_clid: 'SALE_CLICK', source_id: '1234' },
    timestamp: second(),
  });
  const post = chats + '/' + id + '/conversion';
  assert.equal((await member(events)).status, 403);
  assert.equal((await member(hooks, 'POST', {})).status, 403);
  await assertNotFoundWithoutChanges(
    db,
    () => outsider(post, 'POST', { value: 10 }, 'separate'),
    'POST ' + post,
  );
  assert.equal((await owner(events + '/capi-test', 'POST', { conversation_id: id })).status, 400);
  const created = await owner(hooks, 'POST', {
    name: 'Saída',
    url: 'https://8.8.8.8/receiver',
    secret: 'test-hook-secret',
    events: ['conversion.recorded'],
  });
  assert.equal(created.status, 201);
  assert.equal(((await created.json()) as any).has_secret, true);
  const config = (await (await owner(events)).json()) as any;
  assert.deepEqual(config.custom_pixel, { dataset_id: '456' });
  assert.deepEqual(config.channels.whatsapp, { enabled: true, status: 'not_connected' });
  assert.doesNotMatch(JSON.stringify(config), /test-meta-token/);
  assert.deepEqual(config.capi_events, {
    lead_on_ad_message: true,
    qualified_on_handoff: true,
    schedule_on_appointment: false,
    purchase_manual: true,
  });
  const storedKey = () =>
    db.sqlite
      .prepare("SELECT meta_custom_token_enc FROM workspace_tracking_configs WHERE tenant_id='a'")
      .get()?.meta_custom_token_enc;
  const token = storedKey();
  const secret = db.sqlite.prepare('SELECT secret_enc FROM workspace_webhooks').get()?.secret_enc;
  assert.notEqual(token, pixels['456']);
  assert.notEqual(secret, 'test-hook-secret');
  assert.equal((await owner(events, 'PATCH', { custom_pixel: { dataset_id: '456' } })).status, 200);
  assert.equal(storedKey(), token);

  const payload = { value: 125.1, notes: 'Venda fechada' };
  assert.equal((await member(post, 'POST', payload)).status, 400);
  assert.equal((await member(post, 'POST', payload, 'bad key')).status, 400);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM conversation_conversions').get()?.n, 0);
  const attempts = await Promise.all([
    member(post, 'POST', payload, 'key'),
    member(post, 'POST', payload, 'key'),
  ]);
  assert.deepEqual(attempts.map((res) => res.status).sort(), [200, 201]);
  assert.equal((await member(post, 'POST', { value: 1 }, 'key')).status, 409);
  const details = (await (await member(chats + '/' + id + '/messages')).json()) as any;
  assert.equal(details.attribution.has_ctwa_clid, true);
  assert.equal(details.conversions.total_cents, 12510);
  assert.equal(details.conversions.recent.length, 1);
  assert.doesNotMatch(JSON.stringify(details), /SALE_CLICK/);

  await Promise.all([processIntegrationDeliveries(env), processIntegrationDeliveries(env)]);
  // Ligado por padrão: a mensagem do anúncio e a venda vão para o pixel, e a venda para o webhook.
  assert.equal(requests.length, 3);
  const metaEvents = requests.filter((item) => item.url.includes('graph.facebook.com'));
  assert.deepEqual(
    metaEvents.map((item) => JSON.parse(String(item.init.body)).data[0].event_name).sort(),
    ['LeadSubmitted', 'Purchase'],
  );
  for (const meta of metaEvents) {
    assert.equal(meta.url, 'https://graph.facebook.com/v26.0/456/events');
    assert.equal(new Headers(meta.init.headers).get('authorization'), bearer('456'));
  }
  const hook = requests.find((item) => item.url.startsWith('https://8.8.8.8'))!;
  assert.equal(
    new Headers(hook.init.headers).get('X-Pazo-Signature'),
    'sha256=' +
      createHmac('sha256', 'test-hook-secret').update(String(hook.init.body)).digest('hex'),
  );
  assert.equal(new Headers(hook.init.headers).get('X-Pazo-Event'), 'conversion.recorded');
  assert.doesNotMatch(String(hook.init.body), /Venda fechada|SALE_CLICK/);
  assert.equal(
    db.sqlite.prepare("SELECT count(*) AS n FROM integration_deliveries WHERE status='sent'").get()
      ?.n,
    3,
  );
  const testResult = (await (
    await owner(events + '/capi-test', 'POST', {
      channel: 'whatsapp',
      conversation_id: id,
      test_code: 'TEST_ONLY',
    })
  ).json()) as any;
  assert.equal(testResult.success, true);
  assert.equal(JSON.parse(String(requests.at(-1)?.init.body)).test_event_code, 'TEST_ONLY');
  assert.equal(
    (
      await outsider(events, 'PATCH', {
        custom_pixel: { dataset_id: '457', token: pixels['457'] },
      })
    ).status,
    200,
  );
  await assertNotFoundWithoutChanges(
    db,
    () =>
      outsider(events + '/capi-test', 'POST', {
        channel: 'whatsapp',
        conversation_id: id,
        test_code: 'OTHER_TEST',
      }),
    'Teste da CAPI do WhatsApp com conversa de outro negócio',
  );
  assert.equal(
    (
      await owner(
        hooks + '/' + ((await (await owner(events)).json()) as any).webhooks[0].id,
        'DELETE',
      )
    ).status,
    200,
  );
  await owner(events, 'PATCH', { meta_whatsapp_enabled: false });
  assert.equal((await member(post, 'POST', { value: 20 }, 'second-sale')).status, 201);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM conversation_conversions').get()?.n, 2);
  assert.equal(requests.length, 4);
});

test('WhatsApp pede o conjunto de dados da conexão, guarda e pede de novo quando a conta muda', async (t) => {
  const { db, env } = setup();
  t.after(() => db.sqlite.close());
  env.META_APP_ID = '12345';
  env.META_APP_SECRETS = 'meta-app-secret-test';
  env.WA_LAB_TOKEN = 'wa-lab-token';
  env.WA_LAB_PAGE_ID = '424242';
  const owner = await roleSession(db, env, 'owner');
  const connectionToken = 'wa-connection-token';
  db.sqlite
    .prepare(
      "UPDATE channel_accounts SET access_token_enc=? WHERE tenant_id='a' AND channel='whatsapp'",
    )
    .run(await encryptTenantTokenForEnv(connectionToken, env));
  let scopes = ['whatsapp_business_management'];
  const datasets: string[] = [];
  const sent: { url: string; body: any }[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.pathname.endsWith('/debug_token')) {
      return Response.json({ data: { is_valid: true, app_id: env.META_APP_ID, scopes } });
    }
    assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${connectionToken}`);
    const waba = url.pathname.match(/^\/v26\.0\/(\d+)\/dataset$/)?.[1];
    if (waba) {
      datasets.push(waba);
      return Response.json({ id: '70' + waba });
    }
    sent.push({ url: url.pathname, body: JSON.parse(String(init?.body)) });
    return Response.json({ events_received: 1 });
  });
  const state = async () =>
    ((await (await owner(events)).json()) as { channels: Record<string, { status: string }> })
      .channels.whatsapp.status;
  assert.equal(await state(), 'needs_reconnect');
  scopes = [...scopes, 'whatsapp_business_manage_events'];
  assert.equal(await state(), 'ready');
  assert.deepEqual(datasets, ['55555']);

  const id = await inbound(env, 'wa-sale');
  const post = chats + '/' + id + '/conversion';
  assert.equal((await owner(post, 'POST', { value: 40 }, 'wa-sale')).status, 201);
  await processIntegrationDeliveries(env);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, '/v26.0/7055555/events');
  assert.deepEqual(sent[0].body.data[0].user_data, {
    whatsapp_business_account_id: '55555',
    whatsapp_phone_number_id: phoneId,
    ph: [createHash('sha256').update(phone).digest('hex')],
  });

  db.sqlite.exec(
    "UPDATE channel_accounts SET waba_id='66666' WHERE tenant_id='a' AND channel='whatsapp'",
  );
  assert.equal((await owner(post, 'POST', { value: 50 }, 'wa-sale-2')).status, 201);
  await processIntegrationDeliveries(env);
  assert.deepEqual(datasets, ['55555', '66666']);
  assert.equal(sent.at(-1)?.url, '/v26.0/7066666/events');
  assert.deepEqual(
    {
      ...db.sqlite
        .prepare(
          "SELECT k.dataset_id AS id,k.dataset_account AS account FROM connection_tracking_configs k JOIN channel_accounts a ON a.id=k.channel_account_id AND a.tenant_id=k.tenant_id WHERE k.tenant_id='a' AND a.channel='whatsapp'",
        )
        .get(),
    },
    { id: '7066666', account: '66666' },
  );
});

test('WhatsApp sem chave própria usa a chave de laboratório nos avisos, como nas mensagens', async (t) => {
  const { db, env } = setup();
  t.after(() => db.sqlite.close());
  env.META_APP_ID = '12345';
  env.META_APP_SECRETS = 'meta-app-secret-test';
  env.WA_LAB_TOKEN = 'wa-lab-token';
  env.WA_LAB_PAGE_ID = '424242';
  const owner = await roleSession(db, env, 'owner');
  db.sqlite.exec(
    "UPDATE channel_accounts SET access_token_enc=NULL WHERE tenant_id='a' AND channel='whatsapp'",
  );
  const sent: string[] = [];
  const pages: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.pathname.endsWith('/debug_token')) {
      assert.equal(url.searchParams.get('input_token'), 'wa-lab-token');
      return Response.json({
        data: {
          is_valid: true,
          app_id: env.META_APP_ID,
          scopes: ['whatsapp_business_manage_events'],
        },
      });
    }
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer wa-lab-token');
    if (url.pathname.endsWith('/dataset')) return Response.json({ id: '7055555' });
    sent.push(url.pathname);
    pages.push(JSON.parse(String(init?.body)).data[0].user_data.page_id);
    return Response.json({ events_received: 1, messages: ['Sem sessão de teste aberta.'] });
  });
  const state = (await (await owner(events)).json()) as {
    channels: Record<string, { status: string }>;
  };
  assert.equal(state.channels.whatsapp.status, 'ready');
  const id = await inbound(env, 'wa-lab-sale');
  assert.equal(
    (await owner(chats + '/' + id + '/conversion', 'POST', { value: 40 }, 'wa-lab-sale')).status,
    201,
  );
  await processIntegrationDeliveries(env);
  assert.deepEqual(sent, ['/v26.0/7055555/events']);
  assert.deepEqual(pages, ['424242']);
  assert.equal(
    (
      db.sqlite
        .prepare("SELECT response_excerpt FROM integration_deliveries WHERE kind='meta_capi'")
        .get() as { response_excerpt: string }
    ).response_excerpt,
    'Eventos recebidos pela Meta: 1 — Sem sessão de teste aberta.',
  );
});

test('Cada conversão e teste usa o número, a chave e o conjunto da conversa, mesmo com duas WABAs', async (t) => {
  const { db, env } = setup();
  t.after(() => db.sqlite.close());
  const owner = await roleSession(db, env, 'owner');
  db.sqlite
    .prepare("UPDATE channel_accounts SET access_token_enc=? WHERE tenant_id='a'")
    .run(await encryptTenantTokenForEnv('token-A', env));
  const secondId = connectWhatsAppFixture(db.sqlite, 'a', {
    phone: '987654321',
    waba: '66666',
    generation: 9,
    token: await encryptTenantTokenForEnv('token-B', env),
  });
  const first = await inbound(env, 'lead-a');
  const other = await inbound(env, 'lead-b', { phoneNumberId: '987654321' });
  assert.notEqual(first, other);
  const seen: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const path = new URL(input).pathname;
    const auth = new Headers(init?.headers).get('authorization');
    const waba = auth === 'Bearer token-A' ? '55555' : '66666';
    if (path.endsWith('/dataset')) {
      assert.equal(path, '/v26.0/' + waba + '/dataset');
      return Response.json({ id: '70' + waba });
    }
    const event = JSON.parse(String(init?.body));
    const data = event.data[0].user_data;
    seen.push(
      [
        auth,
        path,
        data.whatsapp_business_account_id,
        data.whatsapp_phone_number_id,
        event.test_event_code ?? 'sale',
      ].join('/'),
    );
    return Response.json({ events_received: 1 });
  });
  const sell = (id: string, key: string) =>
    owner(chats + '/' + id + '/conversion', 'POST', { value: 40 }, key);
  assert.equal((await sell(first, 'first-sale')).status, 201);
  assert.equal((await sell(first, 'first-sale')).status, 200);
  assert.equal((await sell(other, 'other-sale')).status, 201);
  await processIntegrationDeliveries(env);
  const result = await owner(events + '/capi-test', 'POST', {
    channel: 'whatsapp',
    conversation_id: first,
    test_code: 'TEST_ONLY',
  });
  assert.equal(((await result.json()) as { success: boolean }).success, true);
  assert.deepEqual(seen.sort(), [
    'Bearer token-A//v26.0/7055555/events/55555/123456789/TEST_ONLY',
    'Bearer token-A//v26.0/7055555/events/55555/123456789/sale',
    'Bearer token-B//v26.0/7066666/events/66666/987654321/sale',
  ]);
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT sum(value_cents) AS revenue FROM conversation_conversions WHERE tenant_id='a'",
      )
      .get()?.revenue,
    8000,
  );
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT count(*) AS n FROM connection_tracking_configs WHERE tenant_id='a' AND dataset_id IS NOT NULL",
      )
      .get()?.n,
    2,
  );
  db.sqlite
    .prepare("UPDATE channel_accounts SET waba_id='55555' WHERE tenant_id='a' AND id=?")
    .run(secondId);
  addHook(db);
  db.sqlite.exec(
    "UPDATE workspace_webhooks SET events_json='[\"conversion.recorded\"]' WHERE tenant_id='a'",
  );
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('offline');
  });
  await sell(first, 'first-again');
  await sell(other, 'other-again');
  db.sqlite
    .prepare(
      "UPDATE channel_accounts SET connection_version=connection_version+1 WHERE tenant_id='a' AND id=?",
    )
    .run(secondId);
  const rows = db.sqlite
    .prepare(
      "SELECT kind,status,error_code,channel_account_id FROM integration_deliveries WHERE tenant_id='a' AND status<>'sent'",
    )
    .all();
  assert.equal(rows.filter((r) => r.kind === 'webhook').length, 2);
  assert.equal(rows.filter((r) => r.kind === 'meta_capi').length, 2);
  assert.equal(
    rows.find((r) => r.channel_account_id === secondId)?.error_code,
    'DESTINATION_CHANGED',
  );
  assert.equal(
    rows.find((r) => r.kind === 'meta_capi' && r.channel_account_id !== secondId)?.status,
    'pending',
  );
  db.sqlite.exec(
    "UPDATE workspace_tracking_configs SET meta_custom_dataset_id='4321',meta_custom_token_enc='teste' WHERE tenant_id='a'",
  );
  const changed = db.sqlite
    .prepare(
      "SELECT kind,status,error_code FROM integration_deliveries WHERE tenant_id='a' AND status<>'sent'",
    )
    .all();
  assert.equal(
    changed.filter((row) => row.kind === 'meta_capi' && row.error_code === 'DESTINATION_CHANGED')
      .length,
    2,
  );
  assert.equal(
    changed.filter((row) => row.kind === 'webhook' && row.status === 'pending').length,
    2,
  );
});
