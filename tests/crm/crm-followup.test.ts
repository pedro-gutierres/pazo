import { handoffRule, seedRule } from '../helpers/rule-fixtures';
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import worker from '../../src/index';
import { createSessionToken, encryptTenantTokenForEnv } from '../../src/account/auth';
import {
  freeTextWindow,
  metaDay,
  nextBusinessTime,
  scheduleFollowup,
} from '../../src/crm/followup-contract';
import {
  listMetaTemplates,
  renderTemplate,
  templateMatches,
} from '../../src/crm/followup-whatsapp';
import { runFollowups as processFollowups } from '../../src/app/runtime/scheduler';
import { ensureConversation, setChannelAiPaused } from '../../src/channels';
import {
  confirmReplyPart,
  finishReply,
  recordWhatsAppInbound,
  type ReplyRun,
} from '../../src/channels';
import { MockD1Database } from '../helpers/d1-mock';
import { assertNotFoundWithoutChanges, tenantAccessFixture } from '../helpers/tenant-access';
import { crmStages } from '../../src/crm';
import { recordInformedCharge } from '../../src/payments';
import type { Env, InboundJob } from '../../src/shared/types';
import { seedCatalogFixture, seedChannelSettingsFixture } from '../helpers/catalog-fixtures';
import { seedPersonWithSchedule } from '../helpers/people-fixtures';
import { connectWhatsAppFixture, setWhatsAppAiFixture } from '../helpers/whatsapp-fixtures';

const crm = '/api/workspace/crm';
const follow = '/api/workspace/followup';
const conversations = '/api/channels/whatsapp/conversations';
const phone = '10101';
const patient = '5511910000000';
const waba = '30303';
const fakeTime = Date.parse('2026-11-23T15:00:00Z');

function setup() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const env = {
    DB: db as unknown as D1Database,
    AUTH_SECRET: 'auth-for-crm-tests-32-characters',
    TOKEN_ENCRYPTION_KEY: 'token-key-for-crm-tests-32-chars',
    GRAPH_VERSION: 'v26.0',
  } as Env;
  return { db, env };
}

async function tenant(db: MockD1Database, env: Env, id = 'a', tracking = true) {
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

async function login(db: MockD1Database, env: Env, role: 'owner' | 'member', workspace = 'a') {
  const email = role + workspace + '@pazo.example';
  const userId = Number(
    db.sqlite
      .prepare(`INSERT INTO users(tenant_id,email,password_hash,name,role)
    VALUES(?,?,'hash',?,'user')`)
      .run(workspace, email, role).lastInsertRowid,
  );
  let teamId: string | undefined;
  let origin = 'https://pazo.test';
  if (role === 'owner') {
    db.sqlite.prepare('UPDATE tenants SET owner_user_id=? WHERE id=?').run(userId, workspace);
  } else {
    let ownerId = (
      db.sqlite.prepare('SELECT owner_user_id FROM tenants WHERE id=?').get(workspace) as any
    )?.owner_user_id;
    if (!ownerId) {
      ownerId = Number(
        db.sqlite
          .prepare(
            `INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES(?,?,'hash','Owner','user')`,
          )
          .run(workspace, `owner-${workspace}@pazo.example`).lastInsertRowid,
      );
      db.sqlite.prepare('UPDATE tenants SET owner_user_id=? WHERE id=?').run(ownerId, workspace);
    }
    const slug = `equipe-${workspace}`;
    db.sqlite
      .prepare('INSERT OR IGNORE INTO account_teams(id,owner_user_id,name,slug) VALUES(?,?,?,?)')
      .run(`team-${ownerId}`, ownerId, 'Equipe ' + workspace, slug);
    const team = db.sqlite
      .prepare('SELECT id, slug FROM account_teams WHERE owner_user_id=?')
      .get(ownerId) as { id: string; slug: string };
    teamId = team.id;
    const memberId = `tm-${teamId}-${userId}`;
    db.sqlite
      .prepare('INSERT INTO team_members(id,team_id,user_id,role,all_workspaces) VALUES(?,?,?,?,0)')
      .run(memberId, teamId, userId, role);
    db.sqlite
      .prepare('INSERT INTO team_member_workspaces(team_member_id,workspace_id) VALUES(?,?)')
      .run(memberId, workspace);
    origin = `https://${team.slug}.pazo.dev`;
  }
  const token = await createSessionToken(
    { userId, tenantId: workspace, ...(teamId ? { teamId } : {}), email, name: role, role: 'user' },
    env.AUTH_SECRET,
  );
  return (path: string, method = 'GET', body?: object, key?: string) =>
    worker.fetch(
      new Request(origin + path, {
        method,
        body: body ? JSON.stringify(body) : undefined,
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: 'auth_session=' + token,
          'Content-Type': 'application/json',
          'X-Workspace-Id': workspace,
          ...(key ? { 'Idempotency-Key': key } : {}),
        },
      }),
      env,
    );
}

