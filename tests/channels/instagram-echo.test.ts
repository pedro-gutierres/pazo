import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {
  channelMessages,
  conversationForTenant,
  extractInstagramJobs,
  recordInstagramInbound,
} from '../../src/channels';
import { resumeUnansweredHandoffs } from '../../src/channels/core/ai-auto-resume';
import { downloadInstagramMedia } from '../../src/channels/instagram/instagram';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { recordInstagramEcho } from '../../src/channels/instagram/instagram-echo';
import type { Env, InstagramInboundJob } from '../../src/shared/types';
import { MockD1Database } from '../helpers/d1-mock';

const account = '1001';
const contact = '2002';

test('Echo do Instagram vira job só quando a própria conta envia ao contato', () => {
  const event = (message: object, sender = account, recipient = contact) => ({
    sender: { id: sender },
    recipient: { id: recipient },
    timestamp: 1_700_000_000_000,
    message,
  });
  const jobs = extractInstagramJobs({
    object: 'instagram',
    entry: [
      {
        id: account,
        messaging: [
          event({
            mid: 'app',
            is_echo: true,
            reply_to: { mid: 'incoming' },
            text: 'Oi, aqui é a Bia',
          }),
          event({ mid: 'photo', is_echo: true, attachments: [{ type: 'image', payload: {} }] }),
          event({ mid: 'gone', is_echo: true, is_deleted: true, text: 'Oi' }),
          event({ mid: 'fake', is_echo: true, text: 'Oi' }, contact, account),
        ],
      },
    ],
  });
  assert.equal(jobs[0]?.replyToExternalId, 'incoming');
  assert.deepEqual(
    jobs.map((job) => [job.externalMessageId, job.externalContactId, job.text, job.echo]),
    [
      ['app', contact, 'Oi, aqui é a Bia', true],
      ['photo', contact, 'Mídia enviada pelo app do Instagram', true],
    ],
  );
});

test('Resposta pelo app do Instagram fica na conversa e segura a volta da IA; o que o Pazo enviou é ignorado', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite.prepare(`INSERT INTO tenants(id,name) VALUES('t','Studio')`).run();
  const accountId = Number(
    db.sqlite
      .prepare(`INSERT INTO channel_accounts(tenant_id,channel,external_account_id,access_token_enc,connected_at)
        VALUES('t','instagram',?,'enc','2026-12-01T00:00:00Z')`)
      .run(account).lastInsertRowid,
  );
  const version = Number(
    db.sqlite.prepare('SELECT connection_version FROM channel_accounts WHERE id=?').get(accountId)!
      .connection_version,
  );
  db.sqlite
    .prepare(`INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,
      ai_paused,handoff_reason,handoff_at,ai_resume_at)
      VALUES('c','t','instagram',?,?,1,'Quer falar com alguém','2026-12-03T07:00:00.000Z','2026-12-03T19:00:00.000Z')`)
    .run(accountId, contact);
  db.sqlite
    .prepare(`INSERT INTO messages(tenant_id,channel,channel_account_id,conversation_id,external_contact_id,
      direction,external_message_id,body,status) VALUES('t','instagram',?,'c',?,'out','pazo','Vou chamar a equipe','sent')`)
    .run(accountId, contact);
  const env = { DB: db as unknown as D1Database } as Env;
  const echo = (mid: string, other = contact): InstagramInboundJob => ({
    channel: 'instagram',
    externalAccountId: account,
    externalContactId: other,
    externalMessageId: mid,
    timestampMs: Date.parse('2026-12-03T10:00:00Z'),
    text: 'Oi, aqui é a Bia',
    attachments: [],
    echo: true,
    tenantId: 't',
    channelAccountId: accountId,
    connectionVersion: version,
  });

  assert.deepEqual(await recordInstagramEcho(env, echo('pazo'), getTenantById), {
    recorded: false,
  });
  assert.deepEqual(await recordInstagramEcho(env, echo('new-contact', '3003'), getTenantById), {
    recorded: false,
  });
  assert.deepEqual(
    await recordInstagramEcho(env, { ...echo('stale'), connectionVersion: -1 }, getTenantById),
    {
      recorded: false,
    },
  );
  assert.deepEqual(
    await recordInstagramEcho(
      env,
      { ...echo('app'), replyToExternalId: 'incoming' },
      getTenantById,
    ),
    { recorded: true },
  );
  assert.equal(
    db.sqlite
      .prepare("SELECT reply_to_external_id FROM messages WHERE external_message_id='app'")
      .get()?.reply_to_external_id,
    'incoming',
  );
  assert.deepEqual(await recordInstagramEcho(env, echo('app'), getTenantById), { recorded: false });
  const page = await channelMessages(env.DB, 't', 'instagram', 'c');
  assert.partialDeepStrictEqual(page?.messages.at(-1), { message_origin: 'business_app' });
  assert.deepEqual(
    {
      ...db.sqlite
        .prepare(
          "SELECT direction,body,message_origin,created_at FROM messages WHERE external_message_id='app'",
        )
        .get(),
    },
    {
      direction: 'out',
      body: 'Oi, aqui é a Bia',
      message_origin: 'business_app',
      created_at: '2026-12-03 10:00:00',
    },
  );

  assert.deepEqual(await resumeUnansweredHandoffs(env.DB, Date.parse('2026-12-03T20:00:00Z')), {
    resumed: 0,
  });
  assert.equal(
    db.sqlite.prepare("SELECT ai_paused FROM conversations WHERE id='c'").get()!.ai_paused,
    1,
  );
});

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);

