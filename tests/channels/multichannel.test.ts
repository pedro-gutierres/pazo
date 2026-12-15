import {
  handoffRule,
  seedRule,
  claudeText,
  claudeToolUse,
  lastToolResult,
} from '../helpers/rule-fixtures';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { MockD1Database } from '../helpers/d1-mock';
import { assertNotFoundWithoutChanges } from '../helpers/tenant-access';
import { patchTenantConfig, isCrucialConfigComplete } from '../../src/account';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { createAppointmentFromConversation } from '../../src/agenda';
import {
  getAccountChannelSettings,
  connectedInstagramByExternalId,
  invalidateInstagramCredential,
  flushOperationalAlerts,
  instagramLinkedPage,
  patchAccountChannelSettings,
} from '../../src/channels';
import {
  loadConsultiveRuleForProfile,
  upsertConsultiveProfileRuleStatement,
} from '../../src/rules';
import {
  ensureConversation,
  claimChannelInbound,
  channelMessages,
  listChannelConversations,
  channelSyncState,
  setChannelAiPaused,
  conversationForTenant,
} from '../../src/channels';
import { handleChannelConversationApi } from '../../src/routes/conversations-routes';
import { buildSystemPromptParts } from '../../src/attendance/prompt';
import worker, { runDayBeforeConfirmations } from '../../src/index';
import {
  createSessionToken,
  decryptEncryptedTenantTokenForEnv,
  encryptTenantTokenForEnv,
} from '../../src/account/auth';
import type { Env, QueueJob } from '../../src/shared/types';

import {
  extractInstagramJobs,
  hexBytes,
  instagramWindowMs,
  splitInstagramText,
} from '../../src/channels';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

const migrations = path.resolve('migrations');
function setup() {
  const db = new MockD1Database();
  db.applyMigrations(migrations);
  return db;
}

test('business and channel saves preserve each other and the prompt uses funnel behavior', async () => {
  const db = setup();
  const initial = {
    business_name: 'Uma clínica',
    hours: 'Segunda 09h',
  };
  await db
    .prepare(
      "INSERT INTO tenants(id,name,business_profile,preset_id) VALUES(?1,?2,?3,'consultive_leads')",
    )
    .bind('a', 'Uma clínica', JSON.stringify(initial))
    .run();
  seedCatalogFixture(db.sqlite, 'a', [{ id: 'consulta', name: 'Consulta', duration: '30 min' }]);
  const accountId = connectWhatsAppFixture(db.sqlite, 'a', { phone: 'phone-a' });
  const ruleId = await seedRule(db as any, 'a', {
    ...handoffRule,
    behavior: { tone: 'tecnico', voice_replies: true },
  });
  await upsertConsultiveProfileRuleStatement(db as any, {
    tenantId: 'a',
    attendanceId: 'default',
    ruleId,
    allowCatalogActions: false,
    expectedProfileRevision: 1,
  }).run();
  await patchAccountChannelSettings(db as any, {
    tenantId: 'a',
    channel: 'whatsapp',
    channelAccountId: accountId,
    typingIndicator: true,
    expectedRevision: null,
  });
  const afterBusiness = await patchTenantConfig(db as any, 'a', {
    service_location_details: 'No endereço do negócio.',
    address: 'Rua Nova',
    business_name: 'Novo nome',
  });
  const settings = await getAccountChannelSettings(db as any, 'a', 'whatsapp', accountId);
  const loadedTenant = (await getTenantById(db as any, 'a'))!;
  assert.equal(settings?.typing_indicator, true);
  assert.equal(afterBusiness.address, 'Rua Nova');
  assert.equal(afterBusiness.business_name, 'Novo nome');
  assert.equal(
    (await db.prepare('SELECT name FROM tenants WHERE id=?1').bind('a').first<any>()).name,
    'Uma clínica',
  );
  assert.equal(isCrucialConfigComplete(afterBusiness, undefined, loadedTenant.catalog), true);
  const rule = await loadConsultiveRuleForProfile(db as any, 'a', 'default');
  const prompt = buildSystemPromptParts(
    afterBusiness,
    {
      nowBrasiliaStr: 'agora',
      catalog: loadedTenant.catalog,
      rule,
    },
    'whatsapp',
  ).staticPrompt;
  assert.ok(
    prompt.indexOf('INFORMAÇÕES E POLÍTICAS DO NEGÓCIO') <
      prompt.indexOf('O QUE FAZER NESTA CONVERSA'),
  );
  assert.ok(prompt.includes('Rua Nova'));
  assert.ok(prompt.includes('técnico e seguro'));
  assert.equal(rule?.behavior?.voice_replies, true);
});

