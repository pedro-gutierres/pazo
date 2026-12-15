import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import { createSessionToken, encryptTenantTokenForEnv } from '../../src/account/auth';
import { periodRange } from '../../src/app/workspace/overview';
import { aggregateMetrics } from '../../src/app/workspace/overview-repo';
import worker from '../../src/index';
import {
  buildMetaPayload,
  processIntegrationDeliveries,
  purgeIntegrationDeliveries,
} from '../../src/crm/integration-deliveries';
import { updateAppointmentDetails, updateAppointmentStatus } from '../../src/agenda';
import {
  ensureConversation,
  ensureInstagramConversation,
  instagramTransport,
} from '../../src/channels';
import { finishReply, recordInstagramInbound, recordWhatsAppInbound } from '../../src/channels';
import type { Env, InboundJob } from '../../src/shared/types';
import { verifyWebhookDestination } from '../../src/crm/webhook-destination';
import { extractJobs } from '../../src/channels';
import { MockD1Database } from '../helpers/d1-mock';
import { assertNotFoundWithoutChanges } from '../helpers/tenant-access';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';
import { seedPersonWithSchedule } from '../helpers/people-fixtures';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

const phoneId = '123456789';
const phone = '5511999887766';
const events = '/api/workspace/tracking';
const hooks = '/api/workspace/webhooks';
const chats = '/api/channels/whatsapp/conversations';
const second = () => Math.floor(Date.now() / 1000);
const recordedEvents = [
  'lead.created',
  'ai.handoff',
  'appointment.created',
  'appointment.confirmed',
  'conversion.recorded',
];
const rules = [
  { id: 'r1', matchText: 'CÓDIGO 42', sourceLabel: 'Pesquisa', campaignLabel: 'Busca de maio' },
];

function seedWorkspace(db: MockD1Database, id = 'a') {
  db.sqlite.prepare('INSERT INTO tenants(id,name) VALUES(?,?)').run(id, id);
  db.sqlite
    .prepare(`INSERT INTO business_addons(tenant_id,addon) VALUES(?,'crm'),(?,'tracking')`)
    .run(id, id);
  connectWhatsAppFixture(db.sqlite, id, {
    phone: id === 'a' ? phoneId : '987654321',
    waba: '55555',
  });
}

function setup() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  seedWorkspace(db);
  const env = {
    DB: db as unknown as D1Database,
    AUTH_SECRET: 'test-auth-secret-sufficient-length',
    TOKEN_ENCRYPTION_KEY: 'test-key-for-tracking',
    GRAPH_VERSION: 'v26.0',
  } as Env;
  return { db, env };
}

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

