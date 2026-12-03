import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { extractInstagramJobs } from '../../src/channels';
import { resumeUnansweredHandoffs } from '../../src/channels/core/ai-auto-resume';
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
          event({ mid: 'app', is_echo: true, text: 'Oi, aqui é a Bia' }),
          event({ mid: 'photo', is_echo: true, attachments: [{ type: 'image', payload: {} }] }),
          event({ mid: 'gone', is_echo: true, is_deleted: true, text: 'Oi' }),
          event({ mid: 'fake', is_echo: true, text: 'Oi' }, contact, account),
        ],
      },
    ],
  });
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
  db.sqlite
    .prepare(`INSERT INTO tenants(id,name,phone_number_id) VALUES('t','Studio','unconfigured:t')`)
    .run();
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

  assert.deepEqual(await recordInstagramEcho(env, echo('pazo')), { recorded: false });
  assert.deepEqual(await recordInstagramEcho(env, echo('new-contact', '3003')), {
    recorded: false,
  });
  assert.deepEqual(await recordInstagramEcho(env, { ...echo('stale'), connectionVersion: -1 }), {
    recorded: false,
  });
  assert.deepEqual(await recordInstagramEcho(env, echo('app')), { recorded: true });
  assert.deepEqual(await recordInstagramEcho(env, echo('app')), { recorded: false });
  assert.deepEqual(
    {
      ...db.sqlite
        .prepare(
          "SELECT direction,body,wa_origin,created_at FROM messages WHERE external_message_id='app'",
        )
        .get(),
    },
    {
      direction: 'out',
      body: 'Oi, aqui é a Bia',
      wa_origin: 'business_app',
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
