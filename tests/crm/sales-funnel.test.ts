import assert from 'node:assert/strict';
import test from 'node:test';
import { encryptTenantTokenForEnv } from '../../src/account/auth';
import { assertNotFoundWithoutChanges, tenantAccessFixture } from '../helpers/tenant-access';
import { crmStages } from '../../src/crm';
import { recordInformedCharge } from '../../src/payments';
import { seedPersonWithSchedule } from '../helpers/people-fixtures';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { roleSession } from '../helpers/session-fixtures';
import {
  conversations,
  crm,
  follow,
  inbound,
  patient,
  setup,
  tenant,
} from '../helpers/followup-fixtures';
import { ensureConversation } from '../helpers/conversation-fixtures';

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

test('managers can move cards and register sales with tracking disabled, while stage management is transactional', async () => {
  const { db, env } = setup();
  await tenant(db, env, 'a', false);
  await tenant(db, env, 'b');
  const owner = await roleSession(db, env, 'owner');
  const manager = await roleSession(db, env, 'admin');
  const viewer = await roleSession(db, env, 'viewer');
  const other = await roleSession(db, env, 'owner', 'b');
  const { conversationId } = await inbound(env, 'deal');
  const path = conversations + '/' + conversationId;
  const pipeline = await manager(crm + '/pipeline');
  assert.equal(pipeline.status, 200);
  const state = (await pipeline.json()) as any;
  const initial = state.stages.find((s: any) => s.is_default_initial);
  const qualifying = state.stages.find((s: any) => s.name === 'Qualificando');
  const won = state.stages.find((s: any) => s.kind === 'won');
  const lost = state.stages.find((s: any) => s.kind === 'lost');
  assert.equal(state.cards[0].stage_id, initial.id);
  assert.equal((await viewer(crm + '/stages', 'PUT', {})).status, 403);
  assert.equal((await viewer(follow + '/config', 'GET')).status, 403);
  assert.equal((await manager(path + '/crm', 'PATCH', { followup_paused: true })).status, 200);
  await assertNotFoundWithoutChanges(
    db,
    () => other(path + '/crm', 'PATCH', { stage_id: won.id }),
    'PATCH ' + path + '/crm',
  );
  assert.equal((await manager(path + '/crm', 'PATCH', { stage_id: lost.id })).status, 400);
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
    manager(
      path + '/crm',
      'PATCH',
      { stage_id: won.id, record_sale: true, sale_value: 50, tags: ['Lead'] },
      'kanban-sale',
    ),
    manager(path + '/conversion', 'POST', { value: 50, expected_count: 0 }, 'chat-sale'),
  ]);
  assert.ok(results.some((response) => response.ok));
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM conversation_conversions').get()?.n, 1);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM integration_deliveries').get()?.n, 0);
  assert.equal(
    (await manager(path + '/conversion', 'POST', { value: 25, expected_count: 1 }, 'another-sale'))
      .status,
    201,
  );
  const details = (await (await manager(path + '/messages')).json()) as any;
  assert.equal(details.crm.stage_kind, 'won');
  assert.equal(details.crm.sales_total_cents, 7500);
  assert.equal(details.conversions.count, 2);
  assert.equal(details.attribution, null);
  assert.equal(
    (
      await manager(path + '/crm', 'PATCH', {
        stage_id: lost.id,
        lost_reason: 'Preço',
        lost_notes: 'Orçamento',
      })
    ).status,
    200,
  );
  assert.equal(
    (await manager(path + '/conversion', 'POST', { value: 5, expected_count: 2 }, 'third-sale'))
      .status,
    201,
  );
  assert.equal(((await (await manager(path + '/messages')).json()) as any).crm.stage_kind, 'lost');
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

test('an appointment promotes an open opportunity and reopens a lost one as a new cycle', async () => {
  const { db, env } = setup();
  await tenant(db, env);
  const owner = await roleSession(db, env, 'owner');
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
  const manager = await roleSession(db, env, 'admin');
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
  assert.equal((await manager(path, 'PATCH', sale, 'same-sale')).status, 200);
  assert.equal((await manager(path, 'PATCH', sale, 'same-sale')).status, 200);
  assert.equal(
    (await manager(path, 'PATCH', { ...sale, sale_value: 80 }, 'same-sale')).status,
    409,
  );
  assert.deepEqual(
    db.sqlite
      .prepare('SELECT event_name FROM integration_deliveries ORDER BY event_name')
      .all()
      .map((row) => row.event_name),
    ['Purchase', 'conversion.recorded'],
  );
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM conversation_conversions').get()?.n, 1);
});

test('Kanban pages one column independently and keeps totals for all matching cards', async () => {
  const { db, env } = setup();
  await tenant(db, env);
  const owner = await roleSession(db, env, 'owner');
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