async function inbound(env: Env, id: string, fields: Partial<InboundJob> = {}, eligible = true) {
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

function seedRun(db: MockD1Database, conversationId: string, messageId: number): ReplyRun {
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

const textStep = {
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
async function consentAndDraft(
  db: MockD1Database,
  env: Env,
  messageId = 'inbound',
  steps: object[] = [textStep],
) {
  const owner = await login(db, env, 'owner');
  const config = await owner(follow + '/config', 'PUT', { steps });
  assert.equal(config.status, 200, await config.clone().text());
  return scheduleForNumber(db, env, owner, phone, messageId);
}
async function scheduleForNumber(
  db: MockD1Database,
  env: Env,
  owner: Awaited<ReturnType<typeof login>>,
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

test('seeds default CRM stages on new workspaces and keeps conversations without follow-up anchor jobless', async () => {
  const { db, env } = setup();
  await tenant(db, env, 'a', true);
  db.sqlite.exec(`INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,last_inbound_at)
      SELECT 'old','a','whatsapp',account_id,'5511910000000','2026-11-01 14:00:00' FROM whatsapp_accounts WHERE tenant_id='a';
    INSERT INTO messages(tenant_id,channel,conversation_id,external_contact_id,direction,created_at)
      VALUES('a','whatsapp','old','5511910000000','in','2026-11-01 14:00:00')`);
  await tenant(db, env, 'b', true);
  assert.deepEqual(
    db.sqlite
      .prepare("SELECT name FROM crm_stages WHERE tenant_id='a' ORDER BY position")
      .all()
      .map((row) => row.name),
    ['Novo', 'Qualificando', 'Agendado', 'Fechado', 'Perdido'],
  );
  assert.equal(
    db.sqlite.prepare("SELECT count(*) AS n FROM crm_stages WHERE tenant_id='b'").get()?.n,
    5,
  );
  const initialStageId = db.sqlite
    .prepare("SELECT id FROM crm_stages WHERE tenant_id='a' AND is_default_initial=1")
    .get()?.id;
  const row = db.sqlite
    .prepare(
      "SELECT last_inbound_at,followup_anchor_msg_id,crm_stage_id FROM conversations WHERE id='old'",
    )
    .get();
  assert.deepEqual(
    { ...row },
    {
      last_inbound_at: '2026-11-01 14:00:00',
      followup_anchor_msg_id: null,
      crm_stage_id: initialStageId,
    },
  );
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM followup_jobs').get()?.n, 0);
});

test('members can move cards and register sales with tracking disabled, while stage management is transactional', async () => {
  const { db, env } = setup();
  await tenant(db, env, 'a', false);
  await tenant(db, env, 'b');
  const owner = await login(db, env, 'owner');
  const member = await login(db, env, 'member');
  const other = await login(db, env, 'owner', 'b');
  const { conversationId } = await inbound(env, 'deal');
  const path = conversations + '/' + conversationId;
  const pipeline = await member(crm + '/pipeline');
  assert.equal(pipeline.status, 200);
  const state = (await pipeline.json()) as any;
  const initial = state.stages.find((s: any) => s.is_default_initial);
  const qualifying = state.stages.find((s: any) => s.name === 'Qualificando');
  const won = state.stages.find((s: any) => s.kind === 'won');
  const lost = state.stages.find((s: any) => s.kind === 'lost');
  assert.equal(state.cards[0].stage_id, initial.id);
  assert.equal((await member(crm + '/stages', 'PUT', {})).status, 403);
  assert.equal((await member(follow + '/config', 'GET')).status, 403);
  assert.equal((await member(path + '/crm', 'PATCH', { followup_paused: true })).status, 200);
  await assertNotFoundWithoutChanges(
    db,
    () => other(path + '/crm', 'PATCH', { stage_id: won.id }),
    'PATCH ' + path + '/crm',
  );
  assert.equal((await member(path + '/crm', 'PATCH', { stage_id: lost.id })).status, 400);
  const stages = state.stages
    .filter((stage: any) => stage.id !== initial.id)
    .map((stage: any) => ({
      ...stage,
      is_default_initial: stage.id === qualifying.id,
      is_system_booking: Boolean(stage.is_system_booking),
      is_system_qualifying: Boolean(stage.is_system_qualifying),
    }));
  const remove = { revision: state.revision, stages };
  assert.equal((await owner(crm + '/stages', 'PUT', remove)).status, 409);
  assert.equal(
    (
      await owner(crm + '/stages', 'PUT', {
        ...remove,
        target_stage_ids: { [initial.id]: qualifying.id },
      })
    ).status,
    200,
  );
  const results = await Promise.all([
    member(
      path + '/crm',
      'PATCH',
      { stage_id: won.id, record_sale: true, sale_value: 50, tags: ['Lead'] },
      'kanban-sale',
    ),
    member(path + '/conversion', 'POST', { value: 50, expected_count: 0 }, 'chat-sale'),
  ]);
  assert.ok(results.some((response) => response.ok));
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM conversation_conversions').get()?.n, 1);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM integration_deliveries').get()?.n, 0);
  assert.equal(
    (await member(path + '/conversion', 'POST', { value: 25, expected_count: 1 }, 'another-sale'))
      .status,
    201,
  );
  const details = (await (await member(path + '/messages')).json()) as any;
  assert.equal(details.crm.stage_kind, 'won');
  assert.equal(details.crm.sales_total_cents, 7500);
  assert.equal(details.conversions.count, 2);
  assert.equal(details.attribution, null);
  assert.equal(
    (
      await member(path + '/crm', 'PATCH', {
        stage_id: lost.id,
        lost_reason: 'Preço',
        lost_notes: 'Orçamento',
      })
    ).status,
    200,
  );
  assert.equal(
    (await member(path + '/conversion', 'POST', { value: 5, expected_count: 2 }, 'third-sale'))
      .status,
    201,
  );
  assert.equal(((await (await member(path + '/messages')).json()) as any).crm.stage_kind, 'lost');
});

test('Funil rejeita estágios de outro negócio nos cartões e na edição de estágios', async (t) => {
  const { db, env, owner, other, rejectForeignId } = await tenantAccessFixture(t);
  connectWhatsAppFixture(db.sqlite, other.id, { phone: '100200300' });
  const foreignStage = (await crmStages(env.DB, owner.id)).find((stage) => stage.kind === 'open')!;
  const local = await ensureConversation(env.DB, other.id, 'whatsapp', '100200300', patient);
  await rejectForeignId('PATCH', conversations + '/' + local.id + '/crm', {
    stage_id: foreignStage.id,
  });

  const pipeline = await other.call('GET', crm + '/pipeline');
  assert.equal(pipeline.status, 200);
  const { revision, stages } = (await pipeline.json()) as {
    revision: string;
    stages: Awaited<ReturnType<typeof crmStages>>;
  };
  const stageInputs = stages.map((stage) => ({
    ...stage,
    is_default_initial: Boolean(stage.is_default_initial),
    is_system_booking: Boolean(stage.is_system_booking),
    is_system_qualifying: Boolean(stage.is_system_qualifying),
  }));
  const removable = stages.find((stage) => stage.kind === 'open' && !stage.is_default_initial)!;
  const retained = stages.find((stage) => stage.is_default_initial)!;
  const route = crm + '/stages';
  await rejectForeignId('PUT', route, {
    revision,
    stages: stageInputs.map((stage) =>
      stage.id === removable.id ? { ...stage, id: foreignStage.id } : stage,
    ),
  });
  const remaining = stageInputs.filter((stage) => stage.id !== removable.id);
  await rejectForeignId('PUT', route, {
    revision,
    stages: remaining,
    target_stage_ids: { [foreignStage.id]: retained.id },
  });
  await rejectForeignId('PUT', route, {
    revision,
    stages: remaining,
    target_stage_ids: { [removable.id]: foreignStage.id },
  });
});

test('Pagamento informado só pode ser confirmado ou descartado pelo negócio que o recebeu', async (t) => {
  const { db, env, owner, rejectForeignId } = await tenantAccessFixture(t);
  connectWhatsAppFixture(db.sqlite, owner.id, { phone: '100200300' });
  const conversation = await ensureConversation(env.DB, owner.id, 'whatsapp', '100200300', patient);
  await recordInformedCharge(env.DB, {
    tenantId: owner.id,
    conversationId: conversation.id,
    subjectId: 'guia',
    subjectName: 'Guia',
    amountCents: 1500,
  });
  const route = '/api/payments/charges';
  const list = await owner.call('GET', route);
  assert.equal(list.status, 200);
  const {
    claims: [claim],
  } = (await list.json()) as { claims: { id: string }[] };
  await rejectForeignId('POST', route, { id: claim.id, confirm: true });
  await rejectForeignId('POST', route, { id: claim.id, confirm: false });
  assert.equal((await owner.call('POST', route, { id: claim.id, confirm: true })).status, 200);
});

test('Follow-up rejeita estágios e passos de outro negócio ao salvar a sequência', async () => {
  const { db, env } = setup();
  await tenant(db, env);
  await tenant(db, env, 'b');
  const owner = await login(db, env, 'owner');
  const other = await login(db, env, 'owner', 'b');
  const route = follow + '/config';
  const saved = await owner(route, 'PUT', { steps: [textStep] });
  assert.equal(saved.status, 200);
  const {
    steps: [step],
    stages: [stage],
  } = (await saved.json()) as {
    steps: { id: string }[];
    stages: { id: string }[];
  };
  await assertNotFoundWithoutChanges(
    db,
    () => other(route, 'PUT', { steps: [{ ...textStep, allowed_stage_ids: [stage.id] }] }),
    'PUT /config com estágio de outro negócio',
  );
  await assertNotFoundWithoutChanges(
    db,
    () => other(route, 'PUT', { steps: [{ ...textStep, id: step.id }] }),
    'PUT /config com passo de outro negócio',
  );
  assert.equal((await owner(route, 'PUT', { steps: [{ ...textStep, id: step.id }] })).status, 200);
});

test('A listagem de envios de Follow-up traz apenas os envios do negócio autenticado', async (t) => {
  t.mock.method(Date, 'now', () => fakeTime);
  const { db, env } = setup();
  await tenant(db, env);
  await tenant(db, env, 'b');
  const other = await login(db, env, 'owner', 'b');
  const draft = await consentAndDraft(db, env);
  const route = follow + '/jobs';
  const own = await draft.owner(route);
  assert.equal(own.status, 200);
  type Job = { id: string; conversation_id: string };
  const jobs = (await own.json()) as { upcoming: Job[] };
  assert.deepEqual(
    jobs.upcoming.map((job) => job.conversation_id),
    [draft.conversationId],
  );
  const checkOtherBusiness = async () => {
    const changes = db.sqlite.prepare('SELECT total_changes() AS total');
    const before = changes.get()?.total;
    const response = await other(route);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      upcoming: [],
      upcoming_total: 0,
      recent: [],
      recent_total: 0,
    });
    assert.equal(changes.get()?.total, before);
  };
  await checkOtherBusiness();

  db.sqlite
    .prepare("UPDATE followup_jobs SET status='canceled' WHERE id=?")
    .run(jobs.upcoming[0].id);
  const history = await draft.owner(route);
  assert.equal(history.status, 200);
  const { recent } = (await history.json()) as { recent: Job[] };
  assert.deepEqual(
    recent.map((job) => job.id),
    [jobs.upcoming[0].id],
  );
  await checkOtherBusiness();
});