test('inbox cursor, search and direct lookup remain scoped to the workspace and channel', async () => {
  const db = setup();
  const env = { DB: db } as unknown as Env;
  for (const id of ['page-a', 'page-b']) {
    await db.prepare('INSERT INTO tenants(id,name) VALUES(?1,?1)').bind(id).run();
    connectWhatsAppFixture(db.sqlite, id, { phone: id + '-phone' });
  }
  const call = (suffix = '', tenant = 'page-a', channel = 'whatsapp') => {
    const url = new URL('https://pazo.dev/api/channels/' + channel + '/conversations' + suffix);
    return handleChannelConversationApi(
      new Request(url),
      env,
      tenant,
      channel,
      url.pathname.split('/').slice(5),
    );
  };

  const phoneRequest = () =>
    handleChannelConversationApi(
      new Request('https://pazo.dev', {
        method: 'POST',
        body: JSON.stringify({ phone: '+55 (11) 98765-4321' }),
      }),
      env,
      'page-a',
      'whatsapp',
      ['contacts'],
    );
  const opened = (await (await phoneRequest()).json()) as { conversation_id: string };
  const repeated = await (await phoneRequest()).json();
  assert.deepEqual(repeated, opened);
  const dated = [];
  for (let i = 0; i < 52; i++) {
    const row = await ensureConversation(
      env.DB,
      'page-a',
      'whatsapp',
      'page-a-phone',
      'contact-' + i,
    );
    await claimChannelInbound(env.DB, row, 'inbox-' + i, 'mensagem');
    dated.unshift(row.id);
  }
  await env.DB.prepare("UPDATE messages SET created_at='2026-01-01 12:00:00'").run();

  const first = (await (await call()).json()) as {
    conversations: { id: string }[];
    next_cursor: string;
  };
  assert.deepEqual(
    first.conversations.map((row) => row.id),
    dated.slice(0, 50),
  );
  const second = (await (
    await call('?' + new URLSearchParams({ cursor: first.next_cursor }))
  ).json()) as typeof first;
  assert.deepEqual(
    second.conversations.map((row) => row.id),
    [...dated.slice(50), opened.conversation_id],
  );
  assert.equal(second.next_cursor, null);
  await env.DB.prepare(
    "UPDATE contacts SET name='Ágata [*]' WHERE id=(SELECT contact_id FROM conversations WHERE id=?1)",
  )
    .bind(opened.conversation_id)
    .run();
  const byName = (await (
    await call('?' + new URLSearchParams({ q: 'ágata [*]' }))
  ).json()) as typeof first;
  assert.deepEqual(
    byName.conversations.map((row) => row.id),
    [opened.conversation_id],
  );
  const search = (await (await call('?q=5511987654321')).json()) as typeof first;
  assert.deepEqual(
    search.conversations.map((row) => row.id),
    [opened.conversation_id],
  );
  assert.equal((await call('/' + opened.conversation_id)).status, 200);
  await assertNotFoundWithoutChanges(
    db,
    () => call('/' + opened.conversation_id, 'page-b'),
    'Leitura direta de conversa de outro negócio',
  );
  assert.equal((await call('/' + opened.conversation_id, 'page-a', 'instagram')).status, 404);
  assert.equal((await call('?cursor=invalid')).status, 400);
});

test('Instagram conversation only shows up once its first message is saved', async () => {
  const db = setup();
  db.sqlite.exec(`INSERT INTO tenants(id,name,business_profile) VALUES ('a','a','{"business_name":"a"}');
    INSERT INTO channel_accounts(tenant_id,channel,external_account_id,status,access_token_enc)
    VALUES ('a','instagram','ig-a','connected','token');`);
  const conversation = await ensureConversation(db as any, 'a', 'instagram', 'ig-a', 'cliente');
  assert.equal((await listChannelConversations(db as any, 'a', 'instagram')).length, 0);
  await claimChannelInbound(db as any, conversation, 'mid-1', 'Oi');
  assert.equal((await listChannelConversations(db as any, 'a', 'instagram')).length, 1);
});