async function login(
  db: MockD1Database,
  env: Env,
  role: 'owner' | 'admin' | 'member',
  tenant = 'a',
) {
  const email = role + tenant + '@example.test';
  const { last_row_id: userId } = (
    await db
      .prepare(`INSERT INTO users(tenant_id,email,password_hash,name,role)
    VALUES(?1,?2,'hash',?3,'user')`)
      .bind(tenant, email, role)
      .run()
  ).meta;
  let teamId: string | undefined;
  let origin = 'https://pazo.test';
  if (role === 'owner') {
    await db.prepare('UPDATE tenants SET owner_user_id=?2 WHERE id=?1').bind(tenant, userId).run();
  } else {
    const ownerRow = await db
      .prepare('SELECT owner_user_id FROM tenants WHERE id=?1')
      .bind(tenant)
      .first<{ owner_user_id: number | null }>();
    let ownerId = ownerRow?.owner_user_id;
    if (!ownerId) {
      ownerId = Number(
        (
          await db
            .prepare(
              "INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES(?1,?2,'hash','Owner','user')",
            )
            .bind(tenant, `owner-${tenant}@example.test`)
            .run()
        ).meta.last_row_id,
      );
      await db
        .prepare('UPDATE tenants SET owner_user_id=?2 WHERE id=?1')
        .bind(tenant, ownerId)
        .run();
    }
    const slug = `equipe-${tenant}`;
    teamId = `team-${ownerId}`;
    await db
      .prepare(
        'INSERT OR IGNORE INTO account_teams(id,owner_user_id,name,slug) VALUES(?1,?2,?3,?4)',
      )
      .bind(teamId, ownerId, 'Equipe ' + tenant, slug)
      .run();
    const existingTeam = await db
      .prepare('SELECT id, slug FROM account_teams WHERE owner_user_id=?1')
      .bind(ownerId)
      .first<{ id: string; slug: string }>();
    teamId = existingTeam!.id;
    const memberId = `tm-${teamId}-${userId}`;
    await db
      .prepare(
        'INSERT INTO team_members(id,team_id,user_id,role,all_workspaces) VALUES(?1,?2,?3,?4,0)',
      )
      .bind(memberId, teamId, userId, role)
      .run();
    await db
      .prepare('INSERT INTO team_member_workspaces(team_member_id,workspace_id) VALUES(?1,?2)')
      .bind(memberId, tenant)
      .run();
    origin = `https://${existingTeam!.slug}.pazo.dev`;
  }
  const token = await createSessionToken(
    { userId, tenantId: tenant, ...(teamId ? { teamId } : {}), email, name: role, role: 'user' },
    env.AUTH_SECRET,
  );
  return (path: string, method = 'GET', body?: object, key?: string) =>
    worker.fetch(
      new Request(origin + path, {
        method,
        body: body && JSON.stringify(body),
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: 'auth_session=' + token,
          'content-type': 'application/json',
          'X-Workspace-Id': tenant,
          ...(key ? { 'Idempotency-Key': key } : {}),
        },
      }),
      env,
    );
}

async function inbound(env: Env, messageId: string, fields: Partial<InboundJob> = {}) {
  const job = {
    phoneNumberId: phoneId,
    from: phone,
    channel: 'whatsapp' as const,
    waMessageId: messageId,
    type: 'text',
    text: 'olá',
    ...fields,
  };
  const conversation = await ensureConversation(
    env.DB,
    'a',
    'whatsapp',
    job.phoneNumberId,
    job.from,
  );
  await recordWhatsAppInbound(env.DB, conversation, job, job.text, Date.now(), false, 0);
  return conversation.id;
}

function addHook(db: MockD1Database, url = 'https://8.8.8.8/receiver') {
  db.sqlite
    .prepare(
      "INSERT INTO workspace_webhooks(id,tenant_id,name,url,events_json) VALUES('hook','a','Hook',?,?)",
    )
    .run(url, JSON.stringify(recordedEvents));
}