test('confirmed AI reply promotes once, applies three tags and creates a single cycle; new and late inbound cancel it', async (t) => {
  t.mock.method(Date, 'now', () => fakeTime);
  const { db, env } = setup();
  await tenant(db, env);
  const draft = await consentAndDraft(db, env);
  const next = db.sqlite
    .prepare('SELECT scheduled_for,status,cycle_anchor_msg_id FROM followup_jobs')
    .get();
  assert.deepEqual(
    { ...next },
    { scheduled_for: fakeTime + 120000, status: 'pending', cycle_anchor_msg_id: draft.messageId },
  );
  assert.equal(
    db.sqlite
      .prepare('SELECT s.name FROM conversations c JOIN crm_stages s ON s.id=c.crm_stage_id')
      .get()?.name,
    'Qualificando',
  );
  assert.deepEqual(
    db.sqlite
      .prepare('SELECT name FROM crm_tags ORDER BY name')
      .all()
      .map((row) => row.name),
    ['interessado', 'retorno', 'urgente'],
  );
  await finishReply(env.DB, draft.reply, draft.run, {
    throughTrigger: true,
    confirmed: true,
    followup: true,
    tags: ['replay'],
  });
  await inbound(env, 'inbound');
  assert.equal(db.sqlite.prepare('SELECT status FROM followup_jobs').get()?.status, 'pending');
  await inbound(env, 'late', { timestamp: fakeTime / 1000 - 3600 });
  assert.equal(
    db.sqlite.prepare('SELECT cancel_reason FROM followup_jobs').get()?.cancel_reason,
    'contact_replied',
  );
  const updated = db.sqlite
    .prepare('SELECT last_inbound_at,followup_anchor_msg_id FROM conversations')
    .get();
  assert.equal(updated?.last_inbound_at, new Date(fakeTime - 60_000).toISOString());
  assert.equal(updated?.followup_anchor_msg_id, null);
  await setChannelAiPaused(env.DB, 'a', 'whatsapp', draft.conversationId, true);
  await inbound(env, 'stop', {
    text: 'Não quero mais receber mensagens',
    timestamp: fakeTime / 1000,
  });
  assert.equal(
    db.sqlite.prepare('SELECT followup_opt_out FROM conversations').get()?.followup_opt_out,
    1,
  );
});