function mockFetch(routes: Record<string, () => Response>) {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const route = routes[url];
    if (!route) throw new Error(`unexpected fetch ${url}`);
    return route();
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = original) };
}

test('Mídia do Instagram segue redirecionamento da Meta e reconhece o tipo pelos bytes', async () => {
  const net = mockFetch({
    'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1': () =>
      new Response(null, {
        status: 302,
        headers: { location: 'https://scontent.cdninstagram.com/p.jpg' },
      }),
    'https://scontent.cdninstagram.com/p.jpg': () =>
      new Response(jpeg, { headers: { 'content-type': 'application/octet-stream' } }),
    'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=2': () =>
      new Response(null, { status: 302, headers: { location: 'https://evil.example/p.jpg' } }),
  });
  try {
    const media = await downloadInstagramMedia({
      type: 'image',
      url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1',
    });
    assert.equal(media.mimeType, 'image/jpeg');
    assert.equal(media.bytes.byteLength, jpeg.byteLength);
    await assert.rejects(
      downloadInstagramMedia({
        type: 'image',
        url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=2',
      }),
      /redirect_origin/,
    );
    await assert.rejects(
      downloadInstagramMedia({
        type: 'audio',
        url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1',
      }),
      /type_application\/octet-stream/,
    );
    assert.ok(!net.calls.includes('https://evil.example/p.jpg'));
  } finally {
    net.restore();
  }
});

test('Foto enviada pelo app do Instagram é copiada para a conversa', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite.prepare(`INSERT INTO tenants(id,name) VALUES('t','Studio')`).run();
  const accountId = Number(
    db.sqlite
      .prepare(`INSERT INTO channel_accounts(tenant_id,channel,external_account_id,access_token_enc,connected_at)
        VALUES('t','instagram',?,'enc','2026-12-01T00:00:00Z')`)
      .run(account).lastInsertRowid,
  );
  const version = Number(
    db.sqlite.prepare('SELECT connection_version FROM channel_accounts WHERE id=?').get(accountId)!
      .connection_version,
  );
  db.sqlite
    .prepare(`INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id)
      VALUES('c','t','instagram',?,?)`)
    .run(accountId, contact);
  const stored = new Map<string, unknown>();
  const env = {
    DB: db as unknown as D1Database,
    MEDIA_BUCKET: { put: async (key: string, bytes: unknown) => void stored.set(key, bytes) },
  } as unknown as Env;
  const net = mockFetch({
    'https://scontent.cdninstagram.com/team.jpg': () =>
      new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }),
  });
  try {
    const job: InstagramInboundJob = {
      channel: 'instagram',
      externalAccountId: account,
      externalContactId: contact,
      externalMessageId: 'team-photo',
      timestampMs: Date.parse('2026-12-03T10:00:00Z'),
      text: null,
      attachments: [{ type: 'image', url: 'https://scontent.cdninstagram.com/team.jpg' }],
      echo: true,
      tenantId: 't',
      channelAccountId: accountId,
      connectionVersion: version,
    };
    assert.deepEqual(await recordInstagramEcho(env, job, getTenantById), { recorded: true });
    const row = {
      ...db.sqlite
        .prepare(
          "SELECT body,media_type,media_mime,media_key,media_prepared,message_origin FROM messages WHERE external_message_id='team-photo'",
        )
        .get(),
    } as Record<string, unknown>;
    assert.equal(row.body, '[Imagem enviada]');
    assert.equal(row.media_type, 'image');
    assert.equal(row.media_mime, 'image/jpeg');
    assert.equal(row.media_prepared, 1);
    assert.equal(row.message_origin, 'business_app');
    assert.ok(stored.has(String(row.media_key)));
  } finally {
    net.restore();
  }
});

