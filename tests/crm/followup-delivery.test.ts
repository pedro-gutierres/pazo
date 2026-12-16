import assert from 'node:assert/strict';
import test from 'node:test';
import { encryptTenantTokenForEnv } from '../../src/account/auth';
import { metaDay } from '../../src/crm/followup-contract';
import { runFollowups as processFollowups } from '../../src/app/runtime/scheduler';
import { setChannelAiPaused } from '../../src/channels';
import { finishReply } from '../../src/channels';
import { connectWhatsAppFixture, setWhatsAppAiFixture } from '../helpers/whatsapp-fixtures';
import {
  consentAndDraft,
  fakeTime,
  inbound,
  phone,
  scheduleForNumber,
  setup,
  tenant,
  textStep,
  waba,
} from '../helpers/followup-fixtures';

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
  test('Três números preservam a origem do follow-up · ' + action, async (t) => {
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