test('uses São Paulo business hours and exact window boundaries', () => {
  const all = {
    active_days_json: '[0,1,2,3,4,5,6]',
    active_hours_start: '00:00',
    active_hours_end: '23:59',
  };
  const inbound = Date.parse('2026-11-23T12:00:00Z');
  const rule = { ...all, delay_minutes: 1, window_mode: 'within_24h' } as any;
  assert.deepEqual(scheduleFollowup(rule, inbound, inbound + freeTextWindow - 60_000), {
    outside: false,
    when: inbound + freeTextWindow,
  });
  assert.equal(scheduleFollowup(rule, inbound, inbound + freeTextWindow - 59_999).outside, true);
  assert.equal(
    scheduleFollowup({ ...rule, window_mode: 'template_after_24h' }, inbound, inbound).when,
    inbound + metaDay + 1,
  );
  assert.equal(
    nextBusinessTime(Date.parse('2026-11-21T00:00:00Z'), {
      active_days_json: '[1,2,3,4,5]',
      active_hours_start: '09:00',
      active_hours_end: '18:00',
    }),
    inbound,
  );
});

test('claims atomically and records accepted messages even when the team pauses during the send', async (t) => {
  let now = fakeTime;
  t.mock.method(Date, 'now', () => now);
  const { db, env } = setup();
  await tenant(db, env);
  const draft = await consentAndDraft(db, env, 'send', [
    textStep,
    { ...textStep, delay_minutes: 5 },
  ]);
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    requests++;
    const payload = JSON.parse(String(options.body));
    assert.equal(payload.text.body, 'Olá, Marina! Aqui é Estúdio.');
    await setChannelAiPaused(env.DB, 'a', 'whatsapp', draft.conversationId, true);
    return Response.json({ messages: [{ id: 'wamid.followup' }] });
  });
  now += 120_000;
  await Promise.all([
    processFollowups(env, undefined, () => now),
    processFollowups(env, undefined, () => now),
  ]);
  assert.equal(requests, 1);
  const job = db.sqlite
    .prepare('SELECT status,cancel_reason,sent_message_id FROM followup_jobs')
    .get();
  assert.deepEqual(
    { ...job },
    { status: 'sent', cancel_reason: 'ai_paused', sent_message_id: 'wamid.followup' },
  );
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM followup_jobs').get()?.n, 1);
  assert.equal(
    db.sqlite.prepare("SELECT count(*) AS n FROM messages WHERE status='followup'").get()?.n,
    1,
  );
  assert.equal(
    db.sqlite.prepare("SELECT count(*) AS n FROM plan_usage WHERE metric='responses'").get()?.n,
    0,
  );
});

