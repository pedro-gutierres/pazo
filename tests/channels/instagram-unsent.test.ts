import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { extractInstagramJobs } from '../../src/channels';
import { processJob } from '../../src/channels/core/pipeline';
import type { ChannelPipelineRuntime } from '../../src/channels/core/pipeline';
import type { Env, InstagramInboundJob } from '../../src/shared/types';
import { MockD1Database } from '../helpers/d1-mock';

const account = '1001';
const contact = '2002';

test('Mensagem apagada pelo contato vira job; a apagada pela conta não', () => {
  const event = (message: object, sender = contact, recipient = account) => ({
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
          event({ mid: 'gone', is_deleted: true }),
          event({ mid: 'mine', is_deleted: true, is_echo: true }, account, contact),
          event({ mid: '', is_deleted: true }),
          event({ mid: 'kept', text: 'Oi' }),
        ],
      },
    ],
  });
  assert.deepEqual(
    jobs.map((job) => [job.externalMessageId, job.externalContactId, job.unsent ?? false]),
    [
      ['gone', contact, true],
      ['kept', contact, false],
    ],
  );
});

test('Mensagem apagada pelo contato perde texto e mídia no Pazo', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite.prepare(`INSERT INTO tenants(id,name) VALUES('t','Studio')`).run();
  db.sqlite.prepare(`INSERT INTO tenants(id,name) VALUES('other','Outro')`).run();
  const accountId = Number(
    db.sqlite
      .prepare(
        `INSERT INTO channel_accounts(tenant_id,channel,external_account_id,access_token_enc,connected_at)
        VALUES('t','instagram',?,'enc','2026-12-01T00:00:00Z')`,
      )
      .run(account).lastInsertRowid,
  );
  db.sqlite
    .prepare(
      `INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id)
      VALUES('c','t','instagram',?,?)`,
    )
    .run(accountId, contact);
  const insert =
    db.sqlite.prepare(`INSERT INTO messages(tenant_id,channel,channel_account_id,conversation_id,
      external_contact_id,direction,external_message_id,body,status,media_key,media_mime,media_type,
      media_prepared,media_lease_token)
    VALUES('t','instagram',?,'c',?,?,?,?,'received',?,?,?,?,?)`);
  const photo = Number(
    insert.run(
      accountId,
      contact,
      'in',
      'photo',
      'Olha meu endereço',
      'ig/1.jpg',
      'image/jpeg',
      'image',
      0,
      'lease',
    ).lastInsertRowid,
  );
  db.sqlite
    .prepare(
      `INSERT INTO message_attachments(message_id,position,media_key,media_mime,media_type)
      VALUES(?,1,'ig/2.jpg','image/jpeg','image')`,
    )
    .run(photo);
  insert.run(accountId, contact, 'out', 'reply', 'Recebi!', null, null, null, 1, null);

  const deleted: string[][] = [];
  const env = {
    DB: db as unknown as D1Database,
    MEDIA_BUCKET: { delete: async (keys: string[]) => void deleted.push(keys) },
  } as unknown as Env;
  const job = (mid: string, tenantId = 't'): InstagramInboundJob => ({
    channel: 'instagram',
    externalAccountId: account,
    externalContactId: contact,
    externalMessageId: mid,
    timestampMs: Date.parse('2026-12-03T10:00:00Z'),
    text: null,
    attachments: [],
    unsent: true,
    tenantId,
    channelAccountId: accountId,
    connectionVersion: 1,
  });
  const runtime = {} as ChannelPipelineRuntime;

  await processJob(job('photo', 'other'), env, 1, runtime);
  await processJob(job('reply'), env, 1, runtime);
  await processJob(job('missing'), env, 1, runtime);
  assert.deepEqual(deleted, []);

  await processJob(job('photo'), env, 1, runtime);
  assert.deepEqual(deleted, [['ig/1.jpg', 'ig/2.jpg']]);
  assert.deepEqual(
    db.sqlite
      .prepare(
        'SELECT external_message_id AS id,body,media_key,media_lease_token FROM messages ORDER BY id',
      )
      .all()
      .map((row) => ({ ...row })),
    [
      {
        id: 'photo',
        body: '[Mensagem apagada pelo cliente]',
        media_key: null,
        media_lease_token: null,
      },
      {
        id: 'reply',
        body: 'Recebi!',
        media_key: null,
        media_lease_token: null,
      },
    ],
  );
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM message_attachments').get()!.n, 0);
});