test('conversation identity isolates businesses, channels and two accounts of one channel', async () => {
  const db = setup();
  for (const [id, phone] of [
    ['a', 'phone-a'],
    ['b', 'phone-b'],
  ]) {
    await db
      .prepare('INSERT INTO tenants(id,name,business_profile) VALUES(?1,?2,?3)')
      .bind(id, id, JSON.stringify({ business_name: id }))
      .run();
    connectWhatsAppFixture(db.sqlite, id, { phone });
  }
  connectWhatsAppFixture(db.sqlite, 'a', { phone: 'phone-a2', status: 'disconnected' });
  const a1 = await ensureConversation(db as any, 'a', 'whatsapp', 'phone-a', 'same');
  const a2 = await ensureConversation(db as any, 'a', 'whatsapp', 'phone-a2', 'same');
  const ig = await ensureConversation(db as any, 'a', 'instagram', 'ig-a', 'same');
  const b = await ensureConversation(db as any, 'b', 'whatsapp', 'phone-b', 'same');
  assert.equal(new Set([a1.id, a2.id, ig.id, b.id]).size, 4);
  assert.equal(await claimChannelInbound(db as any, a1, 'wa-1', 'WhatsApp A1'), 'new');
  assert.equal(await claimChannelInbound(db as any, a2, 'wa-2', 'WhatsApp A2'), 'new');
  assert.equal(await claimChannelInbound(db as any, ig, 'provider-1', 'Instagram'), 'new');
  assert.equal(await claimChannelInbound(db as any, ig, 'provider-1', 'Instagram'), 'retry');
  assert.equal(await claimChannelInbound(db as any, b, 'wa-3', 'WhatsApp B'), 'new');
  assert.equal((await channelMessages(db as any, 'a', 'whatsapp', a1.id))?.messages.length, 1);
  // A conversa do número desconectado fica guardada, mas não aparece no painel.
  assert.equal(await channelMessages(db as any, 'a', 'whatsapp', a2.id), null);
  assert.equal((await listChannelConversations(db as any, 'a', 'whatsapp')).length, 1);
  assert.equal((await listChannelConversations(db as any, 'a', 'instagram')).length, 0);
  assert.equal(await conversationForTenant(db as any, 'b', 'whatsapp', a1.id), null);
  assert.equal(await channelMessages(db as any, 'a', 'whatsapp', ig.id), null);
  assert.equal(await setChannelAiPaused(db as any, 'a', 'whatsapp', a1.id, true), true);
  assert.equal((await conversationForTenant(db as any, 'a', 'whatsapp', a2.id))?.ai_paused, 0);
  assert.ok((await channelSyncState(db as any, 'a', 'whatsapp', a1.id))!.active_latest_id > 0);
  assert.equal(await channelSyncState(db as any, 'a', 'whatsapp', ig.id), null);
  const professional = await db
    .prepare(`INSERT INTO business_people(tenant_id,name) VALUES ('a','Equipe')`)
    .run();
  await db
    .prepare(
      `INSERT INTO agenda_schedules(person_id,tenant_id,working_days,start_hour,end_hour)
       VALUES (?1,'a','[0,1,2,3,4,5,6]','08:00','18:00')`,
    )
    .bind(professional.meta.last_row_id)
    .run();
  assert.equal(
    (
      await createAppointmentFromConversation(
        db as any,
        'a',
        ig.id,
        'Pessoa',
        'Consulta',
        '2027-01-01 09:00',
        'scheduled',
        '',
        '30 min',
        professional.meta.last_row_id,
        'Equipe',
      )
    ).success,
    true,
  );
  const appointment = await db
    .prepare(
      "SELECT contact_phone,origin_channel,origin_conversation_id FROM appointments WHERE tenant_id='a'",
    )
    .first<any>();
  assert.equal(appointment.contact_phone, null);
  assert.equal(appointment.origin_channel, 'instagram');
  assert.equal(appointment.origin_conversation_id, ig.id);
});