test('retries confirmed rejection and ends uncertain delivery without resending', async (t) => {
  let now = fakeTime;
  t.mock.method(Date, 'now', () => now);
  const { db, env } = setup();
  await tenant(db, env);
  await consentAndDraft(db, env, 'retry');
  let sends = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++sends === 1)
      return Response.json({ error: { code: 130429, is_transient: true } }, { status: 429 });
    throw new TypeError('network unavailable');
  });
  now += 120_000;
  await processFollowups(env, undefined, () => now);
  assert.deepEqual(
    { ...db.sqlite.prepare('SELECT status,attempts,next_attempt_at FROM followup_jobs').get() },
    {
      status: 'pending',
      attempts: 1,
      next_attempt_at: now + 120_000,
    },
  );
  now += 120_000;
  await processFollowups(env, undefined, () => now);
  assert.deepEqual(
    { ...db.sqlite.prepare('SELECT status,attempts,last_error FROM followup_jobs').get() },
    { status: 'failed', attempts: 2, last_error: 'delivery_uncertain' },
  );
  now += 900_000;
  await processFollowups(env, undefined, () => now);
  assert.equal(sends, 2);
});

test('lists approved templates by cursor and keeps positional mappings scoped by component', async () => {
  const { env } = setup();
  let queries = 0;
  const templates = await listMetaTemplates(env, waba, 'secret', async (url) => {
    const request = new URL(url);
    assert.equal(request.hostname, 'graph.facebook.com');
    const row = {
      name: 'retomar',
      language: 'pt_BR',
      status: 'APPROVED',
      category: 'MARKETING',
      parameter_format: 'POSITIONAL',
      components: [
        { type: 'HEADER', format: 'TEXT', text: 'Olá {{1}}' },
        { type: 'BODY', text: 'Aqui é {{1}}.' },
      ],
    };
    return ++queries === 1
      ? Response.json({
          data: [{ ...row, status: 'PENDING' }],
          paging: { next: 'ignored', cursors: { after: 'next' } },
        })
      : Response.json({ data: [row] });
  });
  assert.equal(queries, 2);
  assert.equal(templates.length, 1);
  const [template] = templates;
  const params = [
    { component: 'header', position: 1, source: 'contact_name', fallback: 'cliente' },
    { component: 'body', position: 1, source: 'business_name', fallback: 'equipe' },
  ] as const;
  assert.equal(templateMatches(template, [...params]), true);
  assert.equal(templateMatches(template, [params[0], params[0]]), false);
  const send = renderTemplate(template, [...params], null, 'Estúdio');
  assert.equal(send.body, 'Olá cliente\nAqui é Estúdio.');
  assert.deepEqual(
    send.payload.template.components.map((component) => component.parameters[0].text),
    ['cliente', 'Estúdio'],
  );
});