test('Instagram registra origem e lead uma vez e usa o conjunto de dados da conexão na CAPI', async (t) => {
  const { db, env } = setup();
  t.after(() => db.sqlite.close());
  env.META_APP_ID = '12345';
  env.META_APP_SECRETS = 'meta-app-secret-test';
  const owner = await login(db, env, 'owner');
  seedWorkspace(db, 'b');
  const otherOwner = await login(db, env, 'owner', 'b');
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

test('extracts referral fields and timestamp while preserving the click exactly', () => {
  const referral = {
    ctwa_clid: ' ClicK-_0 ',
    source_id: '1234',
    source_type: 'ad',
    headline: 'Campanha',
    source_url: 'https://fb.me/ad',
    body: 'Oferta',
    media_type: 'image',
  };
  const [job] = extractJobs({
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: phoneId },
              messages: [
                {
                  id: 'wamid',
                  from: phone,
                  type: 'text',
                  text: { body: 'Oi' },
                  timestamp: '1800000000',
                  referral,
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.deepEqual(job.referral, referral);
  assert.equal(job.timestamp, 1800000000);
});

test('captures only the first text, suppresses leads from existing and cleared chats, and deduplicates referrals', async () => {
  const { db, env } = setup();
  db.sqlite.exec(`INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id)
    SELECT 'old','a','whatsapp',account_id,'${phone}' FROM whatsapp_accounts WHERE tenant_id='a'`);
  addHook(db);
  db.sqlite
    .prepare("UPDATE workspace_tracking_configs SET text_rules_json=? WHERE tenant_id='a'")
    .run(JSON.stringify(rules));
  await inbound(env, 'old-new', { text: 'Código 42' });
  assert.equal(
    db.sqlite.prepare("SELECT attribution_source FROM conversations WHERE id='old'").get()
      ?.attribution_source,
    null,
  );
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM integration_deliveries').get()?.n, 0);
  const existingReferral = { ctwa_clid: 'ctwa-original', source_id: '111', headline: 'Original' };
  await Promise.all([
    inbound(env, 'old-ref', { referral: existingReferral }),
    inbound(env, 'old-ref', { referral: existingReferral }),
  ]);
  await inbound(env, 'old-ref-duplicate-click', { referral: existingReferral });
  await inbound(env, 'old-ref-without-click', { referral: { source_id: '222' } });
  assert.equal(
    db.sqlite
      .prepare("SELECT count(*) AS n FROM conversation_attributions WHERE conversation_id='old'")
      .get()?.n,
    2,
  );
  const attribution = db.sqlite
    .prepare("SELECT ctwa_clid,ad_source_id,ad_headline FROM conversations WHERE id='old'")
    .get();
  assert.deepEqual(
    { ...attribution },
    { ctwa_clid: 'ctwa-original', ad_source_id: '111', ad_headline: 'Original' },
  );

  const other = { from: '5511999887777' };
  const id = await inbound(env, 'audio', { ...other, type: 'audio', text: null });
  assert.equal(
    db.sqlite.prepare('SELECT attribution_source FROM conversations WHERE id=?').get(id)
      ?.attribution_source,
    'organic',
  );
  await inbound(env, 'first-text', { ...other, text: 'Aqui vai o código 42' });
  const rule = db.sqlite
    .prepare(
      'SELECT source_label,campaign_label FROM conversation_attributions WHERE conversation_id=?',
    )
    .get(id);
  assert.deepEqual({ ...rule }, { source_label: 'Pesquisa', campaign_label: 'Busca de maio' });
  await inbound(env, 'next-text', { ...other, text: 'Código 42 novamente' });
  assert.equal(
    db.sqlite
      .prepare('SELECT count(*) AS n FROM conversation_attributions WHERE conversation_id=?')
      .get(id)?.n,
    1,
  );
  assert.equal(
    db.sqlite
      .prepare("SELECT count(*) AS n FROM integration_deliveries WHERE event_name='lead.created'")
      .get()?.n,
    2,
  );

  db.sqlite.exec(`DELETE FROM business_addons WHERE tenant_id='a' AND addon='tracking'`);
  const disabled = { from: '5511999887778' };
  const disabledId = await inbound(env, 'disabled', { ...disabled, text: 'código 42' });
  db.sqlite.exec(`INSERT OR IGNORE INTO business_addons(tenant_id,addon) VALUES('a','tracking')`);
  await inbound(env, 'after-enable', { ...disabled, text: 'código 42' });
  assert.equal(
    db.sqlite.prepare('SELECT attribution_source FROM conversations WHERE id=?').get(disabledId)
      ?.attribution_source,
    null,
  );
  assert.equal(
    db.sqlite
      .prepare('SELECT count(*) AS n FROM integration_deliveries WHERE conversation_id=?')
      .get(disabledId)?.n,
    0,
  );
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
  const owner = await login(db, env, 'owner');
  const member = await login(db, env, 'member');
  const admin = await login(db, env, 'admin');
  const outsider = await login(db, env, 'owner', 'b');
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
  const owner = await login(db, env, 'owner');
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
  const owner = await login(db, env, 'owner');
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

test('Destino de webhook de outro negócio não pode ser editado, excluído ou testado', async (t) => {
  const { db, env } = setup();
  seedWorkspace(db, 'b');
  const owner = await login(db, env, 'owner');
  const other = await login(db, env, 'owner', 'b');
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
  const owner = await login(db, env, 'owner');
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

test('records only a successful handoff and the first appointment confirmation', async () => {
  const { db, env } = setup();
  addHook(db);
  const owner = await login(db, env, 'owner');
  const id = await inbound(env, 'handoff');
  const triggerMessageId = Number(db.sqlite.prepare('SELECT id FROM messages').get()?.id);
  const job = {
    channel: 'whatsapp' as const,
    kind: 'reply' as const,
    conversationId: id,
    tenantId: 'a',
    phoneNumberId: phoneId,
    from: phone,
    triggerMessageId,
  };
  db.sqlite
    .prepare(`INSERT INTO channel_reply_runs(conversation_id,trigger_message_id,reply_epoch,lease_token,lease_until,updated_at)
    VALUES(?,?,0,'one',?,?)`)
    .run(id, triggerMessageId, Date.now() + 60_000, Date.now());
  const run = {
    reply_epoch: 0,
    lease_token: 'wrong',
    delivery_json: null,
    confirmed_parts: 0,
    sending_part: null,
  };
  await finishReply(env.DB, job, run, { throughTrigger: true, handoff: 'Transferir' });
  assert.equal(
    db.sqlite
      .prepare("SELECT count(*) AS n FROM integration_deliveries WHERE event_name='ai.handoff'")
      .get()?.n,
    0,
  );
  await finishReply(
    env.DB,
    job,
    { ...run, lease_token: 'one' },
    { throughTrigger: true, handoff: 'Transferir' },
  );
  assert.equal(
    db.sqlite
      .prepare("SELECT count(*) AS n FROM integration_deliveries WHERE event_name='ai.handoff'")
      .get()?.n,
    1,
  );

  const professional = {
    lastInsertRowid: seedPersonWithSchedule(db.sqlite, 'a', {
      name: 'Equipe',
      workingDays: '[0,1,2,3,4,5,6]',
      startHour: '08:00',
      endHour: '18:00',
    }),
  };
  seedCatalogFixture(db.sqlite, 'a', [
    {
      id: 'consulta',
      kind: 'service',
      modality: 'presencial',
      name: 'Consulta',
      duration: '30 min',
    },
  ]);
  const booked = await owner('/api/appointments', 'POST', {
    conversationId: id,
    contactName: 'Contato',
    serviceId: 'consulta',
    scheduledAt: '2031-01-06 09:00',
    status: 'scheduled',
    professionalId: Number(professional.lastInsertRowid),
  });
  assert.equal(booked.status, 200);
  const { id: appointmentId } = (await booked.json()) as any;
  assert.equal(
    db.sqlite
      .prepare('SELECT origin_conversation_id FROM appointments WHERE id=?')
      .get(appointmentId)?.origin_conversation_id,
    id,
  );
  await Promise.all([
    updateAppointmentStatus(env.DB, 'a', appointmentId, 'confirmed', 'ai'),
    updateAppointmentDetails(env.DB, 'a', appointmentId, {
      status: 'confirmed',
      notes: 'Salva após confirmar',
    }),
  ]);
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT count(*) AS n FROM integration_deliveries WHERE event_name='appointment.created'",
      )
      .get()?.n,
    1,
  );
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT count(*) AS n FROM integration_deliveries WHERE event_name='appointment.confirmed'",
      )
      .get()?.n,
    1,
  );
  const appointment = db.sqlite
    .prepare('SELECT confirmed_by,notes FROM appointments WHERE id=?')
    .get(appointmentId);
  assert.deepEqual({ ...appointment }, { confirmed_by: 'ai', notes: 'Salva após confirmar' });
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
  const owner = await login(db, env, 'owner');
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

test('T27 • cada conversão e teste usa o número, a chave e o conjunto da conversa, mesmo com duas WABAs', async (t) => {
  const { db, env } = setup();
  t.after(() => db.sqlite.close());
  const owner = await login(db, env, 'owner');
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