test('separate authenticated save routes preserve business and WhatsApp values', async () => {
  const db = setup();
  const initial = {
    business_name: 'Teste',
    hours: 'Segunda 09h',
  };
  await db
    .prepare(
      "INSERT INTO tenants(id,name,business_profile,preset_id) VALUES(?1,?2,?3,'consultive_leads')",
    )
    .bind('tenant', 'Teste', JSON.stringify(initial))
    .run();
  seedCatalogFixture(db.sqlite, 'tenant', [
    { id: 'consulta', name: 'Consulta', duration: '30 min' },
  ]);
  const waAccountId = connectWhatsAppFixture(db.sqlite, 'tenant', { phone: 'phone-tenant' });
  const inserted = await db
    .prepare(
      "INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES('tenant','admin@test.com','hash','Admin','user')",
    )
    .run();
  const userId = inserted.meta.last_row_id;
  await db.prepare("UPDATE tenants SET owner_user_id=?1 WHERE id='tenant'").bind(userId).run();
  const env = {
    DB: db as any,
    AUTH_SECRET: 'test-secret-long-enough',
    INBOX: { send: async () => {} },
    META_APP_SECRETS: 'secret',
  } as Env;
  const session = await createSessionToken(
    { userId, tenantId: 'tenant', email: 'admin@test.com', name: 'Admin', role: 'user' },
    env.AUTH_SECRET,
  );
  const cookie = 'auth_session=' + session;
  const request = (path: string, method: string, body?: unknown) =>
    worker.fetch(
      new Request('https://pazo.test' + path, {
        method,
        headers: { 'X-Requested-With': 'Pazo', cookie, 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      env,
    );
  const ruleId = await seedRule(db as any, 'tenant', handoffRule);
  const profileRule = await request('/api/attendance/profiles/default/rule', 'PUT', {
    ruleId,
    allowCatalogActions: false,
    expectedRevision: 1,
  });
  assert.equal(profileRule.status, 200);
  const channel = await request('/api/channels/whatsapp/config', 'PATCH', {
    channelAccountId: waAccountId,
    expectedRevision: null,
    typing_indicator: true,
  });
  assert.equal(channel.status, 200);
  const business = await request('/api/business/config', 'PATCH', {
    address: 'Rua Um',
    business_name: 'Teste Novo',
  });
  assert.equal(business.status, 200);
  const config = ((await (await request('/api/business/config', 'GET')).json()) as any).config;
  const whatsapp = (
    (await (
      await request(`/api/channels/whatsapp/config?channelAccountId=${waAccountId}`, 'GET')
    ).json()) as any
  ).config;
  assert.equal(config.address, 'Rua Um');
  assert.deepEqual(whatsapp, {
    channelAccountId: waAccountId,
    typing_indicator: true,
    revision: 1,
  });
  assert.equal('channels' in config, false);
  assert.equal('catalog_items' in config, false);
  assert.equal(config.business_name, 'Teste Novo');
  assert.equal(
    (await db.prepare("SELECT name FROM tenants WHERE id='tenant'").first<any>()).name,
    'Teste',
  );
  assert.equal(
    (
      await request('/api/channels/whatsapp/config', 'PATCH', {
        clinical_rules: 'Canal contraditório',
      })
    ).status,
    400,
  );
  assert.equal((await request('/api/business/config', 'PATCH', { tone: 'tecnico' })).status, 400);
});

test('channel conversation API uses IDs and rejects another business or channel', async () => {
  const db = setup();
  for (const id of ['a', 'b']) {
    await db
      .prepare('INSERT INTO tenants(id,name,business_profile) VALUES(?1,?1,?2)')
      .bind(id, JSON.stringify({ business_name: id }))
      .run();
    connectWhatsAppFixture(db.sqlite, id, { phone: 'phone-' + id });
  }
  const a = await ensureConversation(db as any, 'a', 'whatsapp', 'phone-a', 'same');
  const ig = await ensureConversation(db as any, 'a', 'instagram', 'ig-a', 'same');
  const other = await ensureConversation(db as any, 'b', 'whatsapp', 'phone-b', 'same');
  await claimChannelInbound(db as any, a, 'wa-a', 'Olá');
  await claimChannelInbound(db as any, ig, 'ig-a-1', 'Direct');
  await claimChannelInbound(db as any, other, 'wa-b', 'Privado');
  const inserted = await db
    .prepare(
      "INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES('a','a@test.com','hash','A','user')",
    )
    .run();
  await db
    .prepare("UPDATE tenants SET owner_user_id=?1 WHERE id='a'")
    .bind(inserted.meta.last_row_id)
    .run();
  const env = {
    DB: db as any,
    AUTH_SECRET: 'test-secret-long-enough',
    INBOX: { send: async () => {} },
    META_APP_SECRETS: 'secret',
  } as Env;
  const token = await createSessionToken(
    {
      userId: inserted.meta.last_row_id,
      tenantId: 'a',
      email: 'a@test.com',
      name: 'A',
      role: 'user',
    },
    env.AUTH_SECRET,
  );
  const call = (path: string, method = 'GET', body?: unknown) =>
    worker.fetch(
      new Request('https://pazo.test' + path, {
        method,
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: 'auth_session=' + token,
          'content-type': 'application/json',
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      env,
    );
  const list = await call('/api/channels/whatsapp/conversations');
  assert.equal(list.status, 200);
  assert.deepEqual(
    ((await list.json()) as any).conversations.map((c: any) => c.id),
    [a.id],
  );
  const detail = await call(`/api/channels/whatsapp/conversations/${a.id}/messages`);
  assert.equal(((await detail.json()) as any).messages[0].body, 'Olá');
  assert.equal((await call(`/api/channels/whatsapp/conversations/${ig.id}/messages`)).status, 404);
  const foreign = `/api/channels/whatsapp/conversations/${other.id}`;
  for (const route of [
    foreign,
    foreign + '/messages',
    foreign + '/sync',
    '/api/channels/whatsapp/conversations/sync?active_conversation_id=' + other.id,
  ]) {
    await assertNotFoundWithoutChanges(db, () => call(route), 'GET ' + route);
  }
  for (const [suffix, payload] of [
    ['pause', { paused: true }],
    ['send', { text: 'Mensagem manual' }],
  ] as const) {
    const route = foreign + '/' + suffix;
    await assertNotFoundWithoutChanges(db, () => call(route, 'POST', payload), 'POST ' + route);
  }
  const sync = await call(
    `/api/channels/whatsapp/conversations/sync?active_conversation_id=${a.id}&last_id=0`,
  );
  assert.equal(((await sync.json()) as any).has_new_global, true);
  const pause = await call(`/api/channels/whatsapp/conversations/${a.id}/pause`, 'POST', {
    paused: true,
  });
  assert.equal(pause.status, 200);
  assert.equal((await conversationForTenant(db as any, 'a', 'whatsapp', a.id))?.ai_paused, 1);
});

test('WhatsApp conversation API sends, pauses and clears only the selected account', async () => {
  const db = setup();
  const env = {
    DB: db as any,
    AUTH_SECRET: 'test-secret-long-enough',
    TOKEN_ENCRYPTION_KEY: 'test-token-key-multichannel',
    INBOX: { send: async () => {} },
    META_APP_SECRETS: 'secret',
    GRAPH_VERSION: 'v26.0',
  } as Env;
  const encryptedToken = await encryptTenantTokenForEnv('token-test', env);
  await db
    .prepare(
      `INSERT INTO tenants(id,name,business_profile) VALUES('a','A','{"business_name":"A"}')`,
    )
    .run();
  connectWhatsAppFixture(db.sqlite, 'a', { phone: 'phone-current', token: encryptedToken });
  connectWhatsAppFixture(db.sqlite, 'a', { phone: 'phone-previous', status: 'disconnected' });
  const current = await ensureConversation(db as any, 'a', 'whatsapp', 'phone-current', 'same');
  const previous = await ensureConversation(db as any, 'a', 'whatsapp', 'phone-previous', 'same');
  await claimChannelInbound(db as any, current, 'in-current', 'Oi');
  await claimChannelInbound(db as any, previous, 'in-previous', 'Antigo');
  const inserted = await db
    .prepare(
      "INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES('a','a@test.com','hash','A','user')",
    )
    .run();
  await db
    .prepare("UPDATE tenants SET owner_user_id=?1 WHERE id='a'")
    .bind(inserted.meta.last_row_id)
    .run();
  const token = await createSessionToken(
    {
      userId: inserted.meta.last_row_id,
      tenantId: 'a',
      email: 'a@test.com',
      name: 'A',
      role: 'user',
    },
    env.AUTH_SECRET,
  );
  const call = (id: string, action: string, body: unknown) =>
    worker.fetch(
      new Request(`https://pazo.test/api/channels/whatsapp/conversations/${id}/${action}`, {
        method: 'POST',
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: 'auth_session=' + token,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
      env,
    );
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = async (input) => {
    calls.push(String(input));
    return new Response(JSON.stringify({ messages: [{ id: 'out-current' }] }), { status: 200 });
  };
  try {
    const sent = await call(current.id, 'send', { text: 'Olá' });
    assert.equal(sent.status, 200);
    assert.equal(((await sent.json()) as any).channel_sent, true);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes('/phone-current/messages'));
    assert.equal(
      (await conversationForTenant(db as any, 'a', 'whatsapp', current.id))?.ai_paused,
      1,
    );
    // A conversa do número anterior some do painel, mas não é apagada.
    const old = await call(previous.id, 'send', { text: 'Teste' });
    assert.equal(old.status, 404);
    assert.equal(calls.length, 1);
    assert.equal(await channelMessages(db as any, 'a', 'whatsapp', previous.id), null);
    assert.deepEqual(
      (await listChannelConversations(db as any, 'a', 'whatsapp')).map((row) => row.id),
      [current.id],
    );
    db.sqlite.exec(`UPDATE channel_accounts SET status='disconnected' WHERE external_account_id='phone-current';
      UPDATE channel_accounts SET status='connected' WHERE external_account_id='phone-previous';`);
    assert.equal(
      (await channelMessages(db as any, 'a', 'whatsapp', previous.id))?.messages.length,
      1,
    );
  } finally {
    globalThis.fetch = original;
  }
});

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
  // Lote 09: um mesmo negócio pode conectar mais de uma conta Instagram; a posse exclusiva por conta externa continua ativa.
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

test('Linked Page detection reads the Pages assigned to the Business Integration token', async () => {
  const original = globalThis.fetch;
  let scopes: string[] = [];
  let pages: { id: string }[] = [];
  globalThis.fetch = async (input) => {
    const target = new URL(String(input));
    if (target.pathname.endsWith('/debug_token'))
      return Response.json({
        data: { granular_scopes: scopes.map((scope) => ({ scope })) },
      });
    if (target.pathname.endsWith('/assigned_pages')) return Response.json({ data: pages });
    return new Response(null, { status: 500 });
  };
  try {
    scopes = ['instagram_basic', 'instagram_manage_messages'];
    assert.equal(await instagramLinkedPage('token', '100', 'secret'), 'not_requested');
    scopes.push('pages_show_list');
    assert.equal(await instagramLinkedPage('token', '100', 'secret'), 'not_shared');
    pages = [{ id: '2002' }];
    assert.equal(await instagramLinkedPage('token', '100', 'secret'), 'shared');
    scopes = [];
    assert.equal(await instagramLinkedPage('token', '100', 'secret'), 'unknown');
  } finally {
    globalThis.fetch = original;
  }
});

test('Unified Login protects state, binds the initiating workspace and stores only an encrypted token', async () => {
  const db = setup();
  db.sqlite.exec(`INSERT INTO tenants(id,name,slug) VALUES ('a','A','a'),('b','B','b');
    INSERT INTO users(id,tenant_id,email,password_hash,name,role,slug)
      VALUES (1,'a','owner@example.test','hash','Owner','user','account'),
        (2,'a','member@example.test','hash','Member','user','member');
    UPDATE tenants SET owner_user_id=1;
    INSERT INTO account_teams(id,owner_user_id,name,slug) VALUES ('team-a',1,'Equipe A','equipe-a');
    INSERT INTO team_members(id,team_id,user_id,role,all_workspaces) VALUES ('tm-a','team-a',2,'member',0);
    INSERT INTO team_member_workspaces(team_member_id,workspace_id) VALUES ('tm-a','a');`);
  const env = {
    DB: db,
    AUTH_SECRET: 'instagram-test-secret',
    TOKEN_ENCRYPTION_KEY: 'instagram-token-key-test',
    META_APP_ID: '100',
    META_IG_CONFIG_ID: '500',
    META_IG_PAGE_CONFIG_ID: '600',
    META_APP_SECRETS: 'meta-secret',
    IG_VERIFY_TOKEN: 'verify',
    META_IG_REDIRECT_URI: 'https://pazo.test/api/channels/instagram/callback',
  } as unknown as Env;
  const cookie = async (id: number, teamId?: string) =>
    'auth_session=' +
    (await createSessionToken(
      {
        userId: id,
        tenantId: 'b',
        ...(teamId ? { teamId } : {}),
        email: id === 1 ? 'owner@example.test' : 'member@example.test',
        name: 'Test',
        role: 'user',
      },
      env.AUTH_SECRET,
    ));
  const owner = await cookie(1),
    member = await cookie(2, 'team-a');
  const call = (
    part: string,
    session = owner,
    method = 'GET',
    workspace = 'a',
    origin = 'https://pazo.test',
  ) =>
    worker.fetch(
      new Request(origin + '/api/channels/instagram' + part, {
        method,
        headers: { 'X-Requested-With': 'Pazo', cookie: session, 'X-Workspace-Slug': workspace },
      }),
      env,
    );
  assert.equal(
    (await call('/connect/start', member, 'GET', 'a', 'https://equipe-a.pazo.dev')).status,
    403,
  );
  assert.equal(
    (await call('/disconnect', member, 'POST', 'a', 'https://equipe-a.pazo.dev')).status,
    403,
  );
  assert.equal((await call('/connect/start')).status, 400);
  assert.equal((await call('/connect/start?login=whatsapp')).status, 400);
  const statusBefore = (await (await call('/status')).json()) as {
    instagram: { logins: string[]; linked_page: string | null };
  };
  assert.deepEqual(statusBefore.instagram.logins, ['instagram', 'facebook']);
  assert.equal(statusBefore.instagram.linked_page, null);
  const viaFacebook = await call('/connect/start?login=facebook');
  assert.equal(
    new URL(((await viaFacebook.json()) as { url: string }).url).searchParams.get('config_id'),
    '600',
  );
  const start = await call('/connect/start?login=instagram');
  const { url } = (await start.json()) as { url: string };
  const loginUrl = new URL(url);
  assert.equal(loginUrl.searchParams.get('config_id'), '500');
  const state = loginUrl.searchParams.get('state')!;
  assert.ok(
    state && !db.sqlite.prepare('SELECT * FROM oauth_states WHERE state_hash=?').get(state),
  );
  const original = globalThis.fetch;
  const calls: string[] = [];
  let disconnectDuringSubscription = false;
  globalThis.fetch = async (input, init) => {
    const target = new URL(String(input));
    calls.push(target.pathname);
    if (target.pathname.endsWith('/oauth/access_token')) {
      assert.equal(target.searchParams.get('client_secret'), 'meta-secret');
      return Response.json({ access_token: 'portfolio-secret' });
    }
    if (target.pathname.endsWith('/debug_token')) {
      assert.equal(target.searchParams.get('input_token'), 'portfolio-secret');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer 100|meta-secret');
      return Response.json({
        data: {
          granular_scopes: [
            { scope: 'instagram_manage_messages', target_ids: ['1001'] },
            { scope: 'pages_show_list' },
          ],
        },
      });
    }
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer portfolio-secret');
    if (target.pathname.endsWith('/assigned_pages')) return Response.json({ data: [] });
    if (target.pathname.endsWith('/me')) return Response.json({ client_business_id: '77' });
    if (target.pathname.endsWith('/assigned_instagram_accounts'))
      return Response.json({ data: [{ id: '1001', username: 'pazo' }] });
    if (target.pathname.endsWith('/subscribed_apps')) {
      assert.equal(String(init?.body), 'subscribed_fields=messages');
      if (disconnectDuringSubscription) await call('/disconnect', owner, 'POST');
      return Response.json({ success: true });
    }
    assert.ok(target.pathname.endsWith('/1001'));
    return Response.json({ name: 'Pazo', username: 'pazo' });
  };
  try {
    assert.equal((await call('/callback?state=invalid&code=123')).status, 400);
    assert.equal((await call('/callback?state=' + state + '&code=123', member)).status, 401);
    assert.equal(calls.length, 0);
    const result = await call('/callback?state=' + state + '&code=123', owner, 'GET', 'b');
    assert.match(
      result.headers.get('location')!,
      /\/account\/a\?instagram_connection=connected#conexoes\/instagram$/,
    );
    const account = db.sqlite
      .prepare("SELECT * FROM channel_accounts WHERE channel='instagram'")
      .get()!;
    assert.equal(account.tenant_id, 'a');
    assert.equal(account.business_portfolio_id, '77');
    assert.equal(JSON.parse(String(account.metadata_json)).linked_page, 'not_shared');
    const statusAfter = (await (await call('/status')).json()) as {
      instagram: { linked_page: string | null };
    };
    assert.equal(statusAfter.instagram.linked_page, 'not_shared');
    assert.notEqual(account.access_token_enc, 'portfolio-secret');
    assert.equal(
      await decryptEncryptedTenantTokenForEnv(String(account.access_token_enc), env),
      'portfolio-secret',
    );
    assert.equal((await call('/callback?state=' + state + '&code=123')).status, 400);
    assert.equal(calls.filter((path) => path.endsWith('/oauth/access_token')).length, 1);
    const other = await call('/connect/start?login=instagram', owner, 'GET', 'b');
    const otherState = new URL(((await other.json()) as { url: string }).url).searchParams.get(
      'state',
    );
    assert.match(
      (await call('/callback?state=' + otherState + '&code=other')).headers.get('location')!,
      /instagram_connection=conflict/,
    );
    const stopped = await call('/disconnect', owner, 'POST');
    assert.equal(stopped.status, 200);
    assert.equal(
      db.sqlite.prepare('SELECT access_token_enc FROM channel_accounts WHERE id=?').get(account.id)
        ?.access_token_enc,
      null,
    );
    const reconnect = await call('/connect/start?login=instagram');
    const reconnectState = new URL(
      ((await reconnect.json()) as { url: string }).url,
    ).searchParams.get('state')!;
    disconnectDuringSubscription = true;
    const interrupted = await call('/callback?state=' + reconnectState + '&code=valid');
    assert.match(interrupted.headers.get('location')!, /instagram_connection=failed/);
    assert.equal(
      db.sqlite.prepare('SELECT status FROM channel_accounts WHERE id=?').get(account.id)?.status,
      'disconnected',
    );
  } finally {
    globalThis.fetch = original;
  }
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

test('3-screen independent configuration generates accurate prompt', async () => {
  const db = setup();
  const initialConfig = {
    business_name: 'Negócio 3 Telas',
    hours: 'Segunda a Sexta, das 09h às 18h',
  };
  await db
    .prepare('INSERT INTO tenants(id, name, business_profile) VALUES(?1, ?2, ?3)')
    .bind('t-3telas', 'Negócio 3 Telas', JSON.stringify(initialConfig))
    .run();
  seedCatalogFixture(db.sqlite, 't-3telas', [
    {
      id: 'consultoria-premium',
      name: 'Consultoria Premium',
      checked: true,
      duration: '60 min',
      price: '500',
      category: 'Estratégia',
    },
  ]);
  connectWhatsAppFixture(db.sqlite, 't-3telas', { phone: 'phone-3t' });

  // 1. Tela 1 (Dados do Negócio): atualiza dados factuais sem alterar catálogo, playbook nem canal
  const afterTela1 = await patchTenantConfig(db as any, 't-3telas', {
    service_location_details: 'No endereço do negócio.',
    address: 'Av. Paulista, 1000',
    parking: 'Serviço de Valet / Manobrista',
  });
  const loaded = (await getTenantById(db as any, 't-3telas'))!;
  assert.equal(afterTela1.address, 'Av. Paulista, 1000');
  assert.equal(loaded.catalog[0]?.category, 'Estratégia');

  const funnel = {
    ...handoffRule,
    behavior: {
      tone: 'acolhedor' as const,
      response_delay_seconds: 15,
      custom_instructions: 'Sempre mencione o café na recepção.',
    },
    steps: {
      ...handoffRule.steps,
      qualification_questions: ['Qual é o seu objetivo principal?'],
      objections: [{ trigger: 'Achei caro', response: 'Parcelamos em até 12x sem juros.' }],
      faq_items: [{ question: 'Tem estacionamento?', answer: 'Sim, no subsolo com manobrista.' }],
    },
  };
  const promptParts = buildSystemPromptParts(
    afterTela1,
    {
      nowBrasiliaStr: '2026-11-20 10:00',
      catalog: loaded.catalog,
      rule: funnel,
    },
    'whatsapp',
  );
  const fullPrompt = promptParts.staticPrompt;
  assert.ok(fullPrompt.includes('Av. Paulista, 1000'));
  assert.ok(fullPrompt.includes('Consultoria Premium'));
  assert.ok(fullPrompt.includes('PERGUNTAS DE QUALIFICAÇÃO'));
  assert.ok(fullPrompt.includes('Qual é o seu objetivo principal?'));
  assert.ok(fullPrompt.includes('OBJEÇÕES'));
  assert.ok(fullPrompt.includes('Parcelamos em até 12x sem juros.'));
  assert.ok(fullPrompt.includes('BASE DE CONHECIMENTO'));
  assert.ok(fullPrompt.includes('Sim, no subsolo com manobrista.'));
  assert.ok(fullPrompt.includes('responda com a resposta cadastrada'));
  assert.ok(fullPrompt.includes('vem antes de qualquer encaminhamento'));
  assert.ok(fullPrompt.includes('chame perguntar_ao_dono'));
  assert.ok(
    fullPrompt.includes('Falta de informação nunca é motivo para chamar transferir_para_equipe'),
  );
  assert.ok(fullPrompt.includes('Sempre mencione o café na recepção.'));
});

test('Alerta de queda identifica a conta e abre a aba correta de cada canal', async (t) => {
  const db = setup();
  const env = { DB: db, RESEND_API_KEY: 'local' } as unknown as Env;
  db.sqlite.exec(`
    INSERT INTO users(id,tenant_id,email,password_hash,name,slug) VALUES (1,'a','ana@example.test','hash','Ana','ana');
    INSERT INTO tenants(id,name,slug,owner_user_id) VALUES('a','Loja','loja',1),('b','Outro','outro',1);
    INSERT INTO channel_accounts(id,tenant_id,channel,external_account_id,username,status,access_token_enc)
    VALUES (1,'a','whatsapp','123','Wa <loja>','connected','a'),
      (2,'a','instagram','123','Ig <loja>','connected','b'),
      (3,'b','whatsapp','456','Outro','connected','c');
    UPDATE channel_accounts SET health_status='disconnected',health_updated_at=datetime('now') WHERE channel='whatsapp';
  `);
  const instagram = await connectedInstagramByExternalId(env.DB, '123');
  assert.ok(instagram);
  await invalidateInstagramCredential(env.DB, { ...instagram, connection_version: -1 });
  assert.equal(
    db.sqlite.prepare("SELECT id FROM operational_alerts WHERE channel='instagram'").get(),
    undefined,
  );
  await invalidateInstagramCredential(env.DB, instagram);
  const sent: Array<{ subject: string; html: string; to: string[]; key: string }> = [];
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    sent.push({
      ...JSON.parse(String(init.body)),
      key: new Headers(init.headers).get('idempotency-key'),
    });
    return Response.json({ id: 'accepted' });
  });
  await flushOperationalAlerts(env, 'a');
  await flushOperationalAlerts(env, 'a');
  await flushOperationalAlerts(env, 'a');
  assert.equal(sent.length, 2);
  for (const [channel, name, label] of [
    ['whatsapp', 'WhatsApp', 'Wa'],
    ['instagram', 'Instagram', 'Ig'],
  ] as const) {
    const mail = sent.find((item) => item.subject === name + ' desconectado no Pazo');
    assert.ok(mail);
    assert.deepEqual(mail.to, ['ana@example.test']);
    assert.ok(mail.key.startsWith(channel + '-health/'));
    assert.ok(mail.html.includes(name + ' ' + label + ' &lt;loja&gt;'));
    const link = 'https://pazo.dev/ana/loja/conexoes?canal=' + channel;
    assert.ok(mail.html.includes('href="' + link + '"'));
    const res = await worker.fetch(new Request(link), env);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), 'https://pazo.dev/ana/loja#conexoes/' + channel);
  }
  assert.deepEqual(
    db.sqlite
      .prepare('SELECT id FROM channel_accounts WHERE alert_sent_at IS NOT NULL ORDER BY id')
      .all()
      .map((row) => row.id),
    [1, 2],
  );
});