test('advances expired text to approved official template and sends a template after the 24 hour boundary', async (t) => {
  let now = fakeTime;
  t.mock.method(Date, 'now', () => now);
  const { db, env } = setup();
  await tenant(db, env);
  const requests: { url: string; data?: any }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push({ url, data: init.body ? JSON.parse(String(init.body)) : undefined });
    if (url.includes('message_templates'))
      return Response.json({
        data: [
          {
            name: 'retomar',
            language: 'pt_BR',
            status: 'APPROVED',
            parameter_format: 'POSITIONAL',
            category: 'MARKETING',
            components: [{ type: 'BODY', text: 'Olá {{1}}, podemos retomar?' }],
          },
        ],
      });
    return Response.json({ messages: [{ id: 'wamid.model-approved' }] });
  });
  await consentAndDraft(db, env, 'official', [
    { ...textStep, delay_minutes: 1440 },
    { ...textStep, delay_minutes: 1 },
    {
      ...textStep,
      window_mode: 'template_after_24h',
      message_mode: 'meta_template',
      template_name: 'retomar',
      template_language: 'pt_BR',
      template_params: [
        { component: 'body', position: 1, source: 'contact_name', fallback: 'cliente' },
      ],
    },
  ]);
  assert.deepEqual(
    db.sqlite
      .prepare('SELECT status,cancel_reason FROM followup_jobs ORDER BY step_position')
      .all()
      .map((row) => ({ ...row })),
    [
      { status: 'canceled', cancel_reason: 'outside_24h_window' },
      { status: 'canceled', cancel_reason: 'outside_24h_window' },
      { status: 'pending', cancel_reason: null },
    ],
  );
  now = fakeTime - 60_000 + metaDay;
  await processFollowups(env, undefined, () => now);
  assert.equal(requests.filter((req) => req.data).length, 0);
  now++;
  await processFollowups(env, undefined, () => now);
  const sent = requests.filter((req) => req.data);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].data.type, 'template');
  assert.deepEqual(sent[0].data.template, {
    name: 'retomar',
    language: { code: 'pt_BR' },
    components: [{ type: 'body', parameters: [{ type: 'text', text: 'Marina' }] }],
  });
});

test('pausing operational mode cancels the cycle and reactivating does not reinstate it', async (t) => {
  t.mock.method(Date, 'now', () => fakeTime);
  const { db, env } = setup();
  await tenant(db, env);
  const draft = await consentAndDraft(db, env, 'pause');
  setWhatsAppAiFixture(db.sqlite, 'a', false);
  assert.equal(
    db.sqlite.prepare('SELECT cancel_reason FROM followup_jobs').get()?.cancel_reason,
    'workspace_paused',
  );
  assert.equal((await draft.owner(draft.target, 'PATCH', { followup_paused: true })).status, 200);
  assert.equal((await draft.owner(draft.target, 'PATCH', { followup_paused: false })).status, 200);
  setWhatsAppAiFixture(db.sqlite, 'a', true);
  await processFollowups(env, undefined, () => fakeTime + 120_000);
  assert.equal(db.sqlite.prepare('SELECT status FROM followup_jobs').get()?.status, 'canceled');
});

test('an appointment promotes an open opportunity and reopens a lost one as a new cycle', async () => {
  const { db, env } = setup();
  await tenant(db, env);
  const owner = await login(db, env, 'owner');
  const incoming = await inbound(env, 'book');
  const id = incoming.conversationId;
  const path = conversations + '/' + id + '/crm';
  const professional = seedPersonWithSchedule(db.sqlite, 'a', {
    name: 'Equipe',
    workingDays: '[0,1,2,3,4,5,6]',
    startHour: '08:00',
    endHour: '18:00',
  });
  const book = (slot: string) =>
    db.sqlite
      .prepare(`INSERT INTO appointments(tenant_id,contact_name,scheduled_at,status,
    origin_conversation_id,origin_channel,professional_id,ends_at)
    VALUES('a','Contato',?,'scheduled',?,'whatsapp',?,datetime(?,'+30 minutes'))`)
      .run(slot, id, professional, slot);
  book('2031-01-06 09:00:00');
  assert.equal(
    db.sqlite
      .prepare('SELECT s.name FROM conversations c JOIN crm_stages s ON s.id=c.crm_stage_id')
      .get()?.name,
    'Agendado',
  );
  const lost = db.sqlite.prepare("SELECT id FROM crm_stages WHERE kind='lost'").get()?.id;
  assert.equal((await owner(path, 'PATCH', { stage_id: lost, lost_reason: 'Preço' })).status, 200);
  book('2031-01-06 11:00:00');
  assert.deepEqual(
    {
      ...db.sqlite
        .prepare(
          'SELECT s.name,c.lost_reason FROM conversations c JOIN crm_stages s ON s.id=c.crm_stage_id',
        )
        .get(),
    },
    { name: 'Agendado', lost_reason: null },
  );
});