test('Quando o link do webhook devolve uma página, a foto vem pelo link da API da Meta', async () => {
  const { prepareInstagramMedia } = await import('../../src/channels/core/inbound');
  const stored = new Map<string, unknown>();
  const env = {
    MEDIA_BUCKET: { put: async (key: string, bytes: unknown) => void stored.set(key, bytes) },
  } as unknown as Env;
  const net = mockFetch({
    'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=9': () =>
      new Response('<html>login</html>', { headers: { 'content-type': 'text/html' } }),
    'https://graph.facebook.com/v27.0/mid-9?fields=attachments': () =>
      Response.json({
        attachments: {
          data: [
            {
              mime_type: 'image/jpeg',
              image_data: { url: 'https://scontent.xx.fbcdn.net/v/p.jpg' },
            },
          ],
        },
      }),
    'https://scontent.xx.fbcdn.net/v/p.jpg': () =>
      new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }),
  });
  try {
    const job = {
      channel: 'instagram',
      externalAccountId: account,
      externalContactId: contact,
      externalMessageId: 'mid-9',
      timestampMs: Date.parse('2026-12-03T10:00:00Z'),
      text: null,
      attachments: [
        { type: 'image', url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=9' },
      ],
      tenantId: 't',
      channelAccountId: 1,
      connectionVersion: 1,
    } as InstagramInboundJob;
    const tenant = { id: 't' } as Parameters<typeof prepareInstagramMedia>[1];
    const media = await prepareInstagramMedia(
      env,
      tenant,
      job,
      9,
      '[Imagem recebida]',
      async () => 'token',
    );
    assert.equal(media.type, 'image');
    assert.equal(media.mime, 'image/jpeg');
    assert.ok(stored.has(media.key!));
    const withoutToken = await prepareInstagramMedia(
      env,
      tenant,
      job,
      10,
      '[Imagem recebida]',
      async () => null,
    );
    assert.equal(withoutToken.key, undefined);
  } finally {
    net.restore();
  }
});

test('Download do Instagram se identifica e manda o token só ao servidor de mídia da Meta', async () => {
  const original = globalThis.fetch;
  const seen: [string, string | null][] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    assert.match(headers.get('user-agent') ?? '', /Pazo/);
    seen.push([url, headers.get('authorization')]);
    if (url.startsWith('https://lookaside.fbsbx.com/'))
      return new Response(null, {
        status: 302,
        headers: { location: 'https://scontent.xx.fbcdn.net/v/p.jpg' },
      });
    return new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
  }) as typeof fetch;
  try {
    const media = await downloadInstagramMedia(
      { type: 'image', url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=7' },
      'token-123',
    );
    assert.equal(media.mimeType, 'image/jpeg');
    assert.deepEqual(seen, [
      ['https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=7', 'Bearer token-123'],
      ['https://scontent.xx.fbcdn.net/v/p.jpg', null],
    ]);
  } finally {
    globalThis.fetch = original;
  }
});

test('DM atrasada não agenda resposta quando a equipe já respondeu pelo Instagram', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite.exec(`
    INSERT INTO tenants(id,name) VALUES ('t','Studio');
    INSERT INTO channel_accounts(id,tenant_id,channel,external_account_id,access_token_enc,ai_enabled)
      VALUES(1,'t','instagram','1001','enc',1),(2,'t','instagram','1002','enc',1);
    INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id)
      SELECT 'c'||id,tenant_id,channel,id,'2002' FROM channel_accounts;
    INSERT INTO messages(tenant_id,channel,channel_account_id,conversation_id,direction,external_message_id,message_origin,reply_to_external_id,created_at)
      VALUES('t','instagram',1,'c1','out','app','business_app','dm','2026-01-01 11:00:00');
  `);
  const d1 = db as unknown as D1Database;
  async function receive(channelAccountId: number, externalMessageId: string) {
    const conversation = await conversationForTenant(d1, 't', 'instagram', 'c' + channelAccountId);
    assert.ok(conversation);
    const job: InstagramInboundJob = {
      channel: 'instagram',
      tenantId: 't',
      channelAccountId,
      connectionVersion: 0,
      externalAccountId: String(1000 + channelAccountId),
      externalContactId: contact,
      externalMessageId,
      text: 'Oi',
      timestampMs: Date.parse('2026-01-01T10:00:00Z'),
      attachments: [],
    };
    return (await recordInstagramInbound(d1, conversation, job, job.text, Date.now(), true, 0))
      ?.status;
  }
  assert.equal(await receive(1, 'dm'), 'answered');
  assert.equal(await receive(1, 'dm'), 'answered');
  assert.equal(
    db.sqlite.prepare("SELECT reply_scheduled_for FROM conversations WHERE id='c1'").get()
      ?.reply_scheduled_for,
    null,
  );
  assert.equal(await receive(1, 'other'), 'received');
  assert.equal(await receive(2, 'dm'), 'received');
});
