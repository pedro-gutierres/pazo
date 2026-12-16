import { handoffRule, seedRule } from './rule-fixtures';
import assert from 'node:assert/strict';
import { encryptTenantTokenForEnv } from '../../src/account/auth';
import {
  confirmReplyPart,
  finishReply,
  recordWhatsAppInbound,
  type ReplyRun,
} from '../../src/channels';
import type { MockD1Database } from './d1-mock';
import type { Env, InboundJob } from '../../src/shared/types';
import { seedCatalogFixture, seedChannelSettingsFixture } from './catalog-fixtures';
import { connectWhatsAppFixture } from './whatsapp-fixtures';
import { testDb } from './fixtures';
import { roleSession } from './session-fixtures';
import { ensureConversation } from './conversation-fixtures';

export const crm = '/api/workspace/crm';

export const follow = '/api/workspace/followup';

export const conversations = '/api/channels/whatsapp/conversations';

export const phone = '10101';

export const patient = '5511910000000';

export const waba = '30303';

export const fakeTime = Date.parse('2026-11-23T15:00:00Z');

export function setup() {
  const db = testDb();
  const env = {
    DB: db as unknown as D1Database,
    AUTH_SECRET: 'auth-for-crm-tests-32-characters',
    TOKEN_ENCRYPTION_KEY: 'token-key-for-crm-tests-32-chars',
    GRAPH_VERSION: 'v26.0',
  } as Env;
  return { db, env };
}

export async function tenant(db: MockD1Database, env: Env, id = 'a', tracking = true) {
  const config = {
    business_name: 'Estúdio',
    hours: 'Segunda 09h',
  };
  db.sqlite
    .prepare(
      `INSERT INTO tenants(id,name,preset_id,business_profile) VALUES(?,'Estúdio','consultive_leads',?)`,
    )
    .run(id, JSON.stringify(config));
  db.sqlite
    .prepare(
      `INSERT OR IGNORE INTO business_addons(tenant_id,addon) VALUES(?,'crm'),(?,'followup')`,
    )
    .run(id, id);
  if (tracking) {
    db.sqlite
      .prepare(`INSERT OR IGNORE INTO business_addons(tenant_id,addon) VALUES(?,'tracking')`)
      .run(id);
  }
  seedCatalogFixture(db.sqlite, id, [
    { id: 'consulta', name: 'Consulta', duration: '30 min', note: 'Primeiro atendimento.' },
  ]);
  connectWhatsAppFixture(db.sqlite, id, {
    phone: id === 'a' ? phone : '20202',
    waba,
    aiEnabled: true,
    diagnosedAt: new Date().toISOString(),
    token: await encryptTenantTokenForEnv('dev-token', env),
  });
  await seedRule(env.DB, id, handoffRule);
  seedChannelSettingsFixture(db.sqlite, id, 'whatsapp', { rule_id: id + '-qualify_handoff' });
}

export async function inbound(
  env: Env,
  id: string,
  fields: Partial<InboundJob> = {},
  eligible = true,
) {
  const job = {
    phoneNumberId: phone,
    from: patient,
    contactName: 'Marina',
    channel: 'whatsapp' as const,
    waMessageId: id,
    type: 'text',
    text: 'Tenho interesse',
    timestamp: Math.floor(fakeTime / 1000) - 60,
    ...fields,
  };
  const conversation = await ensureConversation(
    env.DB,
    'a',
    'whatsapp',
    job.phoneNumberId,
    job.from,
  );
  const row = await recordWhatsAppInbound(env.DB, conversation, job, job.text, 0, eligible, 0);
  return { conversationId: conversation.id, messageId: row!.id };
}

export function seedRun(db: MockD1Database, conversationId: string, messageId: number): ReplyRun {
  const now = Date.now();
  db.sqlite
    .prepare(`INSERT INTO channel_reply_runs(conversation_id,trigger_message_id,reply_epoch,lease_token,lease_until,updated_at)
    VALUES(?,?,0,'reply-lease',?,?)`)
    .run(conversationId, messageId, now + 120_000, now);
  return {
    lease_token: 'reply-lease',
    reply_epoch: 0,
    delivery_json: null,
    confirmed_parts: 0,
    sending_part: null,
  };
}

export const textStep = {
  enabled: true,
  delay_minutes: 2,
  window_mode: 'within_24h',
  message_mode: 'fixed',
  message_body: 'Olá, {{nome}}! Aqui é {{negocio}}.',
  active_hours_start: '00:00',
  active_hours_end: '23:59',
  active_days: [0, 1, 2, 3, 4, 5, 6],
  allowed_stage_ids: [],
};

export async function consentAndDraft(
  db: MockD1Database,
  env: Env,
  messageId = 'inbound',
  steps: object[] = [textStep],
) {
  const owner = await roleSession(db, env, 'owner');
  const config = await owner(follow + '/config', 'PUT', { steps });
  assert.equal(config.status, 200, await config.clone().text());
  return scheduleForNumber(db, env, owner, phone, messageId);
}

export async function scheduleForNumber(
  db: MockD1Database,
  env: Env,
  owner: Awaited<ReturnType<typeof roleSession>>,
  number: string,
  messageId: string,
) {
  const incoming = await inbound(env, messageId, { phoneNumberId: number });
  const target = conversations + '/' + incoming.conversationId + '/crm';
  assert.equal(
    (await owner(target, 'PATCH', { followup_consent_source: 'Formulário autorizado' })).status,
    200,
  );
  const run = seedRun(db, incoming.conversationId, incoming.messageId);
  const reply = {
    channel: 'whatsapp' as const,
    kind: 'reply' as const,
    tenantId: 'a',
    conversationId: incoming.conversationId,
    triggerMessageId: incoming.messageId,
    phoneNumberId: number,
    from: patient,
  };
  await confirmReplyPart(env.DB, reply, run, 0, 'sent_' + messageId, 'Como posso ajudar?');
  await finishReply(env.DB, reply, run, {
    throughTrigger: true,
    confirmed: true,
    followup: true,
    tags: [' Interessado ', 'interessado', 'urgente', 'retorno', 'quarta'],
  });
  return { ...incoming, owner, target, reply, run };
}