test('one Kanban purchase creates one CAPI and webhook delivery and is idempotent', async () => {
  const { db, env } = setup();
  await tenant(db, env);
  const member = await login(db, env, 'member');
  const secret = await encryptTenantTokenForEnv('meta-token', env);
  db.sqlite
    .prepare(`INSERT OR REPLACE INTO workspace_tracking_configs(tenant_id,meta_custom_dataset_id,meta_custom_token_enc)
    VALUES('a','456',?)`)
    .run(secret);
  db.sqlite.exec(`INSERT INTO workspace_webhooks(id,tenant_id,name,url,events_json)
    VALUES('hook','a','Hook','https://8.8.8.8','["conversion.recorded"]')`);
  const incoming = await inbound(env, 'sale-inbound', { timestamp: Math.floor(Date.now() / 1000) });
  const won = db.sqlite
    .prepare("SELECT id FROM crm_stages WHERE tenant_id='a' AND kind='won'")
    .get()?.id;
  const path = conversations + '/' + incoming.conversationId + '/crm';
  const sale = { stage_id: won, record_sale: true, sale_value: 79.9 };
  assert.equal((await member(path, 'PATCH', sale, 'same-sale')).status, 200);
  assert.equal((await member(path, 'PATCH', sale, 'same-sale')).status, 200);
  assert.equal((await member(path, 'PATCH', { ...sale, sale_value: 80 }, 'same-sale')).status, 409);
  assert.deepEqual(
    db.sqlite
      .prepare('SELECT event_name FROM integration_deliveries ORDER BY event_name')
      .all()
      .map((row) => row.event_name),
    ['Purchase', 'conversion.recorded'],
  );
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM conversation_conversions').get()?.n, 1);
});

test('only contextual copy consumes a response allowance and it is reused after confirmed rejection', async (t) => {
  let now = fakeTime;
  t.mock.method(Date, 'now', () => now);
  const { db, env } = setup();
  await tenant(db, env);
  await consentAndDraft(db, env, 'context', [
    {
      ...textStep,
      message_mode: 'ai_contextual',
      message_body: 'Pergunte se ainda tem interesse.',
    },
  ]);
  let generations = 0,
    sends = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.startsWith('https://api.anthropic.com/')) {
      generations++;
      return Response.json({
        content: [{ type: 'text', text: 'Podemos ajudar com sua escolha?' }],
      });
    }
    sends++;
    if (sends === 1)
      return Response.json({ error: { code: 130429, is_transient: true } }, { status: 429 });
    return Response.json({ messages: [{ id: 'wamid.ai-followup' }] });
  });
  now += 120_000;
  await processFollowups(env, undefined, () => now);
  now += 120_000;
  await processFollowups(env, undefined, () => now);
  assert.equal(generations, 1);
  assert.equal(sends, 2);
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT count(*) AS n FROM plan_usage WHERE metric='responses' AND status='completed'",
      )
      .get()?.n,
    1,
  );
  assert.equal(
    db.sqlite.prepare("SELECT body FROM messages WHERE status='followup'").get()?.body,
    'Podemos ajudar com sua escolha?',
  );
});

test('Kanban pages one column independently and keeps totals for all matching cards', async () => {
  const { db, env } = setup();
  await tenant(db, env);
  const owner = await login(db, env, 'owner');
  for (let i = 0; i < 24; i++)
    await inbound(env, 'card-' + i, { from: '55119100' + String(i).padStart(5, '0') }, false);
  const response = await owner(crm + '/pipeline?view=kanban');
  assert.equal(response.status, 200);
  const board = (await response.json()) as any;
  assert.equal(board.cards.length, 20);
  assert.equal(board.totals[0].count, 24);
  const pages = new URLSearchParams({
    view: 'kanban',
    stage_pages: JSON.stringify({ [board.totals[0].stage_id]: 2 }),
  });
  const next = (await (await owner(crm + '/pipeline?' + pages)).json()) as any;
  assert.equal(next.cards.length, 4);
  assert.equal(next.totals[0].count, 24);
  assert.equal(
    next.cards.some((card: any) => board.cards.some((other: any) => other.id === card.id)),
    false,
  );
});

test('sub-cota esgotada encerra follow-up contextual antes de chamar IA ou WhatsApp', async (t) => {
  let now = fakeTime;
  t.mock.method(Date, 'now', () => now);
  const { db, env } = setup();
  await tenant(db, env);
  await consentAndDraft(db, env, 'context-limit', [
    {
      ...textStep,
      message_mode: 'ai_contextual',
      message_body: 'Pergunte se ainda tem interesse.',
    },
  ]);
  db.sqlite.exec("UPDATE tenants SET monthly_responses_limit=0 WHERE id='a'");
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected provider call');
  });
  now += 120_000;
  await processFollowups(env, undefined, () => now);
  await processFollowups(env, undefined, () => now + 120_000);
  assert.equal(fetch.mock.callCount(), 0);
  const job = db.sqlite.prepare('SELECT status,last_error FROM followup_jobs').get();
  assert.deepEqual({ ...job }, { status: 'failed', last_error: 'workspace_response_quota' });
});

