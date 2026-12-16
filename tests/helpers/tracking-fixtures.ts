import { recordWhatsAppInbound } from '../../src/channels';
import type { Env, InboundJob } from '../../src/shared/types';
import type { MockD1Database } from './d1-mock';
import { connectWhatsAppFixture } from './whatsapp-fixtures';
import { testDb } from './fixtures';
import { ensureConversation } from './conversation-fixtures';

export const phoneId = '123456789';

export const phone = '5511999887766';

export const events = '/api/workspace/tracking';

export const hooks = '/api/workspace/webhooks';

export const chats = '/api/channels/whatsapp/conversations';

export const second = () => Math.floor(Date.now() / 1000);

export const recordedEvents = [
  'lead.created',
  'ai.handoff',
  'appointment.created',
  'appointment.confirmed',
  'conversion.recorded',
];

export const rules = [
  { id: 'r1', matchText: 'CÓDIGO 42', sourceLabel: 'Pesquisa', campaignLabel: 'Busca de maio' },
];

export function seedWorkspace(db: MockD1Database, id = 'a') {
  db.sqlite.prepare('INSERT INTO tenants(id,name) VALUES(?,?)').run(id, id);
  db.sqlite
    .prepare(`INSERT INTO business_addons(tenant_id,addon) VALUES(?,'crm'),(?,'tracking')`)
    .run(id, id);
  connectWhatsAppFixture(db.sqlite, id, {
    phone: id === 'a' ? phoneId : '987654321',
    waba: '55555',
  });
}

export function setup() {
  const db = testDb();
  seedWorkspace(db);
  const env = {
    DB: db as unknown as D1Database,
    AUTH_SECRET: 'test-auth-secret-sufficient-length',
    TOKEN_ENCRYPTION_KEY: 'test-key-for-tracking',
    GRAPH_VERSION: 'v26.0',
  } as Env;
  return { db, env };
}

export async function inbound(env: Env, messageId: string, fields: Partial<InboundJob> = {}) {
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

export function addHook(db: MockD1Database, url = 'https://8.8.8.8/receiver') {
  db.sqlite
    .prepare(
      "INSERT INTO workspace_webhooks(id,tenant_id,name,url,events_json) VALUES('hook','a','Hook',?,?)",
    )
    .run(url, JSON.stringify(recordedEvents));
}