for (const action of ['pause', 'waba', 'optout', 'deactivate', 'reconnect'] as const) {
  test('T24 · três números preservam a origem do follow-up · ' + action, async (t) => {
    let now = fakeTime;
    t.mock.method(Date, 'now', () => now);
    const { db, env } = setup();
    t.after(() => db.sqlite.close());
    const sql = db.sqlite;
    await tenant(db, env);
    const first = await consentAndDraft(db, env);
    for (const number of ['1102', '1103']) {
      connectWhatsAppFixture(sql, 'a', {
        phone: number,
        waba: number === '1102' ? waba : '90909',
        aiEnabled: true,
        generation: 2,
        diagnosedAt: new Date().toISOString(),
        token: await encryptTenantTokenForEnv('token-' + number, env),
      });
      await scheduleForNumber(db, env, first.owner, number, 'in-' + number);
    }
    const pending = () =>
      sql
        .prepare(
          "SELECT a.external_account_id AS phone FROM followup_jobs j JOIN channel_accounts a ON j.channel_account_id=a.id AND a.tenant_id=j.tenant_id WHERE j.status='pending' ORDER BY a.id",
        )
        .all()
        .map((row) => row.phone);
    assert.deepEqual(pending(), [phone, '1102', '1103']);
    if (action === 'deactivate') sql.exec("UPDATE tenants SET active=0 WHERE id='a'");
    else if (action === 'optout')
      assert.equal(
        (await first.owner(first.target, 'PATCH', { followup_opt_out: true })).status,
        200,
      );
    else {
      const change =
        action === 'pause'
          ? 'ai_enabled=0'
          : action === 'waba'
            ? "waba_id='80808'"
            : 'connection_version=connection_version+1';
      sql
        .prepare('UPDATE channel_accounts SET ' + change + ' WHERE external_account_id=?')
        .run(phone);
    }
    const expected = action === 'deactivate' ? [] : ['1102', '1103'];
    assert.deepEqual(pending(), expected);
    const sent: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      const number = String(url).split('/').at(-2)!;
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer token-' + number);
      sent.push(number);
      return Response.json({ messages: [{ id: 'wamid.' + number }] });
    });
    now += 120000;
    await processFollowups(env, undefined, () => now);
    await processFollowups(env, undefined, () => now);
    assert.deepEqual(sent.sort(), expected);
    assert.deepEqual(pending(), []);
  });
}

test('T24 · Mesmo nome de modelo em duas WABAs carrega e salva o destino escolhido', async (t) => {
  const { db, env } = setup();
  t.after(() => db.sqlite.close());
  await tenant(db, env);
  const secondWaba = '90909';
  connectWhatsAppFixture(db.sqlite, 'a', {
    phone: '1103',
    waba: secondWaba,
    token: await encryptTenantTokenForEnv('second-test-token', env),
  });
  const id = Number(
    db.sqlite.prepare("SELECT id FROM channel_accounts WHERE external_account_id='1103'").get()?.id,
  );
  const api = await login(db, env, 'owner');
  const queried: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const [, destination, endpoint] = new URL(url).pathname.split('/').slice(1);
    assert.equal(endpoint, 'message_templates');
    queried.push(destination!);
    return Response.json({
      data: [
        {
          name: 'retomar',
          language: 'pt_BR',
          status: 'APPROVED',
          category: 'MARKETING',
          components: [
            {
              type: 'BODY',
              text: destination === secondWaba ? 'Segunda conta' : 'Primeira conta {{1}}',
            },
          ],
        },
      ],
    });
  });

  assert.ok(!(await api(follow + '/templates')).ok);
  const templates = await api(follow + '/templates?channelAccountId=' + id);
  assert.equal(templates.status, 200);
  assert.match(JSON.stringify(await templates.json()), /Segunda conta/);
  const steps = [
    {
      ...textStep,
      window_mode: 'template_after_24h',
      message_mode: 'meta_template',
      template_name: 'retomar',
      template_language: 'pt_BR',
      template_params: [],
    },
  ];
  const saved = await api(follow + '/config', 'PUT', { channel_account_id: id, steps });
  assert.equal(saved.status, 200);
  assert.equal(
    db.sqlite.prepare('SELECT template_waba_id FROM followup_rules').get()?.template_waba_id,
    secondWaba,
  );
  const config = (await (await api(follow + '/config')).json()) as {
    channelAccountId: number;
    destinations: unknown[];
  };
  assert.equal(config.channelAccountId, id);
  assert.equal(config.destinations.length, 2);
  assert.deepEqual(queried, [secondWaba, secondWaba]);
});
