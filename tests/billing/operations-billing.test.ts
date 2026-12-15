import { confirmSelection } from '../helpers/confirm-selection';
import { purgeExpiredSupportData } from '../../src/support/store';
import { createTestBusinessFor, testDefaultPreset } from '../helpers/workspace-create';
import type { VerticalId } from '../../src/shared/vertical-contract';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { transformSync } from 'esbuild';
import { PANEL_ENTRIES, PUBLIC_MODULE_ENTRIES } from '../../scripts/client-entries.mjs';
import worker, { runDayBeforeConfirmations } from '../../src/index';
import { MockD1Database } from '../helpers/d1-mock';
import { assertNotFoundWithoutChanges } from '../helpers/tenant-access';
import { wavFixture } from '../helpers/audio-fixtures';
import { loadCommercialAccess } from '../../src/app/workspace/workspace-readiness';
import { resolveAttendance, type RuleBehavior } from '../../src/rules/contract';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { checkAppointmentConflict, createAppointment } from '../../src/agenda';
import { createSessionToken, encryptTenantToken, hashPassword } from '../../src/account/auth';
import type { Env, QueueJob, WhatsAppReplyJob } from '../../src/shared/types';
import {
  verifyStripeSignature,
  inspectStripeSignature,
  processStripeInbox,
} from '../../src/billing';
import {
  PLANS,
  effectivePlan,
  reservePlanUsage,
  finishPlanUsage,
  usageMonth,
  usageWindow,
  planUsage,
} from '../../src/billing/plans';
import { reconcileOfferMigrations } from '../../src/billing/offer-migrations';
import { handleAdminBillingRoutes as billingAdmin } from '../../src/routes/admin-billing-routes';
import { audioSeconds } from '../../src/shared/audio-duration';
import { prepareVoice } from '../../src/attendance';
import { assetPath } from '../../src/views/assets';
import { REGISTER_HTML } from '../../src/views/register';
import { createRegistrationVerification } from '../../src/account/registration-verification';
import { LOGIN_HTML } from '../../src/views/login';
import { INBOX_HTML } from '../../src/views/inbox';
import fs from 'node:fs';
import { extractJobs } from '../../src/channels';
import {
  serviceRule,
  handoffRule,
  seedRule,
  claudeText,
  claudeToolUse,
  lastToolResult,
  withQualificationEvidence,
} from '../helpers/rule-fixtures';
import vm from 'node:vm';
import {
  seedCatalogFixture,
  seedChannelSettingsFixture,
  type CatalogItemFixture,
} from '../helpers/catalog-fixtures';
import { connectWhatsAppFixture, setWhatsAppAiFixture } from '../helpers/whatsapp-fixtures';

function catalogPrice(id: string) {
  const plan = id.includes('ultra') ? 'ultra' : 'pro',
    cycle = id.includes('yearly') ? 'yearly' : 'monthly';
  return {
    id,
    object: 'price',
    active: true,
    billing_scheme: 'per_unit',
    currency: 'brl',
    unit_amount: PLANS[plan][cycle],
    recurring: {
      interval: cycle === 'monthly' ? 'month' : 'year',
      interval_count: 1,
      trial_period_days: null,
    },
  };
}

const businessConfig = {
  business_name: 'Negócio real',
  hours: 'Segunda a sexta, 08h às 18h',
};
const catalog: CatalogItemFixture[] = [
  {
    id: 'avaliacao',
    kind: 'service',
    page: 'services',
    modality: 'presencial',
    name: 'Avaliação',
    duration: '30 min',
    pricing: 'paid',
    price: '100',
    currency: 'BRL',
    checked: true,
    note: 'Avaliação inicial do atendimento.',
  },
];
// O catálogo é gravado só por /api/catalog; aqui os testes o colocam direto no banco.
const seedCatalog = (
  db: D1Database,
  tenantId: string,
  items: readonly CatalogItemFixture[] = catalog,
) => {
  seedCatalogFixture((db as unknown as MockD1Database).sqlite, tenantId, items);
};
const immediate = { response_delay_seconds: 0 };

function setup() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const env: Env = {
    DB: db as any,
    INBOX: { send: async () => {} } as any,
    META_APP_SECRETS: 'secret',
    WA_VERIFY_TOKEN: 'verify',
    ANTHROPIC_API_KEY: 'mock',
    AUTH_SECRET: 'test-auth-secret',
    TOKEN_ENCRYPTION_KEY: 'test-token-encryption-key-ops',
    GRAPH_VERSION: 'v26.0',
    CLAUDE_MODEL: 'mock',
    CLAUDE_EFFORT: 'low',
  };
  return { db, env };
}
async function api(env: Env, url: string, cookie = '', body?: unknown, method?: string) {
  return worker.fetch(
    new Request('https://pazo.test' + url, {
      method: method || (body ? 'POST' : 'GET'),
      headers: { 'X-Requested-With': 'Pazo', cookie, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    env,
  );
}
const activationPath = '/api/workspace/operational';
async function operate(env: Env, cookie: string, enabled = true, channel = 'whatsapp') {
  const onboarding = await api(env, '/api/onboarding', cookie);
  if (!onboarding.ok) return onboarding;
  const { access } = (await onboarding.json()) as any;
  const conn = access?.channels?.[channel]?.connection;
  if (!conn) {
    return api(env, activationPath + '?channelAccountId=999999', cookie);
  }
  if (!enabled) {
    return api(env, activationPath, cookie, {
      channelAccountId: conn.channelAccountId,
      enabled: false,
      expectedConnectionVersion: conn.connectionVersion,
      expectedAiVersion: conn.aiVersion,
    });
  }
  const review = await api(
    env,
    activationPath + '?channelAccountId=' + conn.channelAccountId,
    cookie,
  );
  if (!review.ok) return review;
  const {
    review: { id },
  } = (await review.json()) as { review: { id: string } };
  return api(env, activationPath, cookie, {
    channelAccountId: conn.channelAccountId,
    enabled: true,
    expectedConnectionVersion: conn.connectionVersion,
    expectedAiVersion: conn.aiVersion,
    reviewId: id,
  });
}
async function registerAccount(env: Env, email = crypto.randomUUID() + '@test.com') {
  const code = await createRegistrationVerification(env.DB, email, env.AUTH_SECRET!);
  const verify = await api(env, '/api/auth/register/verify', '', { email, code });
  assert.equal(verify.status, 200);
  const verificationToken = ((await verify.json()) as any).verificationToken;
  const response = await api(env, '/api/auth/register', '', {
    email,
    password: 'segredo123',
    confirmPassword: 'segredo123',
    verificationToken,
  });
  assert.equal(response.status, 201);
  const body: any = await response.json();
  const cookie = response.headers.get('set-cookie')!.split(';')[0];
  const userId = (await env.DB.prepare('SELECT id FROM users WHERE email=?1')
    .bind(email)
    .first<number>('id'))!;
  return { cookie, userId, userSlug: body.userSlug as string };
}
async function account(env: Env, overrides: Record<string, unknown> = {}) {
  const email = String(overrides.email || crypto.randomUUID() + '@test.com').toLowerCase();
  const { cookie: accountCookie, userId, userSlug } = await registerAccount(env, email);
  const workspace = await createTestBusinessFor(
    env,
    accountCookie,
    String(overrides.businessName || 'Negócio real'),
    overrides.vertical as VerticalId | undefined,
    (overrides.modules ?? {}) as Record<string, boolean>,
  );
  const enter = await api(env, `/${userSlug}/${workspace.slug}`, accountCookie);
  assert.equal(enter.status, 200);
  const cookie = enter.headers.get('set-cookie')!.split(';')[0];
  // Dados operacionais usados pelos testes de fila, Agenda e faturamento.
  await env.DB.prepare('UPDATE users SET name=?2 WHERE email=?1')
    .bind(email, String(overrides.adminName || 'Responsável'))
    .run();
  await env.DB.prepare('DELETE FROM business_people WHERE tenant_id=?1').bind(workspace.id).run();
  const insertedPro = await env.DB.prepare(
    "INSERT INTO business_people (tenant_id,name,active) VALUES (?1,'Profissional',1)",
  )
    .bind(workspace.id)
    .run();
  await env.DB.prepare(
    "INSERT INTO agenda_schedules (person_id,tenant_id,working_days,start_hour,end_hour,break_start,break_end,color) VALUES (?1,?2,'[1,2,3,4,5]','08:00','18:00','12:00','13:00','#10b981')",
  )
    .bind(insertedPro.meta.last_row_id, workspace.id)
    .run();
  const rule = await seedOperationalAttendance(env.DB as unknown as MockD1Database, workspace.id);
  await env.DB.prepare('UPDATE tenants SET business_profile=?2 WHERE id=?1')
    .bind(workspace.id, JSON.stringify(businessConfig))
    .run();
  await env.DB.prepare(
    `INSERT INTO agenda_config (tenant_id, agenda_ready_at)
     VALUES (?1, ?2)
     ON CONFLICT(tenant_id) DO UPDATE SET agenda_ready_at=excluded.agenda_ready_at`,
  )
    .bind(workspace.id, new Date().toISOString())
    .run();
  seedCatalog(env.DB, workspace.id, catalog);
  if (overrides.usesExternalSchedule)
    await env.DB.prepare(
      `INSERT INTO agenda_config (tenant_id, schedule_mode, agenda_ready_at)
       VALUES (?1, 'external_manual', NULL)
       ON CONFLICT(tenant_id) DO UPDATE SET schedule_mode='external_manual', agenda_ready_at=NULL`,
    )
      .bind(workspace.id)
      .run();
  return { id: workspace.id, cookie, slug: workspace.slug, userId, rule };
}
async function seedOperationalAttendance(db: MockD1Database, tenantId: string) {
  const { vertical } = db.sqlite.prepare('SELECT vertical FROM tenants WHERE id=?').get(tenantId)!;
  if (vertical === 'consultive') {
    const rule = await seedRule(db as unknown as D1Database, tenantId, {
      ...handoffRule,
      behavior: immediate,
    });
    seedChannelSettingsFixture(db.sqlite, tenantId, 'whatsapp', { rule_id: rule });
    return rule;
  }
  if (vertical === 'agenda') {
    db.sqlite
      .prepare(`INSERT INTO agenda_attendance(tenant_id,service_ids_json,updated_at)
       VALUES (?, '["avaliacao"]', ?) ON CONFLICT(tenant_id,attendance_id) DO UPDATE SET
       service_ids_json=excluded.service_ids_json, updated_at=excluded.updated_at`)
      .run(tenantId, new Date().toISOString());
  }
  db.sqlite
    .prepare(`INSERT INTO attendance_settings(tenant_id,behavior_json) VALUES (?,?)
      ON CONFLICT(tenant_id) DO UPDATE SET behavior_json=excluded.behavior_json`)
    .run(tenantId, JSON.stringify(immediate));
  return 'attendance:business';
}

async function ready(db: MockD1Database, id: string, enabled = true) {
  const now = new Date().toISOString();
  await db
    .prepare(
      "UPDATE agenda_schedules SET working_days='[0,1,2,3,4,5,6]',break_start=NULL,break_end=NULL WHERE tenant_id=?1",
    )
    .bind(id)
    .run();
  const mockTokenEnc = await encryptTenantToken('mock', 'test-token-encryption-key-ops');
  await db
    .prepare('UPDATE tenants SET business_profile=?2 WHERE id=?1')
    .bind(id, JSON.stringify(businessConfig))
    .run();
  await db
    .prepare(
      `INSERT INTO agenda_config (tenant_id, schedule_mode, agenda_ready_at)
       VALUES (?1, 'pazo', ?2)
       ON CONFLICT(tenant_id) DO UPDATE SET schedule_mode='pazo', agenda_ready_at=excluded.agenda_ready_at`,
    )
    .bind(id, now)
    .run();
  seedCatalogFixture(db.sqlite, id, catalog);
  await seedOperationalAttendance(db, id);
  connectWhatsAppFixture(db.sqlite, id, {
    phone: 'phone-' + id,
    token: mockTokenEnc,
    diagnosedAt: now,
    aiEnabled: enabled,
  });
}
type MockClaudeReply = string | ((body: any, callIndex: number) => Record<string, unknown>);
function mockNetwork(reply: MockClaudeReply = 'Resposta de demonstração', fail = false) {
  const original = globalThis.fetch;
  const calls: { url: string; body: any }[] = [];
  let aiCall = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, body });
    if (url.includes('anthropic')) {
      if (fail) return new Response('unavailable', { status: 503 });
      if (typeof reply === 'function') return Response.json(reply(body, ++aiCall));
      return Response.json(claudeText(reply));
    }
    if (url.endsWith('/messages'))
      return new Response(JSON.stringify({ messages: [{ id: 'sent-' + crypto.randomUUID() }] }));
    throw new Error('Unexpected external request: ' + url);
  };
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}
async function queueJob(env: Env, job: QueueJob, attempts = 1) {
  let retried = false;
  let acked = false;
  await worker.queue(
    {
      messages: [
        {
          body: job,
          attempts,
          ack() {
            acked = true;
          },
          retry() {
            retried = true;
          },
        },
      ],
    } as any,
    env,
  );
  return { retried, acked };
}

function inbound(env: Env, id: string, messageId = crypto.randomUUID(), text = 'Olá') {
  return queueJob(env, {
    phoneNumberId: 'phone-' + id,
    from: '5511999999999',
    channel: 'whatsapp' as const,
    waMessageId: messageId,
    type: 'text',
    text,
  });
}

test('WhatsApp alterna entre suporte e funil no mesmo contato e respeita pausa individual', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  const original = globalThis.fetch;
  const sent: string[] = [];
  let aiTurns = 0;
  globalThis.fetch = async (input, init) => {
    const body = JSON.parse(String(init?.body));
    if (String(input).includes('anthropic')) {
      aiTurns++;
      const prompt = JSON.stringify(body.system);
      if (aiTurns === 1) {
        assert.match(prompt, /Cliente com algo que já existe/);
        return Response.json(
          claudeText('A equipe pode ajudar com horários e disponibilidade por aqui.'),
        );
      }
      if (aiTurns === 2) {
        assert.match(prompt, /Este contato já interagiu anteriormente/);
        assert.match(JSON.stringify(body.messages), /meu agendamento/);
        return Response.json(claudeText('Qual dia seria melhor para a nova consulta?'));
      }
      return Response.json(claudeText('Claro! Como posso ajudar você hoje?'));
    }
    sent.push(body.text.body);
    return Response.json({ messages: [{ id: 'intent-' + sent.length }] });
  };
  try {
    assert.equal(
      (await inbound(env, user.id, 'existing', 'Preciso de ajuda com meu agendamento.')).acked,
      true,
    );
    assert.equal(sent[0], 'A equipe pode ajudar com horários e disponibilidade por aqui.');
    assert.equal(await db.prepare('SELECT count(*) AS n FROM appointments').first('n'), 0);
    const id = await db
      .prepare('SELECT id FROM conversations WHERE tenant_id=?1')
      .bind(user.id)
      .first<string>('id');
    const path = '/api/channels/whatsapp/conversations/' + id;
    const marked = await api(
      env,
      path + '/customer-status',
      user.cookie,
      { returning_customer: true },
      'PATCH',
    );
    assert.equal(marked.status, 200);
    assert.deepEqual(await marked.json(), { returning_customer: 1 });
    assert.equal(
      (await inbound(env, user.id, 'new-booking', 'Agora quero agendar uma consulta nova.')).acked,
      true,
    );
    assert.equal(sent[1], 'Qual dia seria melhor para a nova consulta?');
    assert.equal((await inbound(env, user.id, 'greeting', 'Oi!')).acked, true);
    assert.equal(sent[2], 'Claro! Como posso ajudar você hoje?');
    assert.equal((await api(env, path + '/pause', user.cookie, { paused: true })).status, 200);
    assert.equal((await inbound(env, user.id, 'paused', 'Mais uma consulta.')).acked, true);
    assert.equal(aiTurns, 3);
    assert.equal(sent.length, 3);
  } finally {
    globalThis.fetch = original;
  }
});

test('WhatsApp receives and replies to BSUIDs and reuses conversations when Meta supplies both identifiers', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  const phoneNumberId = 'phone-' + user.id;
  const phone = '5511999999999';
  const bsuid = 'BR.0012345abcd';
  const newBsuid = 'BR.005678abcd';
  const notify = (id: string, from?: string, fromUserId?: string) =>
    extractJobs({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: phoneNumberId },
                contacts: [
                  { user_id: fromUserId, wa_id: from, profile: { username: 'cliente_teste' } },
                ],
                messages: [
                  {
                    id,
                    ...(from ? { from } : {}),
                    ...(fromUserId ? { from_user_id: fromUserId } : {}),
                    type: 'text',
                    text: { body: 'Olá, pode me ajudar?' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });

  const network = mockNetwork();
  try {
    assert.deepEqual(notify('sem-contato'), []);
    for (const event of [
      notify('telefone', phone),
      notify('vinculo', phone, bsuid),
      notify('sem-telefone', undefined, bsuid),
      notify('novo-contato', undefined, newBsuid),
      notify('vinculo-novo', '5511999998888', newBsuid),
    ]) {
      assert.equal(event.length, 1);
      assert.deepEqual(await queueJob(env, event[0]), { acked: true, retried: false });
    }
    const rows = await db
      .prepare(`SELECT c.id,c.external_contact_id,ct.phone AS wa_contact_phone,ct.whatsapp_bsuid AS wa_contact_bsuid
      FROM conversations c LEFT JOIN contacts ct ON ct.id=c.contact_id
      WHERE c.tenant_id=?1 ORDER BY c.external_contact_id`)
      .bind(user.id)
      .all();
    assert.equal(rows.results.length, 2);
    assert.deepEqual(
      { ...rows.results[0] },
      {
        id: rows.results[0].id,
        external_contact_id: phone,
        wa_contact_phone: phone,
        wa_contact_bsuid: bsuid,
      },
    );
    assert.deepEqual(
      { ...rows.results[1] },
      {
        id: rows.results[1].id,
        external_contact_id: newBsuid,
        wa_contact_phone: '5511999998888',
        wa_contact_bsuid: newBsuid,
      },
    );
    const manual = await api(
      env,
      `/api/channels/whatsapp/conversations/${rows.results[1].id}/send`,
      user.cookie,
      { text: 'Resposta manual' },
    );
    assert.equal(manual.status, 200);
    assert.equal(((await manual.json()) as any).channel_sent, true);
    const sent = network.calls.filter(
      (call) => call.url.endsWith('/messages') && call.url.includes('graph.facebook.com'),
    );
    assert.equal(sent.length, 6);
    assert.equal(sent[0].body.to, phone);
    assert.deepEqual(
      sent.slice(1).map((call) => call.body.recipient),
      [bsuid, bsuid, newBsuid, newBsuid, newBsuid],
    );
    assert.ok(sent.slice(1).every((call) => !('to' in call.body)));
    assert.equal(
      await db
        .prepare(`SELECT COUNT(DISTINCT conversation_id) AS n FROM messages
      WHERE external_message_id IN ('telefone','vinculo','sem-telefone')`)
        .first('n'),
      1,
    );
  } finally {
    network.restore();
  }
});

test('Catálogo fora da regra consulta itens, respeita a opção e confirma reservas com as próprias condições', async () => {
  const { db, env } = setup();
  const owner = await account(env);
  await ready(db, owner.id, false);
  seedCatalogFixture(db.sqlite, owner.id, [
    { ...catalog[0]!, kind: 'service', page: 'services', modality: 'presencial', pricing: 'free' },
    {
      id: 'limpeza',
      kind: 'service',
      page: 'services',
      modality: 'presencial',
      name: 'Limpeza',
      checked: true,
      pricing: 'paid',
      price: '120',
      currency: 'BRL',
      duration: '40 min',
    },
    {
      id: 'kit',
      kind: 'physical',
      page: 'products',
      pricing: 'paid',
      name: 'Kit de cuidados',
      checked: true,
      price: '50',
      currency: 'BRL',
      note: 'Inclui dois itens.',
      fulfillment: 'Retirada na loja',
      checkout_url: 'https://example.test/kit',
    },
    {
      id: 'desativado',
      kind: 'service',
      page: 'services',
      name: 'Desativado',
      checked: false,
      duration: '30 min',
    },
  ]);
  assert.equal((await operate(env, owner.cookie)).status, 200);
  const selectionPath = '/api/attendance/selection';
  const getSelection = async () =>
    ((await (await api(env, selectionPath, owner.cookie)).json()) as any).selection;
  const patch = async (value: object) => {
    const draft = { ...(await getSelection()), ...value };
    const response = await confirmSelection((impactId) =>
      api(env, selectionPath, owner.cookie, { ...draft, impactId }, 'PUT'),
    );
    if (response.ok) assert.equal((await operate(env, owner.cookie)).status, 200);
    return response;
  };
  assert.equal((await patch({ allow_catalog_actions: 'yes' })).status, 400);
  const allowedWhatsapp = async () => (await getSelection()).allow_catalog_actions;
  assert.equal(await allowedWhatsapp(), false);
  const sent: string[] = [];
  const old = globalThis.fetch;
  let handler!: (body: any, step: number) => Record<string, unknown>;
  let step = 0;
  let changeDuringReply = false;
  globalThis.fetch = async (input, init) => {
    const body = JSON.parse(String(init?.body));
    if (String(input).includes('anthropic')) {
      step++;
      if (changeDuringReply && step === 1) {
        changeDuringReply = false;
        assert.equal((await patch({ allow_catalog_actions: false })).status, 200);
      }
      return Response.json(handler(body, step));
    }
    sent.push(body.text.body);
    return Response.json({ messages: [{ id: 'flex-' + sent.length }] });
  };
  const send = async (
    text: string,
    nextHandler: (body: any, step: number) => Record<string, unknown>,
  ) => {
    step = 0;
    handler = nextHandler;
    assert.equal((await inbound(env, owner.id, crypto.randomUUID(), text)).acked, true);
    return sent.at(-1)!;
  };
  try {
    // 1. Com allow_catalog_actions=false, pode consultar detalhes mas link de compra fora da regra é bloqueado.
    const infoReply = await send('Quanto custa o kit?', (body, round) => {
      if (round === 1) return claudeToolUse('consultar_catalogo', { query: 'Kit de cuidados' });
      const result = lastToolResult(body);
      assert.equal(result?.items?.[0]?.price, 'R$ 50,00');
      assert.equal(result?.items?.[0]?.can_act, false);
      return claudeText('O Kit de cuidados custa R$ 50,00.');
    });
    assert.match(infoReply, /R\$ 50,00/);
    assert.doesNotMatch(infoReply, /https:/);

    const blockedBuy = await send('Quero comprar o kit.', (body, round) => {
      assert.ok(!body.tools.some((t: any) => t.name === 'obter_link_compra'));
      if (round === 1) return claudeText('A equipe pode ajudar com a compra do kit.');
      return claudeText('A equipe pode ajudar.');
    });
    assert.match(blockedBuy, /A equipe pode ajudar/);

    assert.equal(
      (await setChannelConfig(env, owner.cookie, 'instagram', { allow_catalog_actions: true }))
        .status,
      400,
    );
    const saved = await patch({ allow_catalog_actions: true });
    assert.equal(saved.status, 200);
    assert.equal(await allowedWhatsapp(), true);
    const bought = await send('Quero comprar o kit.', (body, round) => {
      if (round === 1)
        return claudeToolUse('obter_link_compra', { product_name: 'Kit de cuidados' });
      const result = lastToolResult(body);
      assert.equal(result?.ok, true);
      assert.equal(result?.checkout_url, 'https://example.test/kit');
      return claudeText('Aqui está o link do Kit de cuidados: ' + result!.checkout_url);
    });
    assert.match(bought, /https:\/\/example\.test\/kit/);

    // 3. Agendar serviço fora da regra grava no banco com id, nome e duração oficiais, e rejeita conflito.
    const booked = await send(
      'Quero limpeza dia 2 de janeiro de 2036 às 9h. Meu nome é Ana Silva.',
      (body, round) => {
        if (round === 1) {
          return claudeToolUse('agendar_horario', {
            service_name: 'Limpeza',
            scheduled_at: '2036-01-02 09:00',
            customer_name: 'Ana Silva',
          });
        }
        const result = lastToolResult(body);
        assert.equal(result?.ok, true);
        return claudeText(result!.message);
      },
    );
    assert.match(booked, /📅 Limpeza · .* · com Profissional/);
    const appointment = await db
      .prepare('SELECT service_id, service_name, duration FROM appointments')
      .first();
    assert.deepEqual(
      { ...appointment },
      { service_id: 'limpeza', service_name: 'Limpeza', duration: '40 min' },
    );

    const conflict = await send('Quero outra limpeza no mesmo horário.', (body, round) => {
      if (round === 1) {
        return claudeToolUse('agendar_horario', {
          service_name: 'Limpeza',
          scheduled_at: '2036-01-02 09:00',
          customer_name: 'Ana Silva',
        });
      }
      const result = lastToolResult(body);
      assert.equal(result?.ok, false);
      return claudeText(result!.message);
    });
    assert.match(conflict, /indisponível/);
    assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM appointments').first('n'), 1);

    // 4. Desativar allow_catalog_actions cancela a resposta em andamento.
    changeDuringReply = true;
    step = 0;
    handler = (body, round) => {
      if (body.tools.some((t: any) => t.name === 'obter_link_compra') && round === 1) {
        return claudeToolUse('obter_link_compra', { product_name: 'Kit de cuidados' });
      }
      return claudeText('A equipe pode ajudar você a concluir esse pedido por aqui.');
    };
    const job = {
      phoneNumberId: 'phone-' + owner.id,
      from: '5511999999999',
      channel: 'whatsapp' as const,
      waMessageId: 'flex-revoked',
      type: 'text',
      text: 'Quero comprar o kit de novo.',
    };
    const before = sent.length;
    assert.equal((await queueJob(env, job)).acked, true);
    assert.equal(sent.length, before);
    assert.equal(await allowedWhatsapp(), false);

    // 5. Item desativado não aparece na consulta; encaminhamento de suporte pausa sem disparar QualifiedLead.
    const missingItem = await send('Vocês fazem Desativado?', (body, round) => {
      if (round === 1) return claudeToolUse('consultar_catalogo', { query: 'Desativado' });
      if (round === 2) {
        assert.equal(lastToolResult(body)?.found, 0);
        return claudeToolUse('transferir_para_equipe', {
          reason: 'Faltam informações no catálogo.',
          support: true,
        });
      }
      return claudeText('Vou encaminhar sua dúvida para a equipe.');
    });
    assert.match(missingItem, /Vou encaminhar/);
    assert.match(
      String(
        await db
          .prepare('SELECT handoff_reason FROM conversations WHERE tenant_id=?1')
          .bind(owner.id)
          .first('handoff_reason'),
      ),
      /Faltam informações/,
    );
    assert.equal(
      await db
        .prepare('SELECT ai_paused FROM conversations WHERE tenant_id=?1')
        .bind(owner.id)
        .first('ai_paused'),
      1,
    );
    assert.equal(
      await db
        .prepare("SELECT COUNT(*) AS n FROM tracking_events WHERE webhook_event='ai.handoff'")
        .first('n'),
      0,
    );
  } finally {
    globalThis.fetch = old;
  }
});

test('Workspaces persistem nicho e módulos com IA inicialmente pausada', async () => {
  const { env } = setup();
  for (const health of [false, true]) {
    const workspace = await account(env, { modules: { tracking: false, health } });
    const tenant = (await getTenantById(env.DB, workspace.id))!;
    assert.equal(tenant.vertical, 'agenda');
    assert.equal(tenant.niche_template, health ? 'health_clinic' : null);
    assert.deepEqual(tenant.addons, ['crm']);
    assert.equal(tenant.whatsapp, null);
  }
});

test('Prontidão por objetivo permite venda e qualificação com Agenda incompleta em negócios novos', async () => {
  const { db, env } = setup();
  const store = await account(env, { vertical: 'store', modules: { agenda: false } });
  const consultive = await account(env, { vertical: 'consultive', modules: { agenda: false } });
  const kit = {
    id: 'kit',
    name: 'Kit',
    kind: 'physical' as const,
    pricing: 'paid' as const,
    price: '50',
    currency: 'BRL',
    note: 'Kit completo.',
    fulfillment: 'Retirada',
    checkout_url: 'https://example.test/comprar',
  };
  seedCatalogFixture(db.sqlite, store.id, [kit]);
  assert.equal(
    (
      await api(
        env,
        '/api/attendance/selection',
        store.cookie,
        {
          vertical: 'store',
          updated_at: null,
          products: [{ id: 'kit' }],
          allow_catalog_actions: false,
        },
        'PUT',
      )
    ).status,
    200,
  );
  for (const business of [store, consultive]) {
    connectWhatsAppFixture(db.sqlite, business.id, {
      phone: 'phone-' + business.id,
      token: await encryptTenantToken('mock', 'test-token-encryption-key-ops'),
      diagnosedAt: new Date().toISOString(),
    });
    const { access } = (await (await api(env, '/api/onboarding', business.cookie)).json()) as any;
    // O Consultivo já vem com a Agenda para marcar a visita, sem que ela trave a qualificação.
    assert.equal(access.modules.agenda, business === consultive);
    assert.equal(access.channels.whatsapp.requires_agenda, false);
    assert.equal(access.channels.whatsapp.ready, true);
    assert.equal((await operate(env, business.cookie)).status, 200);
    assert.equal((await operate(env, business.cookie, true, 'instagram')).status, 404);
  }
});

test('Cadastro incompleto, JSON inválido e duplicidade não deixam negócios pela metade', async () => {
  const { db, env } = setup();
  assert.equal(
    (await api(env, '/api/auth/register', '', { email: 'incompleto@test.com' })).status,
    400,
  );
  await account(env, { email: 'unico@test.com' });
  assert.equal(
    (await api(env, '/api/auth/register/code', '', { email: 'UNICO@test.com' })).status,
    409,
  );
  assert.equal((await db.prepare('SELECT count(*) AS n FROM tenants').first<any>()).n, 1);
});
test('Negócio genérico ativa sem Agenda e mantém conversas e envio manual durante a pausa', async () => {
  const { db, env } = setup();
  const workspace = await account(env, { modules: { agenda: false, crm: false } });
  seedCatalogFixture(db.sqlite, workspace.id, [
    {
      id: 'kit',
      name: 'Kit',
      kind: 'physical',
      page: 'products',
      pricing: 'paid',
      price: '50',
      note: 'Kit completo.',
      fulfillment: 'Retirada',
      checkout_url: 'https://example.test/kit',
    },
  ]);
  assert.equal(
    (
      await api(
        env,
        '/api/attendance/selection',
        workspace.cookie,
        {
          vertical: 'store',
          updated_at: null,
          products: [{ id: 'kit' }],
          allow_catalog_actions: false,
        },
        'PUT',
      )
    ).status,
    200,
  );
  const operational = (enabled: boolean) => operate(env, workspace.cookie, enabled);
  const beforeConnect = await api(env, '/api/onboarding', workspace.cookie);
  assert.equal(beforeConnect.status, 200);
  assert.deepEqual(((await beforeConnect.json()) as any).access.readiness, {
    training: true,
    agenda: true,
    whatsapp: false,
  });
  assert.equal((await operational(true)).status, 404);
  const mockTokenEnc = await encryptTenantToken('mock', 'test-token-encryption-key-ops');
  connectWhatsAppFixture(db.sqlite, workspace.id, {
    phone: 'phone-' + workspace.id,
    token: mockTokenEnc,
    diagnosedAt: new Date().toISOString(),
  });
  const configSave = await api(
    env,
    '/api/business/config',
    workspace.cookie,
    {
      hours: null,
      business_description: 'Orçamentos de serviços locais.',
    },
    'PATCH',
  );
  assert.equal(configSave.status, 200);
  assert.equal((await operational(true)).status, 200);
  assert.equal((await getTenantById(env.DB, workspace.id))!.whatsapp?.ai_enabled, 1);
  for (const route of ['/api/appointments', '/api/agenda/blocks']) {
    const blocked = await api(env, route, workspace.cookie);
    assert.equal(blocked.status, 403);
    assert.equal(((await blocked.json()) as any).code, 'MODULE_DISABLED');
  }
  const peopleAllowed = await api(env, '/api/professionals', workspace.cookie);
  assert.equal(peopleAllowed.status, 200);
  const network = mockNetwork((body, call) => {
    if (call === 1)
      return claudeToolUse('agendar_horario', {
        customer_name: 'Contato',
        scheduled_at: '2030-01-01 11:00',
      });
    assert.equal(lastToolResult(body)?.ok, false);
    return claudeText('A equipe pode ajudar com horários por aqui.');
  });
  try {
    await inbound(env, workspace.id);
    assert.equal(await db.prepare('SELECT count(*) AS n FROM appointments').first('n'), 0);
    const model = network.calls.find((call) => call.url.includes('anthropic'));
    const automatic = network.calls.find(
      (call) => call.url.endsWith('/messages') && call.body?.type === 'text',
    );
    assert.ok(model);
    assert.ok(!model.body.tools.some((t: any) => t.name === 'agendar_horario'));
    assert.doesNotMatch(JSON.stringify(model.body), /Odontologia|<<<AGENDAR/);
    assert.doesNotMatch(automatic?.body.text.body || '', /Agendado|<<<AGENDAR/);
    assert.equal((await operational(false)).status, 200);
    assert.equal((await getTenantById(env.DB, workspace.id))!.whatsapp?.ai_enabled, 0);
    const calls = network.calls.length;
    await inbound(env, workspace.id);
    assert.equal(network.calls.length, calls);
    const response = await api(env, '/api/channels/whatsapp/conversations', workspace.cookie);
    const { conversations } = (await response.json()) as any;
    assert.equal(response.status, 200);
    const sent = await api(
      env,
      `/api/channels/whatsapp/conversations/${conversations[0].id}/send`,
      workspace.cookie,
      { text: 'Atendimento manual' },
    );
    assert.equal(sent.status, 200);
    assert.equal(((await sent.json()) as any).channel_sent, true);
  } finally {
    network.restore();
  }
});

test('PATCH de profissional atualiza o nome sem gravar configuração do negócio', async () => {
  const { db, env } = setup();
  const workspace = await account(env);
  const id = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(workspace.id)
    .first('id');
  const rename = await api(
    env,
    '/api/professionals',
    workspace.cookie,
    { id, name: 'Novo nome' },
    'PATCH',
  );
  assert.equal(rename.status, 200);
  assert.equal(
    await db.prepare('SELECT name FROM business_people WHERE id=?1').bind(id).first('name'),
    'Novo nome',
  );
  assert.equal(
    JSON.parse((await getTenantById(env.DB, workspace.id))!.business_profile).business_name,
    businessConfig.business_name,
  );
});

test('Cadastro libera Suporte e simulação imediatamente', async () => {
  const { env } = setup();
  const user = await account(env);
  const network = mockNetwork();
  try {
    assert.equal(
      (
        await api(env, '/api/attendance/simulation', user.cookie, {
          channel: 'whatsapp',
          message: 'oi',
          ruleId: user.rule,
          requestId: crypto.randomUUID(),
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await api(env, '/api/support/chat', user.cookie, {
          message: 'Como funciona?',
          requestId: crypto.randomUUID(),
        })
      ).status,
      200,
    );
    assert.equal(network.calls.length, 2);
    assert.ok(!JSON.stringify(network.calls[0].body).includes('CRO'));
  } finally {
    network.restore();
  }
});

test('Suporte pertence à conta desde o cadastro até a troca de negócio', async () => {
  const { db, env } = setup();
  const user = await registerAccount(env);
  const another = await account(env);
  const network = mockNetwork();
  try {
    const empty = await api(env, '/api/support', user.cookie);
    assert.equal(empty.status, 200);
    assert.deepEqual(await empty.json(), { threadId: null, messages: [], before: null });
    const sent = await api(env, '/api/support/chat', user.cookie, {
      message: 'Como começo?',
      requestId: crypto.randomUUID(),
    });
    assert.equal(sent.status, 200);
    const state = (await sent.json()) as { threadId: string };
    const workspace = await createTestBusinessFor(env, user.cookie, 'Primeiro negócio', 'agenda');
    const teamId = 'team-another-' + another.userId;
    await db
      .prepare('INSERT INTO account_teams(id,owner_user_id,name,slug) VALUES(?1,?2,?3,?4)')
      .bind(teamId, another.userId, 'Equipe Another', 'equipe-another')
      .run();
    await db
      .prepare(
        "INSERT INTO team_members(id,team_id,user_id,role,all_workspaces) VALUES('tm-sup',?1,?2,'member',1)",
      )
      .bind(teamId, user.userId)
      .run();
    const ownPage = await api(env, `/${user.userSlug}/${workspace.slug}`, user.cookie);
    assert.equal(ownPage.status, 200);
    const ownCookie = ownPage.headers.get('set-cookie')!.split(';')[0];
    assert.deepEqual(
      await (await api(env, '/api/support?threadId=' + state.threadId, ownCookie)).json(),
      state,
    );

    const teamToken = await createSessionToken(
      {
        userId: user.userId,
        userSlug: user.userSlug,
        tenantId: another.id,
        teamId,
        email: 'user@test.com',
        name: 'User',
        role: 'user',
      },
      env.AUTH_SECRET,
    );
    const teamPage = await worker.fetch(
      new Request(`https://equipe-another.pazo.dev/${user.userSlug}/${another.slug}`, {
        headers: { 'X-Requested-With': 'Pazo', cookie: `auth_session=${teamToken}` },
      }),
      env,
    );
    assert.equal(teamPage.status, 200);
    const teamCookie = teamPage.headers.get('set-cookie')!.split(';')[0];
    const teamSupport = await worker.fetch(
      new Request(`https://equipe-another.pazo.dev/api/support?threadId=${state.threadId}`, {
        headers: { 'X-Requested-With': 'Pazo', cookie: teamCookie },
      }),
      env,
    );
    assert.deepEqual(await teamSupport.json(), state);
    assert.deepEqual(
      await (await api(env, '/api/support?workspace=outro', another.cookie)).json(),
      { threadId: null, messages: [], before: null },
    );
    assert.equal(
      (await api(env, '/api/support?threadId=' + state.threadId, another.cookie)).status,
      404,
    );
    assert.deepEqual(await (await api(env, '/api/support/conversations', another.cookie)).json(), {
      conversations: [],
      before: null,
    });
    const secondId = crypto.randomUUID();
    const second = await api(env, '/api/support/chat', user.cookie, {
      threadId: secondId,
      newThread: true,
      message: 'Outra pergunta',
      requestId: crypto.randomUUID(),
    });
    assert.equal(second.status, 200);
    const { conversations } = (await (
      await api(env, '/api/support/conversations', user.cookie)
    ).json()) as any;
    assert.deepEqual(
      conversations.map((item) => item.id),
      [secondId, state.threadId],
    );
    assert.equal(
      (await api(env, '/api/support/reset', user.cookie, { threadId: state.threadId })).status,
      404,
    );
    assert.deepEqual(
      await (await api(env, '/api/support?threadId=' + state.threadId, user.cookie)).json(),
      state,
    );
  } finally {
    network.restore();
  }
});

test('Histórico de suporte pagina por atividade e esconde conversas vencidas antes da limpeza', async () => {
  const { db, env } = setup();
  const user = await registerAccount(env);
  const now = Date.now();
  for (let i = 0; i < 32; i++) {
    const id = 'conversa-' + String(i).padStart(2, '0');
    await db
      .prepare('INSERT INTO support_threads(id,user_id,updated_at) VALUES(?1,?2,?3)')
      .bind(id, user.userId, new Date(now - (i === 31 ? 366 : 1) * 86_400_000).toISOString())
      .run();
  }
  const first = (await (await api(env, '/api/support/conversations', user.cookie)).json()) as any;
  assert.equal(first.conversations.length, 30);
  assert.ok(first.before);
  const second = (await (
    await api(
      env,
      '/api/support/conversations?before=' + encodeURIComponent(first.before),
      user.cookie,
    )
  ).json()) as any;
  assert.deepEqual(
    second.conversations.map((row) => row.id),
    ['conversa-00'],
  );
  assert.equal(second.before, null);
  assert.equal((await api(env, '/api/support?threadId=conversa-31', user.cookie)).status, 404);
  assert.equal(
    (
      await api(env, '/api/support/chat', user.cookie, {
        threadId: 'conversa-31',
        message: 'oi',
        requestId: crypto.randomUUID(),
      })
    ).status,
    404,
  );
  await purgeExpiredSupportData(env.DB, now);
  assert.equal(
    await db.prepare("SELECT id FROM support_threads WHERE id='conversa-31'").first(),
    null,
  );
});

test('Título da primeira resposta permanece ao retomar a conversa', async () => {
  const { env } = setup();
  const user = await registerAccount(env);
  const network = mockNetwork(
    JSON.stringify({ reply: 'Abra a Agenda.', title: 'Configurar a Agenda' }),
  );
  let threadId: string;
  try {
    const response = await api(env, '/api/support/chat', user.cookie, {
      message: 'Onde ajusto horários?',
      requestId: crypto.randomUUID(),
    });
    assert.equal(response.status, 200);
    const state = (await response.json()) as any;
    assert.equal(state.messages.at(-1).content, 'Abra a Agenda.');
    threadId = state.threadId;
    assert.equal(network.calls.length, 1);
  } finally {
    network.restore();
  }
  const next = mockNetwork('Abra Conversas.');
  try {
    assert.equal(
      (
        await api(env, '/api/support/chat', user.cookie, {
          threadId,
          message: 'Onde vejo mensagens?',
          requestId: crypto.randomUUID(),
        })
      ).status,
      200,
    );
    const { conversations } = (await (
      await api(env, '/api/support/conversations', user.cookie)
    ).json()) as any;
    assert.equal(conversations[0].title, 'Configurar a Agenda');
    assert.doesNotMatch(JSON.stringify(next.calls[0].body), /Responda em JSON/);
  } finally {
    next.restore();
  }
});

test('Simulador usa o canal salvo, lê anexos e reaproveita o resultado em retentativas', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  const path = '/api/attendance/simulation';
  let transcriptions = 0;
  env.AI = {
    run: async (_model, input) => {
      transcriptions++;
      assert.ok(input.audio);
      return { text: 'Transcrição exclusiva' };
    },
  } as Env['AI'];
  let instagramFunnel = '';
  const send = (channel: string, file: File, requestId = crypto.randomUUID(), message = '') => {
    const data = new FormData();
    data.set(
      'data',
      JSON.stringify({
        channel,
        ruleId: channel === 'instagram' ? instagramFunnel : user.rule,
        requestId,
        message,
      }),
    );
    data.set('file', file);
    return worker.fetch(
      new Request('https://pazo.test' + path, {
        method: 'POST',
        headers: { 'X-Requested-With': 'Pazo', cookie: user.cookie },
        body: data,
      }),
      env,
    );
  };
  const network = mockNetwork();
  try {
    await setLinkedRuleBehavior(env, user.cookie, 'whatsapp', {
      custom_instructions: 'MARCADOR_WA',
    });
    instagramFunnel = await seedRule(
      env.DB,
      user.id,
      {
        ...handoffRule,
        behavior: { custom_instructions: 'MARCADOR_IG' },
      },
      'instagram',
    );
    assert.equal(
      (await setChannelConfig(env, user.cookie, 'instagram', { rule_id: instagramFunnel })).status,
      200,
    );
    const txt = await send(
      'instagram',
      new File(['Conteúdo do TXT'], 'arquivo.txt', { type: 'text/plain' }),
    );
    assert.equal(txt.status, 200);
    const txtPrompt = JSON.stringify(network.calls.at(-1)?.body);
    assert.match(txtPrompt, /Conteúdo do TXT/);
    assert.match(txtPrompt, /MARCADOR_IG/);
    assert.doesNotMatch(txtPrompt, /MARCADOR_WA/);

    const pdf = await send(
      'whatsapp',
      new File(['%PDF-1.4\n%%EOF'], 'exemplo.pdf', { type: 'application/pdf' }),
    );
    assert.equal(pdf.status, 200);
    assert.equal(network.calls.at(-1)?.body.messages.at(-1).content[0].type, 'document');
    assert.match(JSON.stringify(network.calls.at(-1)?.body), /MARCADOR_WA/);

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aBGcAAAAASUVORK5CYII=',
      'base64',
    );
    const photo = await send(
      'instagram',
      new File([pngBytes], 'exemplo.png', { type: 'image/png' }),
    );
    assert.equal(photo.status, 200);
    assert.equal(network.calls.at(-1)?.body.messages.at(-1).content[0].type, 'image');

    const bytes = Buffer.alloc(44 + 3200);
    bytes.write('RIFF');
    bytes.writeUInt32LE(bytes.length - 8, 4);
    bytes.write('WAVEfmt ', 8);
    bytes.writeUInt32LE(16, 16);
    bytes.writeUInt16LE(1, 20);
    bytes.writeUInt16LE(1, 22);
    bytes.writeUInt32LE(16000, 24);
    bytes.writeUInt32LE(32000, 28);
    bytes.writeUInt16LE(2, 32);
    bytes.writeUInt16LE(16, 34);
    bytes.write('data', 36);
    bytes.writeUInt32LE(3200, 40);
    const wav = new File([bytes], 'exemplo.wav', { type: 'audio/wav' });
    const requestId = crypto.randomUUID();
    const audio = await send('instagram', wav, requestId, 'Olá');
    assert.equal(audio.status, 200);
    const result = (await audio.json()) as {
      transcript: string;
      userContext: string;
    };
    assert.equal(result.transcript, 'Transcrição exclusiva');
    assert.match(result.userContext, /Olá.*Transcrição exclusiva/s);
    assert.deepEqual(await (await send('instagram', wav, requestId, 'Olá')).json(), result);
    assert.equal(transcriptions, 1);
    assert.equal((await send('whatsapp', wav, requestId, 'Olá')).status, 409);
    const invalidPdf = await send(
      'instagram',
      new File(['inválido'], 'ruim.pdf', { type: 'application/pdf' }),
    );
    assert.equal(invalidPdf.status, 400);
    assert.equal(invalidPdf.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await invalidPdf.json(), { error: 'Envie um PDF válido.' });
    assert.equal(
      (
        await send(
          'instagram',
          new File([Buffer.alloc(33 * 1024)], 'grande.txt', { type: 'text/plain' }),
        )
      ).status,
      413,
    );
    env.AI = undefined;
    const unavailableRequestId = crypto.randomUUID();
    const unavailable = await send('instagram', wav, unavailableRequestId, 'Olá');
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await unavailable.json(), {
      error: 'A transcrição está indisponível. Tente novamente em instantes.',
    });
    const failed = await db
      .prepare(
        'SELECT status FROM attendance_simulation_requests WHERE tenant_id=?1 AND request_id=?2',
      )
      .bind(user.id, unavailableRequestId)
      .first('status');
    assert.equal(failed, 'failed');
    assert.equal((await api(env, '/api/support/simulation', user.cookie, {})).status, 404);
    assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM messages').first('n'), 0);
    assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM appointments').first('n'), 0);
    assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM support_messages').first('n'), 0);
    assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM plan_usage').first('n'), 0);
    assert.equal(network.calls.length, 4);
  } finally {
    network.restore();
  }
});
test('Ambos os modos são incapazes de marcar, confirmar, ler agenda ou enviar WhatsApp', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  await db
    .prepare(
      "INSERT INTO appointments(tenant_id,contact_phone,contact_name,scheduled_at,status,professional_id,ends_at) SELECT ?1,'paciente','Dado sigiloso','2030-01-01 10:00','scheduled',id,'2030-01-01 10:30' FROM business_people WHERE tenant_id=?1",
    )
    .bind(user.id)
    .run();
  const network = mockNetwork(
    'Simulação <<<AGENDAR: {"contact_name":"Falso","scheduled_at":"2030-01-01 11:00"}>>> <<<CONFIRMAR: {"appointment_id":1}>>>',
  );
  try {
    for (const path of ['/api/support/chat', '/api/attendance/simulation']) {
      const res = await api(env, path, user.cookie, {
        message: 'Agende',
        ...(path.includes('simulation') ? { channel: 'whatsapp', ruleId: user.rule } : {}),
        requestId: crypto.randomUUID(),
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as any;
      assert.ok(!(data.reply ?? data.messages.at(-1).content).includes('<<<'));
    }
    assert.equal((await db.prepare('SELECT count(*) AS n FROM appointments').first<any>()).n, 1);
    assert.equal(
      (await db.prepare('SELECT status FROM appointments').first<any>()).status,
      'scheduled',
    );
    assert.equal((await db.prepare('SELECT count(*) AS n FROM messages').first<any>()).n, 0);
    assert.equal(network.calls.length, 2);
    assert.ok(!JSON.stringify(network.calls).includes('Dado sigiloso'));
  } finally {
    network.restore();
  }
});
test('Suporte é idempotente e simulação usa uma conversa independente', async () => {
  const { db, env } = setup();
  const user = await account(env);
  const requestId = crypto.randomUUID();
  const network = mockNetwork();
  try {
    for (let i = 0; i < 2; i++)
      assert.equal(
        (await api(env, '/api/support/chat', user.cookie, { message: 'oi', requestId })).status,
        200,
      );
    assert.equal(network.calls.length, 1);
    assert.equal(
      (
        await api(env, '/api/attendance/simulation', user.cookie, {
          channel: 'whatsapp',
          message: 'mais',
          ruleId: user.rule,
          requestId: crypto.randomUUID(),
        })
      ).status,
      200,
    );
    assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM plan_usage').first('n'), 0);
  } finally {
    network.restore();
  }
});
test('A conta pode ler outros chats enquanto a resposta pendente fica ligada à origem', async () => {
  const { db, env } = setup();
  const user = await registerAccount(env);
  const original = globalThis.fetch;
  let signalStarted: () => void;
  let release: () => void;
  const started = new Promise<void>((resolve) => {
    signalStarted = resolve;
  });
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  globalThis.fetch = async () => {
    signalStarted();
    await paused;
    return Response.json({
      content: [{ type: 'text', text: 'Resposta pendente' }],
      stop_reason: 'end_turn',
    });
  };
  const first = 'pendente';
  const other = 'outro-chat';
  await db
    .prepare('INSERT INTO support_threads(id,user_id) VALUES(?1,?2)')
    .bind(other, user.userId)
    .run();
  const send = api(env, '/api/support/chat', user.cookie, {
    threadId: first,
    newThread: true,
    requestId: crypto.randomUUID(),
    message: 'Dúvida',
  });
  try {
    await Promise.race([
      started,
      send.then((response) => {
        throw new Error('Envio terminou antes da IA: ' + response.status);
      }),
    ]);
    const pending = (await (
      await api(env, '/api/support?threadId=' + first, user.cookie)
    ).json()) as any;
    assert.equal(pending.turn.status, 'pending');
    assert.deepEqual(
      pending.messages.map((message) => message.content),
      ['Dúvida'],
    );
    const elsewhere = (await (
      await api(env, '/api/support?threadId=' + other, user.cookie)
    ).json()) as any;
    assert.equal(elsewhere.turn, null);
    assert.deepEqual(elsewhere.messages, []);
    const busy = await api(env, '/api/support/chat', user.cookie, {
      threadId: 'terceiro-chat',
      newThread: true,
      requestId: crypto.randomUUID(),
      message: 'Pergunta simultânea',
    });
    assert.equal(busy.status, 429);
    assert.equal(
      await db.prepare("SELECT id FROM support_threads WHERE id='terceiro-chat'").first(),
      null,
    );
  } finally {
    release();
    await send;
    globalThis.fetch = original;
  }
  const final = (await (
    await api(env, '/api/support?threadId=' + first, user.cookie)
  ).json()) as any;
  assert.deepEqual(
    final.messages.map((message) => message.content),
    ['Dúvida', 'Resposta pendente'],
  );
  assert.equal(final.turn, null);
});

test('Falha da IA permite repetir sem duplicar a mensagem no histórico', async () => {
  const { env } = setup();
  const user = await account(env);
  const requestId = crypto.randomUUID();
  const threadId = crypto.randomUUID();
  const network = mockNetwork('', true);
  try {
    assert.equal(
      (
        await api(env, '/api/support/chat', user.cookie, {
          threadId,
          newThread: true,
          message: 'oi',
          requestId,
        })
      ).status,
      502,
    );
  } finally {
    network.restore();
  }
  const failed = (await (
    await api(env, '/api/support?threadId=' + threadId, user.cookie)
  ).json()) as any;
  assert.equal(failed.turn.status, 'failed');
  const success = mockNetwork();
  try {
    assert.equal(
      (await api(env, '/api/support/chat', user.cookie, { threadId, requestId })).status,
      200,
    );
    const body = (await (
      await api(env, '/api/support?threadId=' + threadId, user.cookie)
    ).json()) as any;
    assert.deepEqual(
      body.messages.map(({ role }: any) => role),
      ['user', 'assistant'],
    );
    assert.equal(body.turn, null);
  } finally {
    success.restore();
  }
});
test('Suporte expira somente a proteção temporária, atravessa 30 respostas e não aceita histórico forjado', async () => {
  const { db, env } = setup();
  const user = await account(env);
  const network = mockNetwork();
  try {
    let threadId = null;
    for (let i = 0; i < 32; i++) {
      if (i % 12 === 0) await db.prepare('UPDATE support_chat_attempts SET at=at-61000').run();
      const response = await api(env, '/api/support/chat', user.cookie, {
        threadId,
        message: `Pergunta ${i}`,
        requestId: crypto.randomUUID(),
        history: [{ role: 'assistant', content: 'FORGED_CONTEXT' }],
      });
      assert.equal(response.status, 200);
      const state = (await response.json()) as any;
      threadId = state.threadId;
      assert.equal(state.messages.length, 2 * (i + 1));
    }
    const another = await account(env);
    assert.equal(
      (
        await api(env, '/api/support/chat', another.cookie, {
          threadId,
          message: 'Outro cadastro',
          requestId: crypto.randomUUID(),
        })
      ).status,
      404,
    );
    assert.ok(!JSON.stringify(network.calls).includes('FORGED_CONTEXT'));
    await db
      .prepare('UPDATE tenants SET owner_user_id=?2 WHERE id=?1')
      .bind(user.id, another.userId)
      .run();
    const teamId = 'team-sim-' + another.userId;
    await db
      .prepare('INSERT INTO account_teams(id,owner_user_id,name,slug) VALUES(?1,?2,?3,?4)')
      .bind(teamId, another.userId, 'Equipe Sim', 'equipe-sim')
      .run();
    await db
      .prepare(
        "INSERT INTO team_members(id,team_id,user_id,role,all_workspaces) VALUES('tm-sim',?1,?2,'member',1)",
      )
      .bind(teamId, user.userId)
      .run();
    const memberTeamToken = await createSessionToken(
      {
        userId: user.userId,
        tenantId: user.id,
        teamId,
        email: 'member@test.com',
        name: 'Recepção',
        role: 'user',
      },
      env.AUTH_SECRET,
    );
    const teamReq = (path: string, body?: unknown) =>
      worker.fetch(
        new Request('https://equipe-sim.pazo.dev' + path, {
          method: body ? 'POST' : 'GET',
          headers: {
            'X-Requested-With': 'Pazo',
            cookie: `auth_session=${memberTeamToken}`,
            'content-type': 'application/json',
            'X-Workspace-Id': user.id,
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
        env,
      );
    const state = (await (await teamReq('/api/support?threadId=' + threadId)).json()) as any;
    assert.equal(state.threadId, threadId);
    assert.equal(state.messages.length, 64);
    assert.equal(
      (
        await teamReq('/api/attendance/simulation', {
          message: 'oi',
          requestId: crypto.randomUUID(),
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await teamReq('/api/support/chat', {
          threadId,
          message: 'Sou da recepção',
          requestId: crypto.randomUUID(),
        })
      ).status,
      200,
    );
  } finally {
    network.restore();
  }
});

test('Rajada e concorrência são limitadas sem dificultar o reenvio idempotente', async () => {
  const { env } = setup();
  const user = await account(env);
  const network = mockNetwork();
  try {
    const attempt = {
      channel: 'whatsapp',
      message: 'oi',
      ruleId: user.rule,
      requestId: crypto.randomUUID(),
    };
    const racing = await Promise.all(
      Array.from({ length: 4 }, () => api(env, '/api/attendance/simulation', user.cookie, attempt)),
    );
    assert.ok(racing.every((response) => [200, 409].includes(response.status)));
    assert.equal(network.calls.length, 1);
    for (let i = 0; i < 11; i++) {
      assert.equal(
        (
          await api(env, '/api/attendance/simulation', user.cookie, {
            ...attempt,
            requestId: crypto.randomUUID(),
          })
        ).status,
        200,
      );
    }
    const denied = await api(env, '/api/attendance/simulation', user.cookie, {
      ...attempt,
      requestId: crypto.randomUUID(),
    });
    assert.equal(denied.status, 429);
    assert.ok(denied.headers.get('retry-after'));
    assert.equal((await api(env, '/api/attendance/simulation', user.cookie, attempt)).status, 200);
    assert.equal(
      (
        await api(env, '/api/attendance/simulation', user.cookie, {
          ...attempt,
          message: 'outra pergunta',
        })
      ).status,
      409,
    );
    assert.equal(network.calls.length, 12);
  } finally {
    network.restore();
  }
});

test('Suporte e simulação exigem autenticação e uma mensagem válida', async () => {
  const { env } = setup();
  const user = await account(env);
  for (const route of ['/api/support/chat', '/api/attendance/simulation']) {
    assert.equal(
      (await api(env, route, '', { message: 'oi', requestId: crypto.randomUUID() })).status,
      401,
    );
    assert.equal(
      (await api(env, route, user.cookie, { message: '', requestId: crypto.randomUUID() })).status,
      400,
    );
  }
});
test('Usuário pausado não consegue usar endpoints com cookie antigo', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await db.prepare('UPDATE users SET active=0 WHERE id=?1').bind(user.userId).run();
  assert.equal((await api(env, '/api/business/config', user.cookie)).status, 401);
  assert.equal(
    (await api(env, '/api/workspace/operational', user.cookie, { enabled: true })).status,
    401,
  );
});
test('Onboarding usa o negócio selecionado e expõe apenas dados operacionais', async () => {
  const { env } = setup();
  const workspace = await account(env);
  const response = await api(env, '/api/onboarding', workspace.cookie);
  const { access } = (await response.json()) as any;
  assert.equal(response.status, 200);
  assert.equal(access.modules.health, false);
  assert.equal(access.channels.whatsapp.enabled, false);
  assert.equal(access.channels.instagram.enabled, false);
  assert.equal(access.plan, undefined);
});

test('Bloqueios exigem preparação e não criam consultas, pacientes ou lembretes', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  const prof = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<any>();
  const res = await api(env, '/api/agenda/blocks', user.cookie, {
    professionalId: prof.id,
    startsAt: '2030-01-01T10:00',
    endsAt: '2030-01-01T11:00',
  });
  assert.equal(res.status, 201);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM appointments').first<any>()).n, 0);
  assert.equal(
    (
      await checkAppointmentConflict(
        env.DB,
        user.id,
        '2030-01-01 10:30',
        '30 min',
        undefined,
        prof.id,
      )
    ).conflict,
    true,
  );
  assert.equal(
    (
      await checkAppointmentConflict(
        env.DB,
        user.id,
        '2030-01-01 11:00',
        '30 min',
        undefined,
        prof.id,
      )
    ).conflict,
    false,
  );
});
test('Datas impossíveis e profissionais de outro negócio são recusados', async () => {
  const { db, env } = setup();
  const a = await account(env),
    b = await account(env);
  await ready(db, a.id);
  await ready(db, b.id);
  const prof = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(b.id)
    .first<any>();
  await assertNotFoundWithoutChanges(
    db,
    () =>
      api(env, '/api/agenda/blocks', a.cookie, {
        professionalId: prof.id,
        startsAt: '2030-01-01T10:00',
        endsAt: '2030-01-01T11:00',
      }),
    'POST /api/agenda/blocks',
  );
  assert.equal(
    (await checkAppointmentConflict(env.DB, a.id, '2030-02-30 10:00', '30 min')).conflict,
    true,
  );
  assert.equal(
    (await checkAppointmentConflict(env.DB, a.id, 'A combinar', '30 min')).conflict,
    true,
  );
});
test('Ocupações externas e períodos exclusivos exigem confirmação de manutenção', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  assert.equal(
    (await api(env, '/api/onboarding/agenda', user.cookie, { mode: 'external_manual' })).status,
    400,
  );
  assert.equal(
    (
      await api(env, '/api/onboarding/agenda', user.cookie, {
        mode: 'dedicated',
        maintenanceAcknowledged: true,
      })
    ).status,
    200,
  );
});
test('Fila e cron não chamam IA nem enviam mensagens enquanto pausados', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  setWhatsAppAiFixture(db.sqlite, user.id, false);
  const tomorrow = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
  }).format(new Date(Date.now() + 86400000));
  await db
    .prepare(
      "INSERT INTO appointments(tenant_id,contact_phone,contact_name,scheduled_at,status,professional_id,ends_at) SELECT ?1,'5511999999999','Pessoa',?2,'scheduled',id,substr(?2,1,11)||'10:30' FROM business_people WHERE tenant_id=?1",
    )
    .bind(user.id, tomorrow + ' 10:00')
    .run();
  const network = mockNetwork();
  try {
    await inbound(env, user.id);
    const cron = await runDayBeforeConfirmations(env, user.id);
    assert.equal(cron.sent, 0);
    assert.equal(network.calls.length, 0);
  } finally {
    network.restore();
  }
});
test('Salvar treinamento completo revisa automaticamente; incompleto bloqueia operação', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  await seedCatalog(env.DB, user.id);
  assert.equal(
    (await api(env, '/api/business/config', user.cookie, businessConfig, 'PATCH')).status,
    200,
  );
  assert.equal(
    (await loadCommercialAccess(env.DB, (await getTenantById(env.DB, user.id))!, 'whatsapp'))
      .can_operate,
    true,
  );
  assert.equal(
    (await api(env, '/api/business/config', user.cookie, { ...businessConfig, hours: '' }, 'PATCH'))
      .status,
    200,
  );
  assert.equal(
    (await loadCommercialAccess(env.DB, (await getTenantById(env.DB, user.id))!, 'whatsapp'))
      .can_operate,
    false,
  );
  assert.equal(
    (await loadCommercialAccess(env.DB, (await getTenantById(env.DB, user.id))!, 'whatsapp'))
      .readiness.training,
    false,
  );
});

test('Rotas de importação foram removidas e bloqueios antigos continuam removíveis', async () => {
  const { db, env } = setup();
  const user = await account(env);
  const employee = (await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<number>('id'))!;
  await db
    .prepare(`INSERT INTO appointment_blocks(tenant_id,professional_id,starts_at,ends_at)
    VALUES(?1,?2,'2030-01-01 10:00','2030-01-01 11:00')`)
    .bind(user.id, employee)
    .run();

  for (const operation of ['preview', 'commit', 'undo']) {
    const response = await api(env, '/api/agenda/import/' + operation, user.cookie, {
      batchId: 'old',
      confirmed: true,
    });
    assert.equal(response.status, 404);
  }
  const response = await api(env, '/api/agenda/blocks', user.cookie);
  const { blocks } = (await response.json()) as {
    blocks: { id: number; professional_id: number }[];
  };
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].professional_id, employee);
  assert.equal(
    (await api(env, '/api/agenda/blocks', user.cookie, { id: blocks[0].id }, 'DELETE')).status,
    200,
  );
  assert.deepEqual(db.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
});

test('Agendamento exige serviço e profissional habilitado e guarda os dados do catálogo', async () => {
  const { db, env } = setup();
  const user = await account(env);
  const professionalId = (await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<number>('id'))!;
  const teammate = await api(env, '/api/professionals', user.cookie, { name: 'Outra pessoa' });
  assert.equal(teammate.status, 200);
  const url = '/api/appointments';
  const booking = {
    contactName: 'Pessoa',
    serviceId: 'avaliacao',
    professionalId,
    scheduledAt: '2030-01-01 09:00',
    status: 'scheduled',
  };
  assert.equal(
    (await api(env, url, user.cookie, { ...booking, serviceId: undefined })).status,
    400,
  );
  assert.equal(
    (await api(env, url, user.cookie, { ...booking, professionalId: null })).status,
    400,
  );
  await db
    .prepare('UPDATE agenda_schedules SET catalog_scope_json=?2 WHERE person_id=?1')
    .bind(professionalId, JSON.stringify({ mode: 'only', ids: [] }))
    .run();
  assert.equal((await api(env, url, user.cookie, booking)).status, 400);
  await db
    .prepare('UPDATE agenda_schedules SET catalog_scope_json=NULL WHERE person_id=?1')
    .bind(professionalId)
    .run();
  await db.prepare('UPDATE business_people SET active=0 WHERE id=?1').bind(professionalId).run();
  assert.equal((await api(env, url, user.cookie, booking)).status, 400);
  await db.prepare('UPDATE business_people SET active=1 WHERE id=?1').bind(professionalId).run();
  const saved = await api(env, url, user.cookie, {
    ...booking,
    serviceName: 'Inventado',
    duration: '5 min',
  });
  assert.equal(saved.status, 200);
  const { id } = (await saved.json()) as { id: number };
  const row = await db
    .prepare(
      'SELECT service_id,service_name,duration,professional_id FROM appointments WHERE id=?1',
    )
    .bind(id)
    .first();
  assert.deepEqual(
    { ...row },
    {
      service_id: 'avaliacao',
      service_name: 'Avaliação',
      duration: '30 min',
      professional_id: professionalId,
    },
  );
  assert.equal(
    (await api(env, url, user.cookie, { id, professionalId: null }, 'PATCH')).status,
    400,
  );
  const alternate = await api(env, '/api/professionals', user.cookie, {
    name: 'Alternativa',
    active: false,
  });
  assert.equal(alternate.status, 200);
  const { id: alternateId } = (await alternate.json()) as { id: number };
  const reassign = () => api(env, url, user.cookie, { id, professionalId: alternateId }, 'PATCH');
  assert.equal((await reassign()).status, 400);
  await db.prepare('UPDATE business_people SET active=0 WHERE id=?1').bind(professionalId).run();
  await db.prepare('UPDATE business_people SET active=1 WHERE id=?1').bind(alternateId).run();
  await db
    .prepare('UPDATE agenda_schedules SET catalog_scope_json=?2 WHERE person_id=?1')
    .bind(alternateId, JSON.stringify({ mode: 'only', ids: [] }))
    .run();
  assert.equal((await reassign()).status, 400);
  await db
    .prepare('UPDATE agenda_schedules SET catalog_scope_json=NULL WHERE person_id=?1')
    .bind(alternateId)
    .run();
  assert.equal((await reassign()).status, 200);
  assert.equal(
    await db
      .prepare('SELECT professional_id FROM appointments WHERE id=?1')
      .bind(id)
      .first('professional_id'),
    alternateId,
  );
  assert.equal((await api(env, url, user.cookie, { id, status: 'canceled' }, 'PATCH')).status, 200);
  assert.equal(
    (await api(env, '/api/professionals', user.cookie, { id: alternateId }, 'DELETE')).status,
    409,
  );
});

function configureBilling(env: Env) {
  Object.assign(env, {
    STRIPE_ENABLED: 'true',
    STRIPE_ENVIRONMENT: 'sandbox',
    STRIPE_TEST_ENTITLEMENTS: 'true',
    STRIPE_SECRET_KEY: 'sk_test_mock',
    STRIPE_WEBHOOK_SECRET: 'whsec_mock',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_mock',
    STRIPE_PRO_MONTHLY_PRICE_ID: 'price_pro_monthly',
    STRIPE_PRO_YEARLY_PRICE_ID: 'price_pro_yearly',
    STRIPE_ULTRA_MONTHLY_PRICE_ID: 'price_ultra_monthly',
    STRIPE_ULTRA_YEARLY_PRICE_ID: 'price_ultra_yearly',
  });
}
async function signedEvent(
  env: Env,
  event: unknown,
  overrides: Record<string, string> = {},
  drain = true,
  ctx?: ExecutionContext,
) {
  const raw = JSON.stringify(event),
    timestamp = String(Math.floor(Date.now() / 1000));
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET!),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const bytes = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${timestamp}.${raw}`),
  );
  const signature = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join(
    '',
  );
  const response = await worker.fetch(
    new Request('https://pazo.test/api/webhooks/stripe', {
      method: 'POST',
      headers: { 'Stripe-Signature': `t=${timestamp},v1=${signature}`, ...overrides },
      body: raw,
    }),
    env,
    ctx,
  );
  if (drain && response.status === 200 && ((await response.clone().json()) as any).queued)
    await processStripeInbox(env);
  return response;
}
async function billingIntent(db: MockD1Database, id: string) {
  const intent = crypto.randomUUID();
  await db
    .prepare(
      "INSERT INTO checkout_intents(id,tenant_id,billing_cycle,transaction_id,user_id,plan_tier,offer_id,price_id,expected_amount) SELECT ?1,id,'monthly','cs_test',owner_user_id,'pro','pro-v1','price_pro_monthly',19700 FROM tenants WHERE id=?2",
    )
    .bind(intent, id)
    .run();
  return intent;
}
function subscriptionObject(id: string, intent: string, overrides: any = {}) {
  const start = Math.floor(Date.now() / 1000),
    end = start + 30 * 86400;
  return {
    id: 'sub_test',
    object: 'subscription',
    customer: 'cus_test',
    status: 'active',
    cancel_at_period_end: false,
    schedule: null,
    metadata: { tenant_id: id, checkout_intent: intent },
    current_period_start: start,
    current_period_end: end,
    items: {
      data: [
        {
          id: 'si_test',
          price: { id: 'price_pro_monthly' },
          quantity: 1,
          current_period_start: start,
          current_period_end: end,
        },
      ],
    },
    ...overrides,
  };
}
function subscriptionEvent(id: string, intent: string, overrides: any = {}) {
  return {
    id: 'evt_' + crypto.randomUUID(),
    type: 'customer.subscription.updated',
    created: Math.floor(Date.now() / 1000),
    data: { object: subscriptionObject(id, intent, overrides) },
  };
}
function mockStripeProof(id: string, intent: string) {
  const original = globalThis.fetch;
  const start = Math.floor(Date.now() / 1000),
    end = start + 30 * 86400;
  const state = {
    subscription: subscriptionObject(id, intent),
    invoices: [
      {
        id: 'in_test',
        object: 'invoice',
        status: 'paid',
        customer: 'cus_test',
        subscription: 'sub_test',
        currency: 'brl',
        amount_paid: 19700,
        period_start: start,
        period_end: end,
        lines: {
          data: [{ price: { id: 'price_pro_monthly' }, quantity: 1, period: { start, end } }],
        },
      },
    ] as any[],
    session: {
      id: 'cs_test',
      object: 'checkout.session',
      status: 'complete',
      payment_status: 'paid',
      customer: 'cus_test',
      subscription: 'sub_test',
      invoice: 'in_test',
      created: start,
      metadata: { tenant_id: id, checkout_intent: intent },
    },
    fail: false,
  };
  globalThis.fetch = async (input) => {
    if (state.fail) throw Error('Stripe unavailable');
    const url = String(input);
    if (url.includes('/v1/invoices?')) return Response.json({ data: state.invoices });
    if (url.includes('/v1/invoices/')) return Response.json(state.invoices[0]);
    if (url.includes('/v1/subscriptions/sub_test')) return Response.json(state.subscription);
    if (url.includes('/v1/checkout/sessions/cs_test')) return Response.json(state.session);
    throw Error('Unexpected Stripe request: ' + url);
  };
  return {
    state,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}
function completedPayment(id: string, intent: string) {
  return {
    id: 'evt_' + crypto.randomUUID(),
    type: 'invoice.paid',
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: 'in_test',
        object: 'invoice',
        status: 'paid',
        customer: 'cus_test',
        subscription: 'sub_test',
        metadata: { tenant_id: id, checkout_intent: intent },
      },
    },
  };
}
test('Cobrança desabilitada sem configuração; escolhas devem ocorrer no checkout', async () => {
  const { env } = setup();
  const user = await account(env);
  assert.equal(
    (
      await api(env, '/api/billing/checkout', user.cookie, {
        plan: 'pro',
        cycle: 'monthly',
        autoRenew: true,
      })
    ).status,
    503,
  );
  configureBilling(env);
  assert.equal(
    (await api(env, '/api/billing/checkout', user.cookie, { cycle: 'monthly' })).status,
    400,
  );
});

test('Credenciais de sandbox e produção não podem ser misturadas para abrir contratação', async () => {
  const { env } = setup();
  const user = await account(env);
  configureBilling(env);
  for (const patch of [
    { STRIPE_PUBLISHABLE_KEY: 'pk_live_wrong' },
    { STRIPE_SECRET_KEY: 'sk_live_wrong' },
    { STRIPE_ENVIRONMENT: 'live' },
  ]) {
    configureBilling(env);
    Object.assign(env, patch);
    const response = await api(env, '/api/billing', user.cookie);
    assert.equal(((await response.json()) as any).enabled, false);
    assert.equal(
      (
        await api(env, '/api/billing/checkout', user.cookie, {
          plan: 'pro',
          cycle: 'monthly',
          autoRenew: true,
        })
      ).status,
      503,
    );
  }
});

test('Rota /checkout redireciona para o card flutuante no painel sem expor segredos', async () => {
  const { env } = setup();
  const response = await worker.fetch(
    new Request('https://pazo.test/checkout?plan=pro&cycle=monthly'),
    env,
  );
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get('location')!);
  assert.equal(location.pathname, '/inbox');
  assert.equal(location.searchParams.get('checkout_plan'), 'pro');
  assert.equal(location.searchParams.get('checkout_cycle'), 'monthly');
  assert.equal(location.hash, '#plan');
});

test('Checkout cria sessão Elements na Stripe com vínculo no servidor e confirma localmente sem depender de webhook', async () => {
  const { env } = setup();
  configureBilling(env);
  const user = await account(env);
  const original = fetch;
  let postedBody = '';
  const nowSec = Math.floor(Date.now() / 1000),
    endSec = nowSec + 30 * 86400;
  let sessionPaid = false;
  globalThis.fetch = async (input, init) => {
    const url = String(input),
      method = init?.method || 'GET';
    if (url.includes('/v1/prices/')) return Response.json(catalogPrice('price_pro_monthly'));
    if (url.includes('/v1/checkout/sessions/cs_test') && method === 'GET') {
      return Response.json({
        id: 'cs_test',
        status: sessionPaid ? 'complete' : 'open',
        payment_status: sessionPaid ? 'paid' : 'unpaid',
        client_secret: 'cs_secret_test',
        subscription: 'sub_test',
        invoice: 'in_test',
        created: nowSec,
        metadata: {
          tenant_id: user.id,
          checkout_intent: new URLSearchParams(postedBody).get('metadata[checkout_intent]'),
        },
        line_items: { data: [{ price: 'price_pro_monthly', quantity: 1 }] },
      });
    }
    if (url.endsWith('/v1/checkout/sessions') && method === 'POST') {
      postedBody = String(init?.body || '');
      const form = new URLSearchParams(postedBody);
      assert.equal(form.get('mode'), 'subscription');
      assert.equal(form.get('ui_mode'), 'elements');
      assert.equal(form.get('line_items[0][price]'), 'price_pro_monthly');
      assert.equal(form.get('metadata[tenant_id]'), user.id);
      assert.equal(form.get('subscription_data[metadata][tenant_id]'), user.id);
      assert.ok(form.get('metadata[checkout_intent]'));
      assert.equal(form.get('payment_method_types[0]'), null);
      return Response.json({ id: 'cs_test', client_secret: 'cs_secret_test' });
    }
    if (url.includes('/v1/subscriptions/sub_test'))
      return Response.json(
        subscriptionObject(
          user.id,
          new URLSearchParams(postedBody).get('metadata[checkout_intent]')!,
          {
            current_period_start: nowSec,
            current_period_end: endSec,
            items: {
              data: [
                {
                  id: 'si_1',
                  price: { id: 'price_pro_monthly' },
                  quantity: 1,
                  current_period_start: nowSec,
                  current_period_end: endSec,
                },
              ],
            },
          },
        ),
      );
    if (url.includes('/v1/invoices/in_test'))
      return Response.json({
        id: 'in_test',
        status: 'paid',
        customer: 'cus_test',
        subscription: 'sub_test',
        currency: 'brl',
        amount_paid: 19700,
        lines: {
          data: [
            { price: 'price_pro_monthly', quantity: 1, period: { start: nowSec, end: endSec } },
          ],
        },
      });
    throw new Error('Unexpected fetch ' + url);
  };
  try {
    const result = await api(env, '/api/billing/checkout', user.cookie, {
      plan: 'pro',
      cycle: 'monthly',
      tenant_id: 'outro',
      priceId: 'barato',
    });
    assert.equal(result.status, 200);
    const payload = (await result.json()) as any;
    assert.equal(payload.sessionId, 'cs_test');
    assert.equal(payload.clientSecret, 'cs_secret_test');
    assert.equal(payload.publishableKey, 'pk_test_mock');
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'free');
    assert.equal(
      (await api(env, '/api/billing/checkout', user.cookie, { plan: 'pro', cycle: 'monthly' }))
        .status,
      200,
    );
    sessionPaid = true;
    const confirm = await api(env, '/api/billing/confirm', user.cookie, { session_id: 'cs_test' });
    assert.equal(confirm.status, 200);
    const confirmData = (await confirm.json()) as any;
    assert.equal(confirmData.confirmed, true);
    assert.equal(confirmData.plan, 'pro');
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'active');
  } finally {
    globalThis.fetch = original;
  }
});
test('Webhook rejeita assinatura falsa, alteração do corpo e timestamp antigo', async () => {
  const { env } = setup();
  configureBilling(env);
  assert.equal(
    await verifyStripeSignature('{}', 't=1,v1=' + 'a'.repeat(64), env.STRIPE_WEBHOOK_SECRET!),
    false,
  );
  assert.equal(
    (
      await signedEvent(
        env,
        { type: 'customer.subscription.updated' },
        { 'Stripe-Signature': 't=1,v1=' + 'a'.repeat(64) },
      )
    ).status,
    401,
  );
  assert.equal(
    (await api(env, '/api/webhooks/stripe', '', { type: 'customer.subscription.updated' })).status,
    401,
  );
});
test('Webhook reconhecido ativa vigência sem ligar atendimento despreparado; duplicados e eventos antigos são ignorados', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id),
    event = subscriptionEvent(user.id, intent);
  const proof = mockStripeProof(user.id, intent);
  try {
    assert.equal((await signedEvent(env, event)).status, 200);
    assert.equal((await signedEvent(env, event)).status, 200);
    let tenant = (await getTenantById(env.DB, user.id))!;
    assert.equal(tenant.commercial_status, 'active');
    assert.equal(tenant.whatsapp?.ai_enabled ?? 0, 0);
    assert.equal((await loadCommercialAccess(env.DB, tenant, 'whatsapp')).can_operate, false);
    const stale = {
      ...subscriptionEvent(user.id, intent, { status: 'canceled' }),
      created: Math.floor((Date.now() - 3600000) / 1000),
    };
    assert.equal((await signedEvent(env, stale)).status, 200);
    tenant = (await getTenantById(env.DB, user.id))!;
    assert.equal(tenant.commercial_status, 'active');
    assert.equal((await db.prepare('SELECT count(*) AS n FROM billing_events').first<any>()).n, 2);
  } finally {
    proof.restore();
  }
});
test('Cancelamento mantém acesso ao período capturado até sua validade', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const event = subscriptionEvent(user.id, intent, { cancel_at_period_end: true });
  const proof = mockStripeProof(user.id, intent);
  try {
    await signedEvent(env, event);
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'active');
    assert.ok((await getTenantById(env.DB, user.id))!.renewal_canceled_at);
    const canceled = {
      ...subscriptionEvent(user.id, intent, {
        status: 'canceled',
        current_period_end: null,
        items: { data: [{ id: 'si_test', price: { id: 'price_pro_monthly' }, quantity: 1 }] },
      }),
      created: Math.floor(Date.now() / 1000) + 1,
    };
    await signedEvent(env, canceled);
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'active');
  } finally {
    proof.restore();
  }
});

test('Assinatura ainda pendente de fatura paga não libera período; invoice.paid confirma pela API', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const proof = mockStripeProof(user.id, intent);
  const receipt = proof.state.invoices[0];
  proof.state.invoices = [];
  try {
    const initial = subscriptionEvent(user.id, intent);
    assert.equal((await signedEvent(env, initial)).status, 200);
    let tenant = (await getTenantById(env.DB, user.id))!;
    assert.equal(tenant.commercial_status, 'free');
    assert.equal(tenant.subscription_ends_at, null);
    assert.equal(tenant.stripe_subscription_id, 'sub_test');
    const completed = { ...completedPayment(user.id, intent), created: initial.created };
    assert.equal(
      (await signedEvent(env, completed)).status,
      200,
      'Receipt is durable even while the invoice API is not ready',
    );
    assert.equal(
      (
        await db
          .prepare('SELECT status FROM stripe_webhook_inbox WHERE event_id=?1')
          .bind(completed.id)
          .first<any>()
      ).status,
      'pending',
    );
    proof.state.invoices = [receipt];
    await processStripeInbox(env, Date.now() + 61000);
    assert.equal((await signedEvent(env, completed)).status, 200);
    assert.equal((await signedEvent(env, completed)).status, 200);
    tenant = (await getTenantById(env.DB, user.id))!;
    assert.equal(tenant.commercial_status, 'active');
    assert.equal(tenant.subscription_ends_at, new Date(receipt.period_end * 1000).toISOString());
    assert.equal(tenant.whatsapp?.ai_enabled ?? 0, 0);
    assert.equal((await db.prepare('SELECT count(*) AS n FROM billing_events').first<any>()).n, 2);
  } finally {
    proof.restore();
  }
});

test('Confirmação de pagamento pode chegar antes da assinatura sem depender da ordem dos webhooks', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const proof = mockStripeProof(user.id, intent);
  try {
    const completed = completedPayment(user.id, intent);
    assert.equal((await signedEvent(env, completed)).status, 200);
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'active');
    const stale = {
      ...subscriptionEvent(user.id, intent, { status: 'paused' }),
      created: Math.floor((Date.now() - 60000) / 1000),
    };
    assert.equal((await signedEvent(env, stale)).status, 200);
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'active');
  } finally {
    proof.restore();
  }
});

test('Renovação pendente não estende a vigência sem captura, e falha da API mantém o evento para reenvio', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const proof = mockStripeProof(user.id, intent);
  try {
    const expiredSec = Math.floor((Date.now() - 1000) / 1000);
    proof.state.invoices[0].period_start = expiredSec - 30 * 86400;
    proof.state.invoices[0].period_end = expiredSec;
    proof.state.invoices[0].lines.data[0].period = {
      start: expiredSec - 30 * 86400,
      end: expiredSec,
    };
    assert.equal((await signedEvent(env, subscriptionEvent(user.id, intent))).status, 200);
    const tenant = (await getTenantById(env.DB, user.id))!;
    assert.notEqual(tenant.commercial_status, 'active');
    assert.equal(tenant.subscription_ends_at, new Date(expiredSec * 1000).toISOString());
    assert.equal((await loadCommercialAccess(env.DB, tenant, 'whatsapp')).can_operate, false);
    const count = (await db.prepare('SELECT count(*) AS n FROM billing_events').first<any>()).n;
    proof.state.fail = true;
    assert.equal((await signedEvent(env, subscriptionEvent(user.id, intent))).status, 200);
    assert.equal(
      (await db.prepare('SELECT count(*) AS n FROM billing_events').first<any>()).n,
      count,
    );
  } finally {
    proof.restore();
  }
});

test('Confirmação atrasada não reativa uma assinatura que já foi cancelada', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const proof = mockStripeProof(user.id, intent);
  try {
    const canceled = {
      ...subscriptionEvent(user.id, intent, {
        status: 'canceled',
        current_period_end: null,
        items: { data: [{ id: 'si_test', price: { id: 'price_pro_monthly' }, quantity: 1 }] },
      }),
      created: Math.floor(Date.now() / 1000) + 1,
    };
    assert.equal((await signedEvent(env, canceled)).status, 200);
    assert.equal((await signedEvent(env, completedPayment(user.id, intent))).status, 200);
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'ended');
  } finally {
    proof.restore();
  }
});

test('Comprovante de outro cliente, contratação, preço ou quantidade não concede acesso pago', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const proof = mockStripeProof(user.id, intent);
  const receipt = proof.state.invoices[0];
  try {
    for (const patch of [
      { customer: 'cus_other' },
      { subscription: 'sub_other' },
      { currency: 'usd' },
      {
        lines: {
          data: [
            { price: { id: 'price_other' }, quantity: 1, period: receipt.lines.data[0].period },
          ],
        },
      },
      {
        lines: {
          data: [
            {
              price: { id: 'price_pro_monthly' },
              quantity: 2,
              period: receipt.lines.data[0].period,
            },
          ],
        },
      },
    ]) {
      proof.state.invoices = [{ ...receipt, ...patch }];
      assert.equal((await signedEvent(env, subscriptionEvent(user.id, intent))).status, 200);
      const tenant = (await getTenantById(env.DB, user.id))!;
      assert.equal(tenant.commercial_status, 'free');
      assert.equal(tenant.subscription_ends_at, null);
    }
  } finally {
    proof.restore();
  }
});
test('Webhook não aceita trocar negócio nem preço pelo metadata', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const a = await account(env),
    b = await account(env);
  const intent = await billingIntent(db, a.id);
  assert.equal((await signedEvent(env, subscriptionEvent(b.id, intent))).status, 409);
  assert.equal(
    (
      await signedEvent(
        env,
        subscriptionEvent(a.id, intent, {
          items: { data: [{ id: 'si_test', price: { id: 'price_other' }, quantity: 1 }] },
        }),
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await db
        .prepare("SELECT count(*) AS n FROM stripe_webhook_inbox WHERE status='rejected'")
        .first<any>()
    ).n,
    1,
  );
  assert.equal((await getTenantById(env.DB, a.id))!.commercial_status, 'free');
  assert.equal((await getTenantById(env.DB, b.id))!.commercial_status, 'free');
});

test('Scripts públicos compilados são JS válido e páginas SSR não têm script JS inline', () => {
  const collectJs = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? collectJs(full) : entry.name.endsWith('.js') ? [full] : [];
    });
  const bundles = collectJs('public/js');
  assert.ok(bundles.length >= 20);
  const panelModules = new Set(
    [...PANEL_ENTRIES, ...PUBLIC_MODULE_ENTRIES].map(([name]) =>
      path.join('public', assetPath(`js/${name}.js`)),
    ),
  );
  for (const file of bundles) {
    const code = fs.readFileSync(file, 'utf8');
    if (!panelModules.has(file) && !file.startsWith(path.join('public/js/inbox/chunks/'))) {
      new vm.Script(code, { filename: file });
      continue;
    }
    // O painel e as páginas públicas em módulo são ES: confere a sintaxe como módulo e cada
    // import relativo.
    assert.doesNotThrow(() => transformSync(code, { format: 'esm', loader: 'js' }), file);
    for (const [, specifier] of code.matchAll(/(?:\bimport|\bfrom)\s*["'](\.[^"']+)["']/g))
      assert.ok(
        fs.existsSync(path.resolve(path.dirname(file), specifier)),
        `${file} importa ${specifier}, que não existe`,
      );
  }
  for (const html of [REGISTER_HTML, LOGIN_HTML, INBOX_HTML]) {
    for (const match of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
      const attrs = match[1] || '';
      const body = match[2].trim();
      if (!body) continue;
      assert.match(
        attrs,
        /type="application\/json"/,
        `Script inline JS inesperado em página SSR: ${body.slice(0, 80)}`,
      );
      assert.doesNotThrow(() => JSON.parse(body));
    }
  }
});

test('Schema e sequência de migrações garantem integridade, chaves estrangeiras e seeds obrigatórios', () => {
  const files = fs
    .readdirSync('migrations')
    .filter((file) => file.endsWith('.sql'))
    .sort();
  assert.ok(files.length >= 1);
  files.forEach((file, idx) => {
    const match = /^(\d{4})_[a-z0-9_]+\.sql$/.exec(file);
    assert.ok(match, `Nome de migração fora do padrão: ${file}`);
    assert.equal(Number(match[1]), idx + 1, `Sequência de migração quebrada em ${file}`);
  });
  const db = new MockD1Database();
  db.sqlite.exec('PRAGMA foreign_keys = ON;');
  db.applyMigrations(path.resolve('migrations'));
  assert.deepEqual(db.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.sqlite.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
  const offers = db.sqlite
    .prepare('SELECT id, plan_id, name FROM plan_offers ORDER BY id')
    .all()
    .map((r) => ({ ...r }));
  assert.deepEqual(offers, [
    { id: 'free-v1', plan_id: 'free', name: 'Free' },
    { id: 'pro-v1', plan_id: 'pro', name: 'Pro' },
    { id: 'ultra-v1', plan_id: 'ultra', name: 'Ultra' },
  ]);
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT count(*) AS n FROM pragma_table_info('tenants') WHERE name IN ('business_kind','business_sector','business_sectors','trial_ends_at','commercial_status','business_niche')",
      )
      .get()?.n,
    0,
  );
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT count(*) AS n FROM pragma_table_info('professionals') WHERE name='specialty'",
      )
      .get()?.n,
    0,
  );
  db.sqlite.exec("INSERT INTO tenants(id,name) VALUES('t-check','Negócio')");
  const ruleColumns = db.sqlite
    .prepare("PRAGMA table_info('rules')")
    .all()
    .map((column) => column.name);
  assert.ok(!ruleColumns.includes('objective_type'));
  for (const steps of [{}, { service_ids: [], products: [] }, { qualification_questions: [] }]) {
    assert.throws(
      () =>
        db.sqlite
          .prepare(
            "INSERT INTO rules(id,tenant_id,name,steps_json) VALUES('bad','t-check','Formato inválido',?)",
          )
          .run(JSON.stringify(steps)),
      /CHECK constraint failed/,
    );
  }
});
test('Banco impede duas consultas simultâneas no mesmo profissional e horário', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  const prof = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<any>();
  const results = await Promise.all(
    [1, 2].map((i) =>
      createAppointment(
        env.DB,
        user.id,
        '5511999999999',
        'Pessoa ' + i,
        'Avaliação',
        '2030-01-01 10:00',
        'scheduled',
        '',
        '30 min',
        prof.id,
        'Profissional',
      ),
    ),
  );
  assert.equal(results.filter((result) => result.success).length, 1);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM appointments').first<any>()).n, 1);
});
test('Pausa durante a geração impede envio e devolve reserva sem criar consulta', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  const original = fetch;
  let sent = 0;
  globalThis.fetch = async (input) => {
    if (String(input).includes('anthropic')) {
      setWhatsAppAiFixture(db.sqlite, user.id, false);
      return Response.json(claudeText('Olá!'));
    }
    sent++;
    throw new Error('Não deveria enviar');
  };
  try {
    await inbound(env, user.id);
    assert.equal(sent, 0);
    assert.equal(
      await db
        .prepare("SELECT status FROM plan_usage WHERE metric='responses' AND tenant_id=?1")
        .bind(user.id)
        .first('status'),
      'released',
    );
    assert.equal((await db.prepare('SELECT count(*) AS n FROM appointments').first<any>()).n, 0);
  } finally {
    globalThis.fetch = original;
  }
});
test('Sandbox não libera assinatura em teste sem STRIPE_TEST_ENTITLEMENTS', async () => {
  const { db, env } = setup();
  configureBilling(env);
  delete env.STRIPE_TEST_ENTITLEMENTS;
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const response = await signedEvent(env, subscriptionEvent(user.id, intent));
  assert.equal(response.status, 200);
  assert.equal(((await response.json()) as any).sandbox_access_disabled, true);
  assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'free');
});
test('Preço externo divergente impede checkout sem criar sessão', async () => {
  const { env } = setup();
  configureBilling(env);
  const user = await account(env);
  const original = fetch;
  let posted = false;
  globalThis.fetch = async (_input, init) => {
    if (init?.method === 'POST') posted = true;
    return Response.json({
      id: 'price_pro_monthly',
      active: true,
      currency: 'usd',
      unit_amount: 199,
      recurring: { interval: 'month', interval_count: 1 },
    });
  };
  try {
    assert.equal(
      (
        await api(env, '/api/billing/checkout', user.cookie, {
          plan: 'pro',
          cycle: 'monthly',
          autoRenew: true,
        })
      ).status,
      503,
    );
    assert.equal(posted, false);
  } finally {
    globalThis.fetch = original;
  }
});
test('Outro ciclo expira o checkout anterior e cria uma nova sessão Stripe', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const original = fetch;
  const writes: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input),
      method = init?.method || 'GET';
    if (url.includes('/v1/prices/')) return Response.json(catalogPrice('price_pro_yearly'));
    if (method === 'GET' && url.includes('/v1/checkout/sessions/cs_test'))
      return Response.json({
        id: 'cs_test',
        status: 'open',
        payment_status: 'unpaid',
        client_secret: 'cs_secret_old',
        line_items: { data: [{ price: 'price_pro_monthly', quantity: 1 }] },
      });
    writes.push(url);
    if (url.endsWith('/v1/checkout/sessions/cs_test/expire')) {
      return Response.json({ id: 'cs_test', status: 'expired' });
    }
    const form = new URLSearchParams(String(init?.body || ''));
    assert.equal(form.get('mode'), 'subscription');
    assert.equal(form.get('ui_mode'), 'elements');
    assert.equal(form.get('line_items[0][price]'), 'price_pro_yearly');
    return Response.json({ id: 'cs_yearly', client_secret: 'cs_secret_yearly' });
  };
  try {
    const response = await api(env, '/api/billing/checkout', user.cookie, {
      plan: 'pro',
      cycle: 'yearly',
    });
    assert.equal(response.status, 200);
    assert.equal(writes.length, 2);
    assert.ok(writes[0].endsWith('/v1/checkout/sessions/cs_test/expire'));
    assert.ok(writes[1].endsWith('/v1/checkout/sessions'));
    assert.equal(
      (
        await db
          .prepare('SELECT status FROM checkout_intents WHERE id=?1')
          .bind(intent)
          .first<any>()
      ).status,
      'failed',
    );
    const pending = await db
      .prepare(
        "SELECT billing_cycle,auto_renew,transaction_id FROM checkout_intents WHERE status='pending'",
      )
      .first<{
        billing_cycle: string;
        auto_renew: number;
        transaction_id: string;
      }>();
    assert.equal(pending?.billing_cycle, 'yearly');
    assert.equal(pending?.auto_renew, 1);
    assert.equal(pending?.transaction_id, 'cs_yearly');
  } finally {
    globalThis.fetch = original;
  }
});
test('Remover profissional com bloqueios preserva a agenda e informa o impedimento', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  const prof = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<any>();
  await api(env, '/api/agenda/blocks', user.cookie, {
    professionalId: prof.id,
    startsAt: '2030-01-01T10:00',
    endsAt: '2030-01-01T11:00',
  });
  assert.equal(
    (await api(env, '/api/professionals', user.cookie, { id: prof.id }, 'DELETE')).status,
    409,
  );
  assert.equal(
    (await db.prepare('SELECT count(*) AS n FROM appointment_blocks').first<any>()).n,
    1,
  );
});

test('O almoço é opcional e mudanças inválidas de expediente preservam a disponibilidade', async () => {
  const { db, env } = setup();
  const user = await account(env);
  const url = '/api/professionals';
  const create = await api(env, url, user.cookie, { name: 'Marina', active: false });
  assert.equal(create.status, 200);
  const { id } = (await create.json()) as { id: number };
  await db
    .prepare('UPDATE business_people SET active=0 WHERE tenant_id=?1 AND id<>?2')
    .bind(user.id, id)
    .run();
  const patch = (fields: Record<string, unknown>) =>
    api(env, url, user.cookie, { id, ...fields }, 'PATCH');
  assert.equal((await patch({ active: true })).status, 200);

  const professional = () =>
    db
      .prepare('SELECT break_start,break_end FROM agenda_schedules WHERE person_id=?1')
      .bind(id)
      .first();
  const noon = () =>
    checkAppointmentConflict(env.DB, user.id, '2030-01-01 12:30', '15 min', undefined, id);
  assert.deepEqual({ ...(await professional()) }, { break_start: null, break_end: null });
  assert.equal((await noon()).conflict, false);

  for (const pause of [
    { breakStart: '12:00' },
    { breakStart: '13:00', breakEnd: '12:00' },
    { breakStart: '07:30', breakEnd: '12:00' },
    { breakStart: '12:00', breakEnd: '18:30' },
    { breakStart: '12:65', breakEnd: '13:00' },
  ]) {
    assert.equal(
      (await api(env, url, user.cookie, { name: 'Intervalo inválido', ...pause })).status,
      400,
    );
    assert.equal((await patch(pause)).status, 400);
  }

  assert.equal((await patch({ breakStart: '12:00', breakEnd: '13:00' })).status, 200);
  assert.match((await noon()).reason!, /intervalo de Marina/);
  assert.equal((await patch({ startHour: '13:30' })).status, 400);
  assert.equal((await patch({ breakStart: null })).status, 400);
  assert.equal((await noon()).conflict, true);
  assert.equal((await patch({ breakStart: null, breakEnd: null })).status, 200);
  assert.deepEqual({ ...(await professional()) }, { break_start: null, break_end: null });
  assert.equal((await noon()).conflict, false);
});

test('Agenda externa aguarda revisão inicial e edições normais preservam prontidão', async () => {
  const { db, env } = setup();
  const user = await account(env, { usesExternalSchedule: true, existingSystem: 'Agenda externa' });
  const tenant = (await getTenantById(env.DB, user.id))!;
  assert.equal(tenant.schedule_mode, 'external_manual');
  assert.equal(tenant.agenda_ready_at, null);
  const professional = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<any>();
  assert.equal(
    (
      await api(
        env,
        '/api/professionals',
        user.cookie,
        { id: professional.id, endHour: '17:00' },
        'PATCH',
      )
    ).status,
    200,
  );
  assert.equal((await getTenantById(env.DB, user.id))!.agenda_ready_at, null);
  assert.equal(
    (
      await api(env, '/api/onboarding/agenda', user.cookie, {
        mode: 'external_manual',
        maintenanceAcknowledged: true,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await api(
        env,
        '/api/professionals',
        user.cookie,
        { id: professional.id, endHour: '18:00' },
        'PATCH',
      )
    ).status,
    200,
  );
  assert.ok((await getTenantById(env.DB, user.id))!.agenda_ready_at);
});

test('Equipe válida mantém a agenda pronta; expediente inválido é rejeitado', async () => {
  const { db, env } = setup();
  const user = await account(env),
    other = await account(env);
  await db
    .prepare(
      "UPDATE users SET plan_tier='pro',subscription_ends_at=?2 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id, new Date(Date.now() + 86400000).toISOString())
    .run();
  const professional = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<any>();
  assert.equal(
    (await api(env, '/api/professionals', user.cookie, { name: 'Equipe adicional' })).status,
    200,
  );
  const added = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1 AND id!=?2')
    .bind(user.id, professional.id)
    .first<any>();
  assert.ok((await getTenantById(env.DB, user.id))!.agenda_ready_at);
  assert.equal(
    (await api(env, '/api/professionals', user.cookie, { id: added.id }, 'DELETE')).status,
    200,
  );
  assert.ok((await getTenantById(env.DB, user.id))!.agenda_ready_at);
  assert.equal(
    (
      await api(
        env,
        '/api/professionals',
        user.cookie,
        { id: professional.id, startHour: '19:00' },
        'PATCH',
      )
    ).status,
    400,
  );
  assert.ok((await getTenantById(env.DB, user.id))!.agenda_ready_at);
  assert.ok((await getTenantById(env.DB, other.id))!.agenda_ready_at);
  assert.equal(
    (
      await api(
        env,
        '/api/professionals',
        user.cookie,
        { id: professional.id, startHour: '08:00' },
        'PATCH',
      )
    ).status,
    200,
  );
  assert.ok((await getTenantById(env.DB, user.id))!.agenda_ready_at);
  assert.equal(
    (await api(env, '/api/professionals', user.cookie, { id: professional.id }, 'DELETE')).status,
    200,
  );
  assert.equal((await getTenantById(env.DB, user.id))!.agenda_ready_at, null);
});

test('Owner login is isolated to the read-only monitoring panel', async () => {
  const { db, env } = setup();
  const ownerEmail = 'owner@pazo.test';
  env.SUPERADMIN_EMAILS = ownerEmail;
  await db.prepare("INSERT INTO tenants(id,name) VALUES ('pazo-owner','Pazo')").run();
  await db
    .prepare(
      "INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES ('pazo-owner',?1,?2,'Owner','superadmin')",
    )
    .bind(ownerEmail, await hashPassword('fixture-account-password'))
    .run();
  const customer = await account(env);
  const login = await api(env, '/api/auth/login', '', {
    email: ownerEmail,
    password: 'fixture-account-password',
  });
  assert.equal(login.status, 200);
  assert.equal(((await login.json()) as any).redirect, '/admin');
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  for (const path of ['/inbox', '/painel']) {
    const r = await api(env, path, cookie);
    assert.equal(r.status, 302);
    assert.ok(r.headers.get('location')!.endsWith('/admin'));
  }
  for (const [path, method] of [
    ['/api/admin/tenants', 'POST'],
    ['/api/admin/tenants', 'PATCH'],
    ['/api/admin/users', 'POST'],
    ['/api/admin/users/password', 'PATCH'],
  ])
    assert.equal((await api(env, path, cookie, {}, method)).status, 405);
  assert.equal((await api(env, '/api/channels/whatsapp/conversations', cookie)).status, 403);
  const panel = await api(env, '/admin', cookie);
  assert.equal(panel.status, 200);
  assert.match(await panel.text(), /<h1[^>]*>Monitoramento da Plataforma<\/h1>/);
  const overview = await api(env, '/api/admin/overview', cookie);
  assert.equal(overview.status, 200);
  const data = (await overview.json()) as any;
  assert.equal(data.stats.tenants_total, 1);
  assert.equal(data.tenants.length, 1);
  assert.equal(data.tenants[0].id, customer.id);
  for (const field of ['password_hash', 'access_token', 'messages_count'])
    assert.ok(!JSON.stringify(data).includes(field));
  assert.equal((await api(env, '/api/admin/overview', customer.cookie)).status, 403);
});

test('Registration leaves business setup empty', async () => {
  const { db, env } = setup();
  const email = crypto.randomUUID() + '@quiz.test';
  const code = await createRegistrationVerification(env.DB, email, env.AUTH_SECRET!);
  const verified = await api(env, '/api/auth/register/verify', '', { email, code });
  const verificationToken = ((await verified.json()) as any).verificationToken;
  const response = await api(env, '/api/auth/register', '', {
    email,
    password: 'quiz-password',
    confirmPassword: 'quiz-password',
    verificationToken,
  });
  assert.equal(response.status, 201);
  const user = (await response.json()) as any;
  assert.equal(user.tenantId, undefined);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM tenants').first<any>()).n, 0);
  assert.equal(
    (await db.prepare('SELECT name FROM users WHERE email=?1').bind(email).first<any>()).name,
    '',
  );
});

test('Training persists canonical hours within the authenticated workspace', async () => {
  const { env } = setup();
  const a = await account(env),
    b = await account(env);
  const schedule_days = [1, 2, 3, 4, 5, 6, 0].map((day) => ({
    day,
    enabled: day > 0 && day < 6,
    startHour: '08',
    startMinute: '00',
    endHour: '18',
    endMinute: '00',
  }));
  const payload = { ...businessConfig, schedule_days };
  assert.equal((await api(env, '/api/business/config', a.cookie, payload, 'PATCH')).status, 200);
  const tenant = (await getTenantById(env.DB, a.id))!;
  const saved = JSON.parse(tenant.business_profile);
  assert.ok(saved.hours.includes('Segunda-feira: 08:00 às 18:00'));
  assert.deepEqual(saved.schedule_days, schedule_days);
  assert.equal(
    JSON.parse((await getTenantById(env.DB, b.id))!.business_profile).schedule_days,
    undefined,
  );
  for (const change of [
    { schedule_days: [{ day: 1 }] },
    { schedule_days: schedule_days.map((d) => ({ ...d, endHour: '07' })) },
  ])
    assert.equal(
      (await api(env, '/api/business/config', a.cookie, { ...payload, ...change }, 'PATCH')).status,
      400,
    );
  assert.deepEqual(JSON.parse((await getTenantById(env.DB, a.id))!.business_profile), saved);
});

test('Signature diagnostics preserve the exact tolerance window without exposing secrets', async () => {
  const raw = '{"id":"evt_test"}',
    secret = 'whsec_fixture',
    now = 1700000000000;
  const sign = async (timestamp: number) => {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const bytes = await crypto.subtle.sign(
      'HMAC',
      key,
      new TextEncoder().encode(`${timestamp}.${raw}`),
    );
    return (
      't=' +
      timestamp +
      ',v1=' +
      Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
    );
  };
  assert.deepEqual(await inspectStripeSignature(raw, null, secret, now), {
    valid: false,
    reason: 'missing_header',
  });
  assert.equal(
    ((await inspectStripeSignature(raw, 't=invalid,v1=bad', secret, now)) as any).reason,
    'malformed_header',
  );
  for (const seconds of [-300, 0, 300])
    assert.equal(
      await verifyStripeSignature(raw, await sign(now / 1000 + seconds), secret, now),
      true,
    );
  for (const seconds of [-301, 301])
    assert.equal(
      ((await inspectStripeSignature(raw, await sign(now / 1000 + seconds), secret, now)) as any)
        .reason,
      'timestamp_outside_tolerance',
    );
  assert.equal(
    await verifyStripeSignature(raw, await sign(now / 1000 - 300), secret, now + 1000),
    false,
  );
  assert.equal(
    ((await inspectStripeSignature(raw + ' ', await sign(now / 1000), secret, now)) as any).reason,
    'hmac_mismatch',
  );
});

test('Webhook acknowledges durable receipt without calling Stripe and duplicate deliveries are idempotent', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const event = subscriptionEvent(user.id, intent);
  (event.data.object as any).customer_email = 'private@example.test';
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw new Error('Must not call Stripe at receipt time');
  };
  try {
    for (let n = 0; n < 2; n++)
      assert.equal((await signedEvent(env, event, {}, false)).status, 200);
    assert.equal(calls, 0);
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'free');
    assert.equal(
      (await db.prepare('SELECT count(*) AS n FROM stripe_webhook_inbox').first<any>()).n,
      1,
    );
    const queued = await db.prepare('SELECT status FROM stripe_webhook_inbox').first<any>();
    assert.equal(queued.status, 'pending');
    await processStripeInbox(env);
    assert.ok(calls > 0);
    assert.equal(
      (await db.prepare('SELECT status FROM stripe_webhook_inbox').first<any>()).status,
      'pending',
    );
  } finally {
    globalThis.fetch = original;
  }
  const proof = mockStripeProof(user.id, intent);
  try {
    await processStripeInbox({ ...env }, Date.now() + 61000);
    assert.equal(
      (await db.prepare('SELECT status FROM stripe_webhook_inbox').first<any>()).status,
      'completed',
    );
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'active');
    await processStripeInbox(env, Date.now() + 7200000);
    assert.equal((await db.prepare('SELECT count(*) AS n FROM billing_events').first<any>()).n, 1);
  } finally {
    proof.restore();
  }
});

test('Failed durable write is not acknowledged; Stripe can retry delivery', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const broken = {
    ...env,
    DB: {
      prepare(sql: string) {
        if (sql.includes('INSERT INTO stripe_webhook_inbox')) throw new Error('fixture outage');
        return db.prepare(sql);
      },
    },
  } as any;
  assert.equal(
    (await signedEvent(broken, subscriptionEvent(user.id, intent), {}, false)).status,
    503,
  );
  assert.equal(
    (await db.prepare('SELECT count(*) AS n FROM stripe_webhook_inbox').first<any>()).n,
    0,
  );
});

test('Concurrent consumers and expired leases do not apply a notification twice', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id),
    event = subscriptionEvent(user.id, intent);
  await signedEvent(env, event, {}, false);
  await db
    .prepare(
      "UPDATE stripe_webhook_inbox SET status='processing',lease_token='terminated-worker',lease_until=?1",
    )
    .bind(Date.now() + 120000)
    .run();
  assert.equal((await processStripeInbox(env)).processed, 0);
  const proof = mockStripeProof(user.id, intent);
  try {
    const now = Date.now() + 121000;
    await Promise.all([processStripeInbox(env, now), processStripeInbox(env, now)]);
    const job = await db.prepare('SELECT status,attempts FROM stripe_webhook_inbox').first<any>();
    assert.equal(job.status, 'completed');
    assert.equal(job.attempts, 1);
    assert.equal((await db.prepare('SELECT count(*) AS n FROM billing_events').first<any>()).n, 1);
    const before = (await getTenantById(env.DB, user.id))!.commercial_status;
    const next = subscriptionEvent(user.id, intent, { status: 'paused' });
    await signedEvent(env, next, {}, false);
    await worker.scheduled({ cron: '* * * * *', scheduledTime: Date.now() } as any, {
      ...env,
      STRIPE_ENVIRONMENT: 'sandbox',
      STRIPE_TEST_ENTITLEMENTS: 'false',
    });
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, before);
    await worker.scheduled({ cron: '* * * * *', scheduledTime: Date.now() } as any, env);
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'active');
  } finally {
    proof.restore();
  }
});

test('Billing cron recovers the inbox and a rejected notification can be replayed after correction', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const event = subscriptionEvent(user.id, intent, {
    status: 'paused',
    items: { data: [{ id: 'si_test', price: { id: 'price_corrected' }, quantity: 1 }] },
  });
  await signedEvent(env, event, {}, false);
  await worker.scheduled({ cron: '* * * * *', scheduledTime: Date.now() } as any, env);
  assert.equal(
    (await db.prepare('SELECT status FROM stripe_webhook_inbox').first<any>()).status,
    'rejected',
  );
  env.STRIPE_PRO_MONTHLY_PRICE_ID = 'price_corrected';
  await db
    .prepare("UPDATE checkout_intents SET price_id='price_corrected' WHERE id=?1")
    .bind(intent)
    .run();
  await signedEvent(env, event, {}, false);
  assert.equal(
    (await db.prepare('SELECT status FROM stripe_webhook_inbox').first<any>()).status,
    'pending',
  );
  await worker.scheduled({ cron: '* * * * *', scheduledTime: Date.now() } as any, env);
  assert.equal(
    (await db.prepare('SELECT status FROM stripe_webhook_inbox').first<any>()).status,
    'completed',
  );
  assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'ended');
});

test('Sandbox starts processing a captured payment when its verified webhook arrives', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const tasks: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(task: Promise<unknown>) {
      tasks.push(task);
    },
  } as ExecutionContext;
  const proof = mockStripeProof(user.id, intent);
  try {
    const event = completedPayment(user.id, intent);
    assert.equal((await signedEvent(env, event, {}, false, ctx)).status, 200);
    assert.equal(tasks.length, 1);
    await Promise.all(tasks);
    assert.equal((await getTenantById(env.DB, user.id))!.commercial_status, 'active');
    assert.equal(
      (
        await db
          .prepare('SELECT status FROM stripe_webhook_inbox WHERE event_id=?1')
          .bind(event.id)
          .first<any>()
      ).status,
      'completed',
    );
  } finally {
    proof.restore();
  }
});

test('A paid session on a pending checkout cannot be replaced with a new purchase', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  await billingIntent(db, user.id);
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    assert.equal(init?.method, 'GET');
    if (url.includes('/v1/prices/price_pro_monthly'))
      return Response.json(catalogPrice('price_pro_monthly'));
    assert.ok(url.includes('/v1/checkout/sessions/cs_test'));
    return Response.json({ id: 'cs_test', status: 'complete', payment_status: 'paid' });
  };
  try {
    const response = await api(env, '/api/billing/checkout', user.cookie, {
      plan: 'pro',
      cycle: 'monthly',
    });
    assert.equal(response.status, 409);
    assert.equal(((await response.json()) as any).code, 'PAYMENT_PENDING');
    assert.equal(
      (await db.prepare('SELECT status FROM checkout_intents').first<any>()).status,
      'pending',
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('Free funciona sem Stripe e exige preparação antes do atendimento real', async () => {
  const { db, env } = setup();
  const user = await account(env);
  assert.equal((await api(env, '/api/billing/free', user.cookie, {})).status, 200);
  let tenant = (await getTenantById(env.DB, user.id))!;
  assert.equal(tenant.plan_tier, 'free');
  assert.equal((await loadCommercialAccess(env.DB, tenant, 'whatsapp')).can_operate, false);
  await ready(db, user.id, false);
  assert.equal((await operate(env, user.cookie)).status, 200);
  tenant = (await getTenantById(env.DB, user.id))!;
  assert.equal((await loadCommercialAccess(env.DB, tenant, 'whatsapp')).can_operate, true);
  assert.equal(
    ((await api(env, '/api/billing', user.cookie).then((r) => r.json())) as any).auto_renew,
    false,
  );
});

test('Cotas Free são atômicas, isoladas, idempotentes e devolvidas somente uma vez', async () => {
  const { db, env } = setup();
  const user = await account(env),
    other = await account(env);
  await ready(db, user.id);
  const tenant = (await getTenantById(env.DB, user.id))!;
  assert.equal(await reservePlanUsage(env, tenant, 'responses', 'first-49', 49), 'reserved');
  await finishPlanUsage(env, tenant.id, 'responses', 'first-49');
  assert.equal(await reservePlanUsage(env, tenant, 'responses', 'first-49', 49), 'replay');
  const parallel = await Promise.all(
    ['last-a', 'last-b'].map((id) => reservePlanUsage(env, tenant, 'responses', id)),
  );
  assert.equal(parallel.filter((value) => value === 'reserved').length, 1);
  assert.equal(parallel.filter((value) => value === 'limit').length, 1);
  const winner = parallel[0] === 'reserved' ? 'last-a' : 'last-b';
  await finishPlanUsage(env, tenant.id, 'responses', winner, true);
  await finishPlanUsage(env, tenant.id, 'responses', winner, true);
  assert.equal(await reservePlanUsage(env, tenant, 'responses', 'recovered'), 'reserved');
  assert.equal(
    await reservePlanUsage(env, (await getTenantById(env.DB, other.id))!, 'responses', 'recovered'),
    'reserved',
  );
  assert.equal(await reservePlanUsage(env, tenant, 'voice', 'forbidden'), 'limit');
  assert.equal((await planUsage(env, tenant)).used.responses, 50);
  await db
    .prepare(
      "INSERT INTO plan_usage(tenant_id,month,metric,request_id,amount,limit_value,status) VALUES (?1,'2020-01','images','old',15,15,'completed')",
    )
    .bind(tenant.id)
    .run();
  assert.equal(await reservePlanUsage(env, tenant, 'images', 'new-month', 15), 'reserved');
  assert.equal(await reservePlanUsage(env, tenant, 'images', 'one-too-many'), 'limit');
  assert.equal(usageMonth(Date.parse('2026-12-01T02:59:59Z')), '2026-11');
  assert.equal(usageMonth(Date.parse('2026-12-01T03:00:00Z')), '2026-12');
});

test('Pro e Ultra aplicam as respectivas cotas de respostas, mídia e voz', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await db
    .prepare(
      "UPDATE users SET plan_tier='pro',commercial_status='active',subscription_ends_at=?2 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id, new Date(Date.now() + 86400000).toISOString())
    .run();
  let tenant = (await getTenantById(env.DB, user.id))!;
  for (const metric of ['responses', 'transcription', 'images', 'voice'] as const) {
    assert.equal(
      await reservePlanUsage(env, tenant, metric, 'pro-cap', PLANS.pro[metric]),
      'reserved',
    );
    assert.equal(await reservePlanUsage(env, tenant, metric, 'pro-excess'), 'limit');
  }
  await db
    .prepare(
      "UPDATE users SET plan_tier='ultra' WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id)
    .run();
  tenant = (await getTenantById(env.DB, user.id))!;
  for (const metric of ['responses', 'transcription', 'images'] as const) {
    assert.equal(
      await reservePlanUsage(env, tenant, metric, 'ultra', PLANS.ultra[metric] - PLANS.pro[metric]),
      'reserved',
    );
    assert.equal(await reservePlanUsage(env, tenant, metric, 'ultra-excess'), 'limit');
  }
  assert.equal(await reservePlanUsage(env, tenant, 'voice', 'ultra-remaining', 2700), 'reserved');
  assert.equal(await reservePlanUsage(env, tenant, 'voice', 'ultra-excess'), 'limit');
  assert.equal(effectivePlan(tenant, Date.parse(tenant.subscription_ends_at!) + 1), 'free');
});

test('Primeira compra carrega o Free e repõe a cota no aniversário mensal, inclusive após voltar ao Free', async () => {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const proof = mockStripeProof(user.id, intent);
  const originalNow = Date.now;
  const start = '2026-12-01T01:15:00.000Z',
    end = '2026-12-31T01:15:00.000Z';
  const startSec = Math.floor(Date.parse(start) / 1000),
    endSec = Math.floor(Date.parse(end) / 1000);
  try {
    Date.now = () => Date.parse(start);
    let tenant = (await getTenantById(db as any, user.id))!;
    assert.equal(
      await reservePlanUsage(env, tenant, 'responses', 'free-before-buy', 50),
      'reserved',
    );
    proof.state.subscription.current_period_start = startSec;
    proof.state.subscription.current_period_end = endSec;
    proof.state.subscription.items = {
      data: [
        {
          id: 'si_test',
          price: { id: 'price_pro_monthly' },
          quantity: 1,
          current_period_start: startSec,
          current_period_end: endSec,
        },
      ],
    };
    proof.state.invoices[0].period_start = startSec;
    proof.state.invoices[0].period_end = endSec;
    proof.state.invoices[0].lines = {
      data: [
        {
          price: { id: 'price_pro_monthly' },
          quantity: 1,
          period: { start: startSec, end: endSec },
        },
      ],
    };
    await signedEvent(env, { ...completedPayment(user.id, intent), created: startSec });
    tenant = (await getTenantById(env.DB, user.id))!;
    assert.equal(tenant.quota_anchor_at, start);
    Date.now = () => Date.parse('2026-12-01T03:00:00Z');
    const usage = await planUsage(env, tenant);
    assert.equal(usage.available.responses, 2950);
    assert.equal(usage.reset_at, end);
    assert.equal(
      await reservePlanUsage(env, tenant, 'responses', 'paid-replies', 2950),
      'reserved',
    );
    assert.equal(await reservePlanUsage(env, tenant, 'responses', 'too-many'), 'limit');
    await db
      .prepare(
        'UPDATE users SET renewal_canceled_at=?2,subscription_ends_at=?2 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)',
      )
      .bind(user.id, '2026-12-20T00:00:00Z')
      .run();
    Date.now = () => Date.parse('2026-12-21T00:00:00Z');
    tenant = (await getTenantById(env.DB, user.id))!;
    assert.equal(effectivePlan(tenant), 'free');
    assert.equal((await planUsage(env, tenant)).available.responses, 0);
    Date.now = () => Date.parse(end);
    assert.equal((await planUsage(env, tenant)).available.responses, 50);
    assert.equal(
      usageWindow({ quota_anchor_at: '2027-02-01T01:15:00Z' }, Date.parse('2027-02-28T01:15:00Z'))
        .resetAt,
      '2027-03-01T01:15:00.000Z',
    );
    assert.equal(
      usageWindow({ quota_anchor_at: '2027-02-01T01:15:00Z' }, Date.parse('2027-03-01T01:15:00Z'))
        .resetAt,
      '2027-04-01T01:15:00.000Z',
    );
  } finally {
    Date.now = originalNow;
    proof.restore();
  }
});

test('Tolerância conserva saldo, limita Ultra e desconta consumo após a virada da nova cota', async () => {
  const { db, env } = setup();
  const user = await account(env);
  const start = '2026-11-15T12:00:00.000Z',
    end = '2026-12-15T12:00:00.000Z';
  const originalNow = Date.now;
  try {
    await db
      .prepare(`UPDATE users SET plan_tier='ultra',plan_offer_id='ultra-v1',commercial_status='active',
      stripe_subscription_id='sub_grace',billing_status='active',quota_anchor_at=?2,subscription_ends_at=?3 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)`)
      .bind(user.id, start, end)
      .run();
    let tenant = (await getTenantById(env.DB, user.id))!;
    Date.now = () => Date.parse(end) - 1000;
    assert.equal(await reservePlanUsage(env, tenant, 'voice', 'used-voice', 3500), 'reserved');
    Date.now = () => Date.parse(end) + 1000;
    assert.equal((await planUsage(env, tenant)).available.voice, 100);
    assert.equal(await reservePlanUsage(env, tenant, 'voice', 'over-remaining', 101), 'limit');
    assert.equal(await reservePlanUsage(env, tenant, 'voice', 'last-voice', 100), 'reserved');
    assert.equal(await reservePlanUsage(env, tenant, 'responses', 'grace-50', 50), 'reserved');
    assert.equal((await planUsage(env, tenant)).available.responses, 9950);
    Date.now = () => Date.parse(end) + 7 * 86400000;
    assert.equal(effectivePlan(tenant), 'free');
    assert.equal((await planUsage(env, tenant)).available.responses, 0);
    await db
      .prepare(
        "UPDATE users SET subscription_ends_at='2027-01-15T12:00:00Z' WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
      )
      .bind(user.id)
      .run();
    tenant = (await getTenantById(env.DB, user.id))!;
    assert.equal((await planUsage(env, tenant)).available.voice, 3500);
  } finally {
    Date.now = originalNow;
  }
});

test('Fila real respeita a quinquagésima resposta e mantém o atendimento humano disponível', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  await db
    .prepare(
      "UPDATE users SET plan_tier='free' WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id)
    .run();
  const tenant = (await getTenantById(env.DB, user.id))!;
  await reservePlanUsage(env, tenant, 'responses', 'existing', 49);
  await finishPlanUsage(env, user.id, 'responses', 'existing');
  const network = mockNetwork();
  try {
    await inbound(env, user.id, '50');
    await inbound(env, user.id, '51');
    await inbound(env, user.id, '50');
    assert.equal(network.calls.filter((c) => c.url.includes('anthropic')).length, 1);
    assert.equal(
      network.calls.filter((c) => c.url.endsWith('/messages') && c.body?.type === 'text').length,
      1,
    );
    const conversationId = (
      await db
        .prepare(
          "SELECT id FROM conversations WHERE tenant_id=?1 AND external_contact_id='5511999999999'",
        )
        .bind(user.id)
        .first<any>()
    ).id;
    assert.equal(
      (
        await api(
          env,
          '/api/channels/whatsapp/conversations/' + conversationId + '/send',
          user.cookie,
          { text: 'Recepção humana' },
        )
      ).status,
      200,
    );
  } finally {
    network.restore();
  }
});

test('Trocar de plano mantém todos os profissionais e permite novas consultas', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  await db
    .prepare(
      "UPDATE users SET plan_tier='ultra',subscription_ends_at=?2 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id, new Date(Date.now() + 86400000).toISOString())
    .run();
  for (const name of ['Segundo', 'Terceiro'])
    assert.equal(
      (
        await api(env, '/api/professionals', user.cookie, {
          name,
          workingDays: [0, 1, 2, 3, 4, 5, 6],
        })
      ).status,
      200,
    );
  const all = await db
    .prepare('SELECT * FROM business_people WHERE tenant_id=?1 ORDER BY id')
    .bind(user.id)
    .all<any>();
  const third = all.results[2];
  assert.equal(
    (
      await createAppointment(
        env.DB,
        user.id,
        '5511',
        'Paciente',
        'Avaliação',
        '2030-01-01 10:00',
        'scheduled',
        null,
        '30 min',
        third.id,
        third.name,
      )
    ).success,
    true,
  );
  await db
    .prepare(
      "UPDATE users SET plan_tier='pro' WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id)
    .run();
  assert.equal(
    ((await api(env, '/api/professionals?active_only=1', user.cookie).then((r) => r.json())) as any)
      .professionals.length,
    3,
  );
  assert.equal(
    ((await api(env, '/api/professionals', user.cookie).then((r) => r.json())) as any).professionals
      .length,
    3,
  );
  assert.equal(
    (
      await createAppointment(
        env.DB,
        user.id,
        '5522',
        'Outra pessoa',
        'Avaliação',
        '2030-01-01 11:00',
        'scheduled',
        null,
        '30 min',
        third.id,
        third.name,
      )
    ).success,
    true,
  );
  assert.equal(
    (
      await db
        .prepare('SELECT COUNT(*) AS n FROM appointments WHERE tenant_id=?1')
        .bind(user.id)
        .first<any>()
    ).n,
    2,
  );
  await db
    .prepare(
      "UPDATE users SET plan_tier='free' WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id)
    .run();
  assert.equal((await api(env, '/api/professionals', user.cookie, { name: 'Quarto' })).status, 200);
  assert.equal(
    ((await api(env, '/api/professionals?active_only=1', user.cookie).then((r) => r.json())) as any)
      .professionals.length,
    4,
  );
  assert.equal(
    (
      await db
        .prepare('SELECT COUNT(*) AS n FROM plan_offers WHERE professionals IS NOT NULL')
        .first<any>()
    ).n,
    0,
  );
});

async function paidBillingFixture(
  tier: 'pro' | 'ultra' = 'pro',
  cycle: 'monthly' | 'yearly' = 'monthly',
) {
  const { db, env } = setup();
  configureBilling(env);
  const user = await account(env);
  const intent = await billingIntent(db, user.id);
  const startSec = Math.floor((Date.now() - 86400000) / 1000),
    endSec = Math.floor((Date.now() + 86400000 * 15) / 1000);
  const start = new Date(startSec * 1000).toISOString(),
    end = new Date(endSec * 1000).toISOString(),
    price = `price_${tier}_${cycle}`;
  await db
    .prepare(
      "UPDATE users SET plan_tier=?2,commercial_status='active',stripe_customer_id='cus_test',stripe_subscription_id='sub_test',billing_status='active',subscription_starts_at=?3,subscription_ends_at=?4,billing_cycle=?5,plan_price_id=?6 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id, tier, start, end, cycle, price)
    .run();
  const state = {
    subscription: subscriptionObject(user.id, intent, {
      current_period_start: startSec,
      current_period_end: endSec,
      items: {
        data: [
          {
            id: 'si_test',
            price: { id: price },
            quantity: 1,
            current_period_start: startSec,
            current_period_end: endSec,
          },
        ],
      },
    }),
    schedule: null as any,
    invoice: {
      id: 'in_test',
      object: 'invoice',
      status: 'paid',
      customer: 'cus_test',
      subscription: 'sub_test',
      payment_intent: 'pi_test',
      currency: 'brl',
      amount_paid: PLANS[tier][cycle],
      period_start: startSec,
      period_end: endSec,
      lines: {
        data: [{ price: { id: price }, quantity: 1, period: { start: startSec, end: endSec } }],
      },
    },
    failSchedule: false,
    failCancel: false,
    calls: [] as {
      url: string;
      body: URLSearchParams | null;
      method: string;
    }[],
  };
  const original = fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input),
      method = init?.method || 'GET';
    const body = init?.body ? new URLSearchParams(String(init.body)) : null;
    state.calls.push({ url, body, method });
    if (url.includes('/v1/prices/')) return Response.json(catalogPrice(url.split('/').at(-1)!));
    if (url.endsWith('/v1/subscription_schedules') && method === 'POST') {
      if (state.failSchedule) throw new Error('Timeout after schedule create');
      state.schedule = {
        id: 'sub_sched_test',
        status: 'active',
        phases: [
          {
            items: [{ price: state.subscription.items.data[0].price.id, quantity: 1 }],
            start_date: startSec,
            end_date: endSec,
          },
        ],
      };
      state.subscription.schedule = state.schedule;
      return Response.json(state.schedule);
    }
    if (url.endsWith('/v1/subscription_schedules/sub_sched_test') && method === 'POST') {
      if (state.failSchedule) throw new Error('Timeout after schedule update');
      const nextPrice = body!.get('phases[1][items][0][price]')!;
      state.schedule = {
        id: 'sub_sched_test',
        status: 'active',
        phases: [
          {
            items: [{ price: body!.get('phases[0][items][0][price]')!, quantity: 1 }],
            start_date: startSec,
            end_date: endSec,
          },
          { items: [{ price: nextPrice, quantity: 1 }], iterations: 1 },
        ],
      };
      state.subscription.schedule = state.schedule;
      return Response.json(state.schedule);
    }
    if (url.endsWith('/v1/subscription_schedules/sub_sched_test/release') && method === 'POST') {
      if (state.failCancel) throw new Error('Timeout releasing schedule');
      state.schedule = null;
      state.subscription.schedule = null;
      return Response.json({ id: 'sub_sched_test', status: 'released' });
    }
    if (url.endsWith('/v1/subscription_schedules/sub_sched_test') && method === 'GET') {
      return Response.json(state.schedule || { id: 'sub_sched_test', status: 'released' });
    }
    if (url.includes('/v1/subscriptions/sub_test') && method === 'POST') {
      if (body?.get('cancel_at_period_end') === 'true')
        state.subscription.cancel_at_period_end = true;
      if (body?.get('cancel_at_period_end') === 'false')
        state.subscription.cancel_at_period_end = false;
      if (body?.get('items[0][price]'))
        state.subscription.items = {
          data: [
            {
              id: 'si_test',
              price: { id: body.get('items[0][price]')! },
              quantity: 1,
              current_period_start: startSec,
              current_period_end: endSec,
            },
          ],
        };
      if (body?.get('default_payment_method'))
        state.subscription.default_payment_method = body.get('default_payment_method');
      return Response.json(state.subscription);
    }
    if (url.includes('/v1/subscriptions/sub_test')) return Response.json(state.subscription);
    if (url.includes('/v1/charges/'))
      return Response.json({ id: 'ch_test', invoice: state.invoice.id });
    if (url.includes('/v1/invoices?')) return Response.json({ data: [state.invoice] });
    if (url.includes('/v1/invoices/' + state.invoice.id)) return Response.json(state.invoice);
    throw new Error('Unexpected test URL ' + url);
  };
  return {
    db,
    env,
    user,
    intent,
    state,
    end,
    start,
    startSec,
    endSec,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

test('Upgrade, downgrade e mensal/anual começam no próximo período via Subscription Schedules, sem cobrança imediata', async () => {
  for (const [from, to, cycle] of [
    ['pro', 'ultra', 'monthly'],
    ['ultra', 'pro', 'monthly'],
    ['pro', 'ultra', 'yearly'],
  ] as const) {
    const f = await paidBillingFixture(from);
    try {
      const choice = { plan: to, cycle };
      const summary = (await api(f.env, '/api/billing/preview', f.user.cookie, choice).then((r) =>
        r.json(),
      )) as any;
      assert.equal(summary.scheduled, true);
      assert.equal(summary.effective_at, f.end);
      assert.equal(summary.amount, PLANS[to][cycle]);
      assert.equal(
        (
          await api(f.env, '/api/billing/checkout', f.user.cookie, {
            ...choice,
            fingerprint: 'altered',
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await api(f.env, '/api/billing/checkout', f.user.cookie, {
            ...choice,
            fingerprint: summary.fingerprint,
          })
        ).status,
        200,
      );
      const schedCall = f.state.calls.find(
        (c) => c.method === 'POST' && c.url.endsWith('/v1/subscription_schedules/sub_sched_test'),
      )!;
      assert.equal(schedCall.body!.get('phases[0][proration_behavior]'), 'none');
      assert.equal(schedCall.body!.get('phases[1][proration_behavior]'), 'none');
      assert.equal(schedCall.body!.get('phases[1][items][0][price]'), `price_${to}_${cycle}`);
      let tenant = (await getTenantById(f.env.DB, f.user.id))!;
      assert.equal(tenant.plan_tier, from);
      assert.equal(tenant.subscription_ends_at, f.end);
      await signedEvent(
        f.env,
        subscriptionEvent(f.user.id, f.intent, {
          current_period_start: f.startSec,
          current_period_end: f.endSec,
          items: f.state.subscription.items,
        }),
      );
      tenant = (await getTenantById(f.env.DB, f.user.id))!;
      assert.equal(tenant.plan_tier, from);
      const pending = await f.db
        .prepare("SELECT * FROM plan_changes WHERE tenant_id=?1 AND status='applied'")
        .bind(f.user.id)
        .first<any>();
      assert.equal(pending.plan_tier, to);
      assert.equal(pending.stripe_schedule_id, 'sub_sched_test');
      const before = Date.now;
      Date.now = () => Date.parse(f.end) + 1000;
      try {
        const nextEndSec = f.endSec + 30 * 86400;
        f.state.subscription.current_period_start = f.endSec;
        f.state.subscription.current_period_end = nextEndSec;
        f.state.subscription.items = {
          data: [
            {
              id: 'si_test',
              price: { id: `price_${to}_${cycle}` },
              quantity: 1,
              current_period_start: f.endSec,
              current_period_end: nextEndSec,
            },
          ],
        };
        f.state.invoice = {
          id: 'in_renewal',
          object: 'invoice',
          status: 'paid',
          customer: 'cus_test',
          subscription: 'sub_test',
          currency: 'brl',
          amount_paid: PLANS[to][cycle],
          period_start: f.endSec,
          period_end: nextEndSec,
          lines: {
            data: [
              {
                price: { id: `price_${to}_${cycle}` },
                quantity: 1,
                period: { start: f.endSec, end: nextEndSec },
              },
            ],
          },
        };
        await signedEvent(f.env, {
          id: 'evt_' + crypto.randomUUID(),
          type: 'invoice.paid',
          created: Math.floor(Date.now() / 1000),
          data: {
            object: {
              id: 'in_renewal',
              object: 'invoice',
              status: 'paid',
              customer: 'cus_test',
              subscription: 'sub_test',
              metadata: { tenant_id: f.user.id, checkout_intent: f.intent },
            },
          },
        });
        tenant = (await getTenantById(f.env.DB, f.user.id))!;
        assert.equal(tenant.plan_tier, to);
        assert.equal(tenant.billing_cycle, cycle);
        assert.equal(
          (
            await f.db
              .prepare('SELECT status FROM plan_changes WHERE id=?1')
              .bind(pending.id)
              .first<any>()
          ).status,
          'completed',
        );
      } finally {
        Date.now = before;
      }
    } finally {
      f.restore();
    }
  }
});

test('Desfazer troca libera o Subscription Schedule e preserva o preço atual', async () => {
  const f = await paidBillingFixture();
  try {
    const choice = { plan: 'ultra', cycle: 'monthly' };
    const summary = (await api(f.env, '/api/billing/preview', f.user.cookie, choice).then((r) =>
      r.json(),
    )) as any;
    assert.equal(
      (
        await api(f.env, '/api/billing/checkout', f.user.cookie, {
          ...choice,
          fingerprint: summary.fingerprint,
        })
      ).status,
      200,
    );
    assert.ok(f.state.schedule);
    assert.equal((await api(f.env, '/api/billing/undo-change', f.user.cookie, {})).status, 200);
    assert.equal(f.state.schedule, null);
    assert.equal(f.state.subscription.items.data[0].price.id, 'price_pro_monthly');
    assert.equal(
      (await f.db.prepare('SELECT status FROM plan_changes').first<any>()).status,
      'superseded',
    );
  } finally {
    f.restore();
  }
});

test('Chargeback, reversão e reembolso integral preservam o histórico e só afetam o período vinculado', async () => {
  const f = await paidBillingFixture();
  try {
    await signedEvent(f.env, completedPayment(f.user.id, f.intent));
    assert.equal((await getTenantById(f.env.DB, f.user.id))!.paid_transaction_id, 'in_test');
    const refundEvent = (refunded: number, delta: number) => ({
      id: 'evt_' + crypto.randomUUID(),
      type: 'charge.refunded',
      created: Math.floor((Date.now() + delta) / 1000),
      data: {
        object: {
          id: 'ch_test',
          object: 'charge',
          customer: 'cus_test',
          invoice: 'in_test',
          amount: 19700,
          amount_refunded: refunded,
          refunds: { data: [{ id: 're_' + refunded + '_' + delta }] },
        },
      },
    });
    const disputeEvent = (status: string, delta: number, disputeId = 'dp_test') => ({
      id: 'evt_' + crypto.randomUUID(),
      type: 'charge.dispute.updated',
      created: Math.floor((Date.now() + delta) / 1000),
      data: {
        object: {
          id: disputeId,
          object: 'dispute',
          charge: 'ch_test',
          payment_intent: 'pi_test',
          status,
        },
      },
    });
    await signedEvent(f.env, refundEvent(5000, 0));
    assert.equal(effectivePlan((await getTenantById(f.env.DB, f.user.id))!), 'pro');
    assert.equal(
      (await f.db.prepare('SELECT reason FROM billing_reviews').first<any>()).reason,
      'partial_refund',
    );
    await signedEvent(f.env, disputeEvent('won', 3000, 'dp_1'));
    await signedEvent(f.env, disputeEvent('needs_response', 2000, 'dp_1'));
    assert.equal(effectivePlan((await getTenantById(f.env.DB, f.user.id))!), 'pro');
    await signedEvent(f.env, disputeEvent('lost', 4000, 'dp_1'));
    assert.equal(effectivePlan((await getTenantById(f.env.DB, f.user.id))!), 'free');
    await signedEvent(f.env, disputeEvent('won', 5000, 'dp_1'));
    assert.equal(effectivePlan((await getTenantById(f.env.DB, f.user.id))!), 'pro');
    await signedEvent(f.env, refundEvent(19700, 6000));
    assert.equal(effectivePlan((await getTenantById(f.env.DB, f.user.id))!), 'free');
    assert.equal(
      (await f.db.prepare('SELECT COUNT(*) AS n FROM billing_payments').first<any>()).n,
      1,
    );
  } finally {
    f.restore();
  }
});

test('Nova oferta aceita exige aviso entregue e usa a versão confirmada no agendamento', async () => {
  const f = await paidBillingFixture();
  const originalFetch = fetch;
  try {
    const userId = (
      await f.db
        .prepare('SELECT owner_user_id AS id FROM tenants WHERE id=?1')
        .bind(f.user.id)
        .first<any>()
    ).id;
    await f.db
      .prepare(
        "INSERT INTO plan_offers VALUES ('pro-v2','pro',2,'Pro',800,3600,200,2,900,19700,197000,0,3)",
      )
      .run();
    await f.db
      .prepare(
        "INSERT INTO plan_offer_prices VALUES ('sandbox','price_pro_next','pro-v2','monthly')",
      )
      .run();
    const acceptBy = new Date(Date.parse(f.end) - 86400000).toISOString();
    await f.db
      .prepare(`INSERT INTO plan_offer_migrations(id,tenant_id,subscription_id,source_offer_id,target_offer_id,cycle,effective_at,accept_by,email_to,status)
      VALUES ('m-test',?1,'sub_test','pro-v1','pro-v2','monthly',?2,?3,'billing@example.test','offered')`)
      .bind(f.user.id, f.end, acceptBy)
      .run();
    const accept = { id: 'm-test', offer_id: 'pro-v2', fingerprint: 'invalid' };
    assert.equal(
      (await api(f.env, '/api/billing/accept-offer', f.user.cookie, accept)).status,
      409,
    );
    await f.db
      .prepare(
        "UPDATE plan_offer_migrations SET notice_delivered_at='2026-01-01T00:00:00Z' WHERE id='m-test'",
      )
      .run();
    assert.equal(
      (
        await api(f.env, '/api/billing/accept-offer', f.user.cookie, {
          ...accept,
          offer_id: 'pro-v1',
        })
      ).status,
      409,
    );
    const quote = (await api(f.env, '/api/billing/preview-offer', f.user.cookie, {
      id: 'm-test',
    }).then((r) => r.json())) as any;
    assert.equal(
      (
        await api(f.env, '/api/billing/accept-offer', f.user.cookie, {
          ...accept,
          fingerprint: quote.fingerprint,
        })
      ).status,
      200,
    );
    assert.equal(f.state.schedule.phases[1].items[0].price, 'price_pro_next');
    const migration = await f.db
      .prepare("SELECT status,accepted_by FROM plan_offer_migrations WHERE id='m-test'")
      .first<any>();
    assert.equal(migration.status, 'accepted');
    assert.equal(migration.accepted_by, userId);
    assert.equal(
      (await planUsage(f.env, (await getTenantById(f.env.DB, f.user.id))!)).limits.responses,
      3000,
    );
  } finally {
    globalThis.fetch = originalFetch;
    f.restore();
  }
});

test('Campanha sem aceite agenda cancelamento confirmado, e aviso fora do prazo é adiado', async () => {
  const f = await paidBillingFixture();
  try {
    const deadline = new Date(Date.now() - 60000).toISOString();
    await f.db
      .prepare(`INSERT INTO plan_offer_migrations(id,tenant_id,subscription_id,source_offer_id,target_offer_id,cycle,effective_at,accept_by,email_to,status)
      VALUES ('m-test',?1,'sub_test','pro-v1','ultra-v1','monthly',?2,?3,'billing@example.test','notice_pending')`)
      .bind(f.user.id, f.end, deadline)
      .run();
    await reconcileOfferMigrations(f.env);
    assert.equal(
      (
        await f.db
          .prepare("SELECT status FROM plan_offer_migrations WHERE id='m-test'")
          .first<any>()
      ).status,
      'deferred',
    );
    assert.equal(f.state.subscription.cancel_at_period_end, false);
    await f.db
      .prepare(
        "UPDATE plan_offer_migrations SET status='offered',notice_delivered_at='2026-01-01T00:00:00Z' WHERE id='m-test'",
      )
      .run();
    await reconcileOfferMigrations(f.env);
    assert.equal(f.state.subscription.cancel_at_period_end, true);
    assert.equal(
      (
        await f.db
          .prepare("SELECT status FROM plan_offer_migrations WHERE id='m-test'")
          .first<any>()
      ).status,
      'canceled',
    );
    assert.equal((await getTenantById(f.env.DB, f.user.id))!.renewal_canceled_at, f.end);
  } finally {
    f.restore();
  }
});

test('Catálogo valida os preços de uma nova versão antes de publicar', async () => {
  const f = await paidBillingFixture();
  try {
    const offer = {
      plan_id: 'pro',
      version: 2,
      name: 'Pro',
      monthly: 19700,
      yearly: 197000,
      workspaces: 3,
      responses: 850,
      transcription: 3600,
      images: 200,
      professionals: 2,
      voice: 900,
      prices: { monthly: 'price_pro_next', yearly: 'price_pro_next_yearly' },
    };
    const publish = (body: unknown) =>
      billingAdmin(
        new Request('https://pazo.test/api/admin/billing/offers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
        f.env,
      );
    assert.equal((await publish({ ...offer, monthly: 1 })).status, 409);
    assert.equal((await publish(offer)).status, 201);
    assert.equal(
      (
        await f.db
          .prepare("SELECT id FROM plan_offers WHERE plan_id='pro' AND published=1")
          .first<any>()
      ).id,
      'pro-v2',
    );
    assert.equal(
      (await f.db.prepare("SELECT professionals FROM plan_offers WHERE id='pro-v2'").first<any>())
        .professionals,
      null,
    );
    const tenant = (await getTenantById(f.env.DB, f.user.id))!;
    assert.equal((await planUsage(f.env, tenant)).limits.responses, 3000);
  } finally {
    f.restore();
  }
});

test('O aviso só libera aceite depois de confirmar a entrega por e-mail', async () => {
  const f = await paidBillingFixture();
  const stripeFetch = fetch;
  try {
    Object.assign(f.env, {
      BILLING_EMAIL_API_KEY: 'test-email-key',
      BILLING_EMAIL_FROM: 'pazo@example.test',
    });
    const effective = new Date(Date.now() + 32 * 86400000).toISOString();
    const deadline = new Date(Date.parse(effective) - 7200000).toISOString();
    await f.db
      .prepare(`INSERT INTO plan_offer_migrations(id,tenant_id,subscription_id,source_offer_id,target_offer_id,cycle,effective_at,accept_by,email_to)
      VALUES ('m-delivery',?1,'sub_test','pro-v1','ultra-v1','monthly',?2,?3,'billing@example.test')`)
      .bind(f.user.id, effective, deadline)
      .run();
    globalThis.fetch = async (input, init) => {
      if (String(input) === 'https://api.resend.com/emails') {
        assert.match(JSON.parse(String(init?.body)).text, /Sem aceite/);
        return Response.json({ id: 'email-delivery' });
      }
      if (String(input) === 'https://api.resend.com/emails/email-delivery')
        return Response.json({ last_event: 'delivered' });
      return stripeFetch(input, init);
    };
    await reconcileOfferMigrations(f.env);
    assert.equal(
      (
        await f.db
          .prepare("SELECT status FROM plan_offer_migrations WHERE id='m-delivery'")
          .first<any>()
      ).status,
      'notice_pending',
    );
    await reconcileOfferMigrations(f.env);
    assert.equal(
      (
        await f.db
          .prepare("SELECT status FROM plan_offer_migrations WHERE id='m-delivery'")
          .first<any>()
      ).status,
      'offered',
    );
  } finally {
    f.restore();
  }
});

test('Atualização de cartão in-app usa SetupIntent e vincula método padrão ao Customer e à assinatura', async () => {
  const f = await paidBillingFixture();
  const other = await account(f.env);
  const mockFetch = globalThis.fetch;
  let customerUpdated = '',
    subUpdated = '';
  globalThis.fetch = async (input, init) => {
    const url = String(input),
      method = init?.method || 'GET';
    if (url.endsWith('/v1/setup_intents') && method === 'POST') {
      const form = new URLSearchParams(String(init?.body || ''));
      assert.equal(form.get('customer'), 'cus_test');
      assert.equal(form.get('usage'), 'off_session');
      return Response.json({ id: 'seti_test_1', client_secret: 'seti_secret_1' });
    }
    if (url.endsWith('/v1/setup_intents/seti_test_1') && method === 'GET') {
      return Response.json({
        id: 'seti_test_1',
        status: 'succeeded',
        customer: 'cus_test',
        payment_method: 'pm_new_123',
      });
    }
    if (url.endsWith('/v1/customers/cus_test') && method === 'POST') {
      customerUpdated =
        new URLSearchParams(String(init?.body || '')).get(
          'invoice_settings[default_payment_method]',
        ) || '';
      return Response.json({ id: 'cus_test' });
    }
    if (url.endsWith('/v1/subscriptions/sub_test') && method === 'POST') {
      subUpdated =
        new URLSearchParams(String(init?.body || '')).get('default_payment_method') || '';
      return Response.json(f.state.subscription);
    }
    return mockFetch(input, init);
  };
  try {
    assert.equal((await api(f.env, '/api/billing/payment-method', other.cookie, {})).status, 404);
    const created = await api(f.env, '/api/billing/payment-method', f.user.cookie, {});
    assert.equal(created.status, 200);
    assert.equal(((await created.json()) as any).clientSecret, 'seti_secret_1');
    const confirmed = await api(f.env, '/api/billing/payment-method/confirm', f.user.cookie, {
      setup_intent_id: 'seti_test_1',
    });
    assert.equal(confirmed.status, 200);
    assert.equal(customerUpdated, 'pm_new_123');
    assert.equal(subUpdated, 'pm_new_123');
  } finally {
    f.restore();
  }
});

test('A paid period blocks direct Free selection even when auto-renewal was canceled', async () => {
  const f = await paidBillingFixture();
  try {
    await f.db
      .prepare(
        'UPDATE users SET auto_renew=0,renewal_canceled_at=?2 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)',
      )
      .bind(f.user.id, f.end)
      .run();
    const response = await api(f.env, '/api/billing/free', f.user.cookie, {});
    assert.equal(response.status, 409);
    assert.equal(((await response.json()) as any).code, 'FREE_UNAVAILABLE');
    const billing = (await api(f.env, '/api/billing', f.user.cookie).then((r) => r.json())) as any;
    assert.equal(billing.can_select_free, false);
    assert.equal(billing.plan, 'pro');
    assert.equal(billing.ends_at, f.end);
    assert.equal(f.state.calls.length, 0);
  } finally {
    f.restore();
  }
});

test('O portal de cobrança usa somente o vínculo da clínica autenticada e gera uma sessão a cada pedido', async () => {
  const f = await paidBillingFixture();
  const other = await account(f.env);
  const mockFetch = globalThis.fetch;
  let sessions = 0;
  globalThis.fetch = async (input, init) => {
    if (!String(input).endsWith('/v1/billing_portal/sessions')) return mockFetch(input, init);
    const form = new URLSearchParams(String(init?.body || ''));
    assert.equal(form.get('customer'), 'cus_test');
    const url = `https://billing.stripe.com/p/session/test_${++sessions}`;
    return Response.json({ url });
  };
  try {
    assert.equal((await api(f.env, '/api/billing/portal', '', {})).status, 401);
    assert.equal((await api(f.env, '/api/billing/portal', other.cookie, {})).status, 404);
    assert.equal(sessions, 0);
    for (let i = 1; i <= 2; i++) {
      const response = await api(f.env, '/api/billing/portal', f.user.cookie, {
        customer_id: 'cus_other',
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await response.json(), {
        url: `https://billing.stripe.com/p/session/test_${i}`,
      });
    }
  } finally {
    f.restore();
  }
});

test('A scheduled cancellation explains the prerequisite without restoring renewal during preview', async () => {
  const f = await paidBillingFixture();
  try {
    f.state.subscription.cancel_at_period_end = true;
    const response = await api(f.env, '/api/billing/preview', f.user.cookie, {
      plan: 'ultra',
      cycle: 'monthly',
    });
    assert.equal(response.status, 409);
    assert.equal(((await response.json()) as any).code, 'RENEWAL_DISABLED');
    assert.ok(f.state.calls.every((call) => call.method === 'GET'));
  } finally {
    f.restore();
  }
});

test('Timeout ao criar schedule deixa troca preparada e é recuperado pelo cron', async () => {
  const f = await paidBillingFixture();
  try {
    const choice = { plan: 'ultra', cycle: 'monthly' };
    const summary = (await api(f.env, '/api/billing/preview', f.user.cookie, choice).then((r) =>
      r.json(),
    )) as any;
    f.state.failSchedule = true;
    assert.equal(
      (
        await api(f.env, '/api/billing/checkout', f.user.cookie, {
          ...choice,
          fingerprint: summary.fingerprint,
        })
      ).status,
      409,
    );
    assert.equal(
      (await f.db.prepare('SELECT status FROM plan_changes').first<any>()).status,
      'prepared',
    );
    f.state.failSchedule = false;
    await processStripeInbox(f.env);
    assert.equal(
      (await f.db.prepare('SELECT status FROM plan_changes').first<any>()).status,
      'applied',
    );
    assert.equal((await getTenantById(f.env.DB, f.user.id))!.plan_tier, 'pro');
  } finally {
    f.restore();
  }
});

test('Renovação pode ser cancelada e reativada sem remover validade ou disparar cobrança', async () => {
  const f = await paidBillingFixture();
  try {
    assert.equal(
      (await api(f.env, '/api/billing/renewal', f.user.cookie, { enabled: false })).status,
      200,
    );
    let tenant = (await getTenantById(f.env.DB, f.user.id))!;
    assert.equal(tenant.auto_renew, 0);
    assert.equal(tenant.subscription_ends_at, f.end);
    assert.equal(tenant.plan_tier, 'pro');
    assert.equal(
      (await api(f.env, '/api/billing/renewal', f.user.cookie, { enabled: true })).status,
      200,
    );
    tenant = (await getTenantById(f.env.DB, f.user.id))!;
    assert.equal(tenant.auto_renew, 1);
    assert.equal(tenant.renewal_canceled_at, null);
    assert.equal(tenant.subscription_ends_at, f.end);
    assert.equal(
      f.state.calls.filter((c) => c.url.endsWith('/v1/checkout/sessions') && c.method === 'POST')
        .length,
      0,
    );
  } finally {
    f.restore();
  }
});

test('Cancelar a renovação libera a troca agendada na Stripe e reativar renova somente o plano pago', async () => {
  const f = await paidBillingFixture();
  try {
    const choice = { plan: 'ultra', cycle: 'monthly' };
    const summary = (await api(f.env, '/api/billing/preview', f.user.cookie, choice).then((r) =>
      r.json(),
    )) as any;
    assert.equal(
      (
        await api(f.env, '/api/billing/checkout', f.user.cookie, {
          ...choice,
          fingerprint: summary.fingerprint,
        })
      ).status,
      200,
    );
    f.state.failCancel = true;
    assert.equal(
      (await api(f.env, '/api/billing/renewal', f.user.cookie, { enabled: false })).status,
      409,
    );
    let state = (await api(f.env, '/api/billing', f.user.cookie).then((r) => r.json())) as any;
    assert.equal(state.auto_renew, false);
    assert.equal(state.canceling_change, true);
    assert.equal(f.state.subscription.cancel_at_period_end, true);
    f.state.failCancel = false;
    await processStripeInbox(f.env);
    state = (await api(f.env, '/api/billing', f.user.cookie).then((r) => r.json())) as any;
    assert.equal(state.pending, null);
    assert.equal(state.ends_at, f.end);
    assert.equal(state.auto_renew, false);
    assert.equal(f.state.schedule, null);
    assert.equal(f.state.subscription.items.data[0].price.id, 'price_pro_monthly');
    assert.equal(f.state.subscription.cancel_at_period_end, true);
    assert.equal(
      (await api(f.env, '/api/billing/renewal', f.user.cookie, { enabled: true })).status,
      200,
    );
    assert.equal(f.state.subscription.items.data[0].price.id, 'price_pro_monthly');
    assert.equal(f.state.subscription.cancel_at_period_end, false);
    assert.equal(
      f.state.calls.filter((c) => c.url.endsWith('/v1/checkout/sessions') && c.method === 'POST')
        .length,
      0,
    );
  } finally {
    f.restore();
  }
});

test('Áudio é medido pela duração real e voz Free nunca chama o ElevenLabs', async (t) => {
  assert.equal(audioSeconds(wavFixture(), 'audio/wav'), 4);
  assert.equal(audioSeconds(new ArrayBuffer(2), 'audio/ogg'), null);
  const { env } = setup();
  const user = await account(env);
  const tenant = (await getTenantById(env.DB, user.id))!;
  env.ELEVENLABS_API_KEY = 'test-key';
  env.ELEVENLABS_VOICE_ID = 'default-voice';
  env.MEDIA_BUCKET = {} as R2Bucket;
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected TTS request');
  });
  assert.equal(effectivePlan(tenant), 'free');
  assert.equal(await prepareVoice(env, tenant, 'voice-free', 'Olá'), null);
  assert.equal(fetchMock.mock.callCount(), 0);
});

async function proVoiceFixture() {
  const { db, env } = setup();
  const user = await account(env);
  await db
    .prepare(
      "UPDATE users SET plan_tier='pro',commercial_status='active',subscription_ends_at=?2 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id, new Date(Date.now() + 86400000).toISOString())
    .run();
  const tenant = (await getTenantById(env.DB, user.id))!;
  env.ELEVENLABS_API_KEY = 'test-key';
  env.ELEVENLABS_VOICE_ID = 'default-voice';
  const bucket = {
    async put(_key: string, _body: Uint8Array, _options: R2PutOptions): Promise<void> {},
  };
  env.MEDIA_BUCKET = bucket as unknown as R2Bucket;

  // 100 MPEG-1 Layer III frames at 44.1 kHz and 128 kbps cover about 2.61 s.
  const frameSize = 417;
  const mp3 = new Uint8Array(100 * frameSize);
  for (let offset = 0; offset < mp3.length; offset += frameSize) {
    mp3.set([0xff, 0xfb, 0x90, 0x00], offset);
  }
  function voiceUsage(requestId: string) {
    return db
      .prepare(
        "SELECT amount,status FROM plan_usage WHERE tenant_id=?1 AND metric='voice' AND request_id=?2",
      )
      .bind(tenant.id, requestId)
      .first<{ amount: number; status: string }>();
  }
  return { env, user, tenant, bucket, mp3, voiceUsage };
}

test('ElevenLabs usa a voz definida na regra e reserva a duração do MP3 antes do R2', async (t) => {
  const { env, user, tenant, bucket, mp3, voiceUsage } = await proVoiceFixture();
  const voiceId = 'canal/voz + pt';
  const funnel = await setLinkedRuleBehavior(env, user.cookie, 'whatsapp', {
    voice_id: voiceId,
    voice_replies: true,
  });
  assert.equal(funnel.behavior.voice_id, voiceId);

  const fetchMock = t.mock.method(
    globalThis,
    'fetch',
    async (_url: string, _init: RequestInit) => new Response(mp3),
  );
  const requests = ['voice-channel', 'voice-default'];
  let writes = 0;
  const putMock = t.mock.method(bucket, 'put', async () => {
    assert.deepEqual(
      { ...(await voiceUsage(requests[writes])) },
      { amount: 3, status: 'reserved' },
    );
    writes++;
  });
  const channelVoice = await prepareVoice(
    env,
    tenant,
    requests[0],
    '**Olá** _mundo_ ~hoje~ `agora`',
    resolveAttendance(funnel, true).voice_id,
  );
  env.ELEVENLABS_MODEL_ID = 'custom-model';
  const defaultVoice = await prepareVoice(env, tenant, requests[1], 'Olá');

  assert.equal(fetchMock.mock.callCount(), 2);
  assert.equal(putMock.mock.callCount(), 2);
  for (const [index, voice] of [channelVoice, defaultVoice].entries()) {
    assert.ok(voice);
    assert.equal(voice.mime, 'audio/mpeg');
    assert.ok(voice.key.startsWith(`tenants/${tenant.id}/`));
    assert.ok(voice.key.endsWith('.mp3'));
    assert.deepEqual(voice.bytes, mp3);
    assert.deepEqual(putMock.mock.calls[index].arguments, [
      voice.key,
      mp3,
      { httpMetadata: { contentType: 'audio/mpeg' } },
    ]);

    const [url, init] = fetchMock.mock.calls[index].arguments;
    const voicePath = index === 0 ? 'canal%2Fvoz%20%2B%20pt' : 'default-voice';
    assert.equal(
      url,
      `https://api.elevenlabs.io/v1/text-to-speech/${voicePath}?output_format=mp3_44100_128`,
    );
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'manual');
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(init.headers, {
      'xi-api-key': 'test-key',
      'content-type': 'application/json',
      accept: 'audio/mpeg',
    });
    assert.deepEqual(
      JSON.parse(String(init.body)),
      index === 0
        ? { text: 'Olá mundo hoje agora', model_id: 'eleven_flash_v2_5' }
        : { text: 'Olá', model_id: 'custom-model' },
    );
  }
});

test('TTS sem configuração ou com resposta inválida não reserva cota nem grava áudio', async (t) => {
  const { env, tenant, bucket, voiceUsage } = await proVoiceFixture();
  const putMock = t.mock.method(bucket, 'put');
  let response = new Response('Unauthorized', { status: 401 });
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => response);
  const missingConfigs = [
    { ELEVENLABS_API_KEY: undefined },
    { MEDIA_BUCKET: undefined },
    { ELEVENLABS_VOICE_ID: undefined },
  ];
  for (const missing of missingConfigs) {
    assert.equal(await prepareVoice({ ...env, ...missing }, tenant, 'missing-config', 'Olá'), null);
  }
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.equal(await voiceUsage('missing-config'), null);

  let cancelled = false;
  let chunksRead = 0;
  const chunk = new Uint8Array(1024 * 1024);
  const oversized = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(chunksRead++ < 10 ? chunk : new Uint8Array(1));
    },
    cancel() {
      cancelled = true;
    },
  });
  const invalidResponses = [
    ['http-failure', response],
    ['no-body', new Response(null, { status: 204 })],
    ['invalid-audio', new Response('invalid MP3')],
    ['oversized-audio', new Response(oversized)],
  ] as const;
  for (const [requestId, invalidResponse] of invalidResponses) {
    response = invalidResponse;
    assert.equal(await prepareVoice(env, tenant, requestId, 'Olá'), null);
    assert.equal(await voiceUsage(requestId), null);
  }
  assert.equal(cancelled, true);
  assert.equal(putMock.mock.callCount(), 0);
});

test('TTS exige cota para todo o áudio e libera a reserva se o R2 falhar', async (t) => {
  const { env, tenant, bucket, mp3, voiceUsage } = await proVoiceFixture();
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response(mp3));
  const storageError = new Error('R2 indisponível');
  const putMock = t.mock.method(bucket, 'put', async () => {
    throw storageError;
  });
  assert.equal(
    await reservePlanUsage(env, tenant, 'voice', 'existing-usage', PLANS.pro.voice - 2),
    'reserved',
  );
  assert.equal(await prepareVoice(env, tenant, 'quota-too-small', 'Olá'), null);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(await voiceUsage('quota-too-small'), null);
  assert.equal(putMock.mock.callCount(), 0);

  await finishPlanUsage(env, tenant.id, 'voice', 'existing-usage', true);
  await assert.rejects(prepareVoice(env, tenant, 'storage-failure', 'Olá'), storageError);
  assert.deepEqual({ ...(await voiceUsage('storage-failure')) }, { amount: 3, status: 'released' });
  assert.equal((await planUsage(env, tenant)).available.voice, PLANS.pro.voice);
  assert.equal(putMock.mock.callCount(), 1);
});

async function setChannelConfig(
  env: Env,
  cookie: string,
  _channel: string,
  patch: { rule_id?: string | null; allow_catalog_actions?: boolean },
) {
  const profilesRes = await api(env, '/api/attendance/profiles', cookie);
  if (!profilesRes.ok) return profilesRes;
  const { profiles } = (await profilesRes.json()) as any;
  const profile = profiles.find((p: any) => p.isDefault) ?? profiles[0];
  const path = '/api/attendance/profiles/' + profile.id + '/rule';
  const body = {
    ruleId: Object.hasOwn(patch, 'rule_id') ? (patch.rule_id ?? null) : (profile.ruleId ?? null),
    allowCatalogActions: Object.hasOwn(patch, 'allow_catalog_actions')
      ? patch.allow_catalog_actions === true
      : profile.allowCatalogActions === true,
    expectedRevision: profile.revision,
  };
  const initial = await api(env, path, cookie, body, 'PUT');
  if (initial.status !== 409) return initial;
  const result = (await initial.clone().json()) as {
    code?: string;
    impact?: { impactId?: string };
  };
  return result.code === 'IMPACT_REVIEW_REQUIRED' && result.impact?.impactId
    ? api(env, path, cookie, { ...body, impactId: result.impact.impactId }, 'PUT')
    : initial;
}

async function setLinkedRuleBehavior(
  env: Env,
  cookie: string,
  _channel: string,
  behavior: RuleBehavior,
) {
  const { profiles } = (await (await api(env, '/api/attendance/profiles', cookie)).json()) as any;
  const profile = profiles?.find((p: any) => p.isDefault) ?? profiles?.[0];
  if (!profile?.ruleId) {
    const path = '/api/attendance/settings';
    const { settings } = (await (await api(env, path, cookie)).json()) as any;
    const response = await api(env, path, cookie, { ...settings, behavior }, 'PUT');
    assert.equal(response.status, 200, await response.clone().text());
    return { ...serviceRule, behavior };
  }
  const path = '/api/rules/' + profile.ruleId;
  const { rule } = (await (await api(env, path, cookie)).json()) as any;
  const patch = { updated_at: rule.updated_at, behavior };
  let response = await api(env, path, cookie, patch, 'PATCH');
  if (response.status === 409) {
    const review = (await response.json()) as any;
    assert.equal(review.code, 'RULE_CONFIRMATION');
    response = await api(
      env,
      path,
      cookie,
      { ...patch, confirmation: review.confirmation },
      'PATCH',
    );
  }
  assert.equal(response.status, 200);
  return ((await response.json()) as any).rule;
}

function captureReplyJobs(env: Env) {
  const jobs: Array<{ job: WhatsAppReplyJob; delay: number }> = [];
  env.INBOX.send = async (job, options) => {
    assert.ok('kind' in job && job.kind === 'reply');
    jobs.push({ job, delay: options?.delaySeconds ?? 0 });
  };
  return jobs;
}

test('Três mensagens disparam uma chamada e uma resposta de cota ao fim da janela', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  const attendance = resolveAttendance(
    await setLinkedRuleBehavior(env, user.cookie, 'whatsapp', {}),
    true,
  );
  assert.equal(attendance.response_delay_seconds, 90);
  const jobs = captureReplyJobs(env);
  const network = mockNetwork();
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  try {
    const messages = ['Olá', 'Quero orçamento', 'Para o dia 20'];
    for (const [index, message] of messages.entries()) {
      const result = await inbound(env, user.id, 'fragmento-' + index, message);
      assert.equal(result.acked, true);
      now += 1000;
    }
    assert.equal(jobs[0].delay, 0);
    assert.ok(jobs[1].delay >= 15 && jobs[1].delay <= 30);
    assert.ok(jobs[2].delay >= 15 && jobs[2].delay <= 30);
    assert.equal(network.calls.length, 0);
    assert.equal((await queueJob(env, jobs[0].job)).acked, true);
    assert.equal((await queueJob(env, jobs[1].job)).acked, true);
    assert.equal(network.calls.length, 0);
    assert.equal((await queueJob(env, jobs[2].job)).retried, true);
    now += jobs[2].delay * 1000;
    assert.equal((await queueJob(env, jobs[2].job)).acked, true);
    assert.equal((await queueJob(env, jobs[2].job)).acked, true);

    const model = network.calls.filter(({ url }) => url.includes('anthropic'));
    assert.equal(model.length, 1);
    assert.equal(model[0].body.messages.at(-1).content, messages.join('\n\n'));
    assert.equal(network.calls.filter(({ body }) => body?.type === 'text').length, 1);
    const usage = await db
      .prepare("SELECT request_id,status,amount FROM plan_usage WHERE metric='responses'")
      .first<any>();
    assert.deepEqual(
      { ...usage },
      {
        request_id: 'reply:' + jobs[2].job.conversationId + ':' + jobs[2].job.triggerMessageId,
        status: 'completed',
        amount: 1,
      },
    );
    assert.equal(
      await db
        .prepare("SELECT COUNT(*) AS n FROM messages WHERE direction='in' AND status='answered'")
        .first('n'),
      3,
    );
    assert.equal(
      await db
        .prepare('SELECT reply_scheduled_for FROM conversations')
        .first('reply_scheduled_for'),
      null,
    );
  } finally {
    Date.now = originalNow;
    network.restore();
  }
});

test('Pausa humana durante a espera cancela a janela mesmo após reativar a conversa', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  await setLinkedRuleBehavior(env, user.cookie, 'whatsapp', {});
  const jobs = captureReplyJobs(env);
  const network = mockNetwork();
  try {
    await inbound(env, user.id, 'durante-a-espera');
    const { job } = jobs[0];
    const pausePath = '/api/channels/whatsapp/conversations/' + job.conversationId + '/pause';
    assert.equal((await api(env, pausePath, user.cookie, { paused: true })).status, 200);
    assert.equal((await api(env, pausePath, user.cookie, { paused: false })).status, 200);
    assert.equal((await queueJob(env, job)).acked, true);
    assert.equal(network.calls.length, 0);
    assert.equal(
      await db
        .prepare("SELECT status FROM messages WHERE external_message_id='durante-a-espera'")
        .first('status'),
      'answered',
    );
    assert.equal(
      await db.prepare("SELECT COUNT(*) AS n FROM plan_usage WHERE metric='responses'").first('n'),
      0,
    );
  } finally {
    network.restore();
  }
});

test('Transferência só pausa após o envio e a reativação limpa motivo e data', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  await ready(db, user.id);
  const created = await api(env, '/api/rules', user.cookie, {
    ...handoffRule,
    name: 'Equipe',
    behavior: immediate,
    steps: { ...handoffRule.steps, whatsapp_phone: '(11) 98765-4321' },
  });
  assert.equal(created.status, 201);
  const { rule } = (await created.json()) as any;
  assert.equal(rule.steps.whatsapp_phone, '11987654321');
  assert.equal(
    (await setChannelConfig(env, user.cookie, 'whatsapp', { rule_id: rule.id })).status,
    200,
  );
  assert.equal((await operate(env, user.cookie)).status, 200);
  const early = mockNetwork((body, call) => {
    if (call === 1) return claudeToolUse('transferir_para_equipe', { reason: 'Pediu proposta' });
    assert.equal(lastToolResult(body)?.ok, false);
    assert.equal(lastToolResult(body)?.error, 'not_qualified');
    return claudeText('Qual é sua meta principal?');
  });
  try {
    assert.equal((await inbound(env, user.id, 'handoff-early')).acked, true);
    assert.equal(await db.prepare('SELECT ai_paused FROM conversations').first('ai_paused'), 0);
    assert.doesNotMatch(
      early.calls.find(({ body }) => body?.type === 'text')!.body.text.body,
      /wa\.me|Vou encaminhar/,
    );
  } finally {
    early.restore();
  }

  const transition = 'Você pode seguir com nossa equipe.';
  const network = mockNetwork((body, call) => {
    if (call === 1)
      return withQualificationEvidence(
        body,
        claudeToolUse('transferir_para_equipe', { reason: 'Pediu proposta' }),
        ['Quero reduzir o tempo de atendimento'],
      );
    assert.equal(lastToolResult(body)?.ok, true);
    return claudeText(transition);
  });
  try {
    assert.equal(
      (await inbound(env, user.id, undefined, 'Quero reduzir o tempo de atendimento')).acked,
      true,
    );
    const conversation = await db
      .prepare('SELECT id,ai_paused,handoff_reason,handoff_at FROM conversations')
      .first<any>();
    assert.equal(conversation.ai_paused, 1);
    assert.equal(conversation.handoff_reason, 'Pediu proposta');
    assert.ok(Number.isFinite(Date.parse(conversation.handoff_at)));
    const expected =
      transition +
      '\n\nEnvie uma mensagem pelo WhatsApp para continuar o atendimento: https://wa.me/5511987654321';
    assert.equal(
      await db
        .prepare("SELECT body FROM messages WHERE direction='out' ORDER BY id DESC LIMIT 1")
        .first('body'),
      expected,
    );
    assert.equal(network.calls.find(({ body }) => body?.type === 'text')?.body.text.body, expected);

    const sync = await api(
      env,
      '/api/channels/whatsapp/conversations/sync?active_conversation_id=' + conversation.id,
      user.cookie,
    );
    assert.equal(((await sync.json()) as any).active_handoff_reason, 'Pediu proposta');
    const resumed = await api(
      env,
      '/api/channels/whatsapp/conversations/' + conversation.id + '/pause',
      user.cookie,
      { paused: false },
    );
    assert.deepEqual(await resumed.json(), {
      success: true,
      ai_paused: false,
      handoff_reason: null,
      handoff_at: null,
    });
    const state = await db
      .prepare('SELECT ai_paused,handoff_reason,handoff_at FROM conversations')
      .first();
    assert.deepEqual({ ...state }, { ai_paused: 0, handoff_reason: null, handoff_at: null });
  } finally {
    network.restore();
  }
});

test('Reentrega de texto dividido retoma a parte pendente e completa a transferência uma vez', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  await ready(db, user.id);
  const ruleId = await seedRule(
    env.DB,
    user.id,
    {
      ...handoffRule,
      behavior: { ...immediate, split_messages: true },
    },
    'parcelado',
  );
  assert.equal(
    (await setChannelConfig(env, user.cookie, 'whatsapp', { rule_id: ruleId })).status,
    200,
  );
  assert.equal((await operate(env, user.cookie)).status, 200);
  const original = globalThis.fetch;
  const sendAttempts: string[] = [];
  let modelCalls = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('anthropic')) {
      modelCalls++;
      return Response.json(
        withQualificationEvidence(
          JSON.parse(String(init?.body)),
          claudeToolUse(
            'transferir_para_equipe',
            { reason: 'Pediu equipe' },
            { text: 'Parte 1\n\nParte 2\n\nParte 3\n\nParte 4', stopReason: 'end_turn' },
          ),
          ['Quero organizar o fluxo de vendas'],
        ),
      );
    }
    assert.ok(url.endsWith('/messages'));
    const { text } = JSON.parse(String(init?.body));
    sendAttempts.push(text.body);
    if (sendAttempts.length === 2) return new Response('', { status: 429 });
    return Response.json({ messages: [{ id: 'sent-' + sendAttempts.length }] });
  };
  try {
    const job = {
      phoneNumberId: 'phone-' + user.id,
      from: '5511999999999',
      channel: 'whatsapp' as const,
      waMessageId: 'dividido',
      type: 'text',
      text: 'Quero organizar o fluxo de vendas',
    };
    assert.equal((await queueJob(env, job)).retried, true);
    assert.equal(await db.prepare('SELECT ai_paused FROM conversations').first('ai_paused'), 0);
    assert.equal((await queueJob(env, job, 2)).acked, true);
    assert.equal((await queueJob(env, job, 3)).acked, true);
    assert.equal(modelCalls, 1);
    assert.deepEqual(sendAttempts, ['Parte 1', 'Parte 2', 'Parte 2', 'Parte 3\n\nParte 4']);
    const history = await db
      .prepare("SELECT body FROM messages WHERE direction='out' ORDER BY id")
      .all();
    assert.deepEqual(
      history.results.map((row: any) => row.body),
      ['Parte 1', 'Parte 2', 'Parte 3\n\nParte 4'],
    );
    assert.equal(
      await db.prepare('SELECT handoff_reason FROM conversations').first('handoff_reason'),
      'Pediu equipe',
    );
    assert.equal(
      await db
        .prepare(
          "SELECT COUNT(*) AS n FROM plan_usage WHERE metric='responses' AND status='completed'",
        )
        .first('n'),
      1,
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('Funis validam playbook e links e protegem vínculos entre negócios', async () => {
  const { db, env } = setup();
  const owner = await account(env, { modules: { agenda: false } });
  const other = await account(env, { vertical: 'consultive' });
  const channel = '/api/channels/whatsapp/config';
  const create = (definition: object, cookie = owner.cookie) =>
    api(env, '/api/rules', cookie, { ...definition, name: 'Atendimento' });
  assert.equal(
    (await api(env, channel, owner.cookie, { response_delay_seconds: 180.5 }, 'PATCH')).status,
    400,
  );
  assert.equal(
    (await api(env, channel, owner.cookie, { objective: 'schedule' }, 'PATCH')).status,
    400,
  );
  for (const definition of [
    { steps: { products: [] } },
    {
      steps: { conversion_offers: [{ name: 'Kit', url: 'https://example.test/kit' }] },
    },
    { steps: { service_ids: ['avaliacao'], price: 'R$ 100' } },
    { steps: { invite_text: 'Cortesia' } },
    { steps: { service_ids: [] } },
    {
      steps: { attendance_mode: 'local_agenda', qualification_questions: ['Pergunta'] },
    },
    {
      steps: {
        attendance_mode: 'chat',
        qualification_questions: Array(11).fill('Pergunta'),
      },
    },
    {
      steps: {
        ...handoffRule.steps,
        faq_items: [{ question: 'Prazo', answer: '' }],
      },
    },
  ])
    assert.equal((await create(definition)).status, 400);
  const profileConfigs = async () =>
    ((await (await api(env, '/api/attendance/profiles', owner.cookie)).json()) as any).profiles;
  const previousProfileConfigs = await profileConfigs();
  assert.equal((await create({ ...handoffRule, channel: 'whatsapp' })).status, 400);
  assert.equal(
    (await create({ ...handoffRule, behavior: { response_delay_seconds: 180.5 } })).status,
    400,
  );
  assert.equal((await create({ ...handoffRule, behavior: { voice_replies: 'true' } })).status, 400);
  const response = await create({
    ...handoffRule,
    steps: { ...handoffRule.steps, faq_items: [{ question: ' Prazo? ', answer: ' Dois dias. ' }] },
    behavior: { response_delay_seconds: 180, message_style: ' Mensagens breves. ' },
  });
  assert.equal(response.status, 201);
  const { rule } = (await response.json()) as any;
  assert.deepEqual(rule.channels, []);
  assert.deepEqual(await profileConfigs(), previousProfileConfigs);
  assert.deepEqual(rule.steps.faq_items, [{ question: 'Prazo?', answer: 'Dois dias.' }]);
  const path = '/api/rules/' + rule.id;
  await assertNotFoundWithoutChanges(db, () => api(env, path, other.cookie), 'GET ' + path);
  await assertNotFoundWithoutChanges(
    db,
    () =>
      api(
        env,
        '/api/attendance/profiles/default/rule',
        other.cookie,
        { ruleId: rule.id, allowCatalogActions: false, expectedRevision: 1 },
        'PUT',
      ),
    'PUT /api/attendance/profiles/default/rule',
  );
  assert.equal(
    (await setChannelConfig(env, owner.cookie, 'whatsapp', { rule_id: rule.id })).status,
    200,
  );
  const profilesAfter = (await profileConfigs()) as any[];
  assert.equal(profilesAfter.find((p) => p.isDefault)?.ruleId, rule.id);
  const fetched = (await (await api(env, path, owner.cookie)).json()) as any;
  assert.deepEqual(fetched.rule.behavior, {
    response_delay_seconds: 180,
    message_style: 'Mensagens breves.',
  });
  assert.equal(
    (await api(env, path, owner.cookie, { active: false, updated_at: rule.updated_at }, 'PATCH'))
      .status,
    400,
  );
  const review = await api(env, path, owner.cookie, { updated_at: rule.updated_at }, 'DELETE');
  assert.equal(review.status, 409);
  const confirmation = (await review.json()) as any;
  assert.equal(confirmation.code, 'RULE_DELETE_CONFIRMATION');
  assert.equal(
    (
      await api(
        env,
        path,
        owner.cookie,
        { updated_at: rule.updated_at, confirmation: confirmation.confirmation },
        'DELETE',
      )
    ).status,
    200,
  );
  const profilesAfterDelete = (await profileConfigs()) as any[];
  assert.equal(profilesAfterDelete.find((p) => p.isDefault)?.ruleId, null);
  assert.equal(
    (await api(env, '/api/business/config', owner.cookie, { faq_items: [] }, 'PATCH')).status,
    400,
  );
});

test('Simulação escolhe funil do negócio sem vínculo nem prontidão', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  const other = await account(env, { vertical: 'consultive' });
  const id = await seedRule(
    env.DB,
    user.id,
    {
      ...handoffRule,
      behavior: { custom_instructions: 'FUNIL_ESCOLHIDO' },
    },
    'sem-vinculo',
  );
  await db
    .prepare('UPDATE tenants SET business_profile=?2 WHERE id=?1')
    .bind(user.id, JSON.stringify({ business_name: 'Teste' }))
    .run();
  await db
    .prepare('UPDATE agenda_config SET agenda_ready_at=NULL WHERE tenant_id=?1')
    .bind(user.id)
    .run();
  const network = mockNetwork();
  try {
    const payload = {
      message: 'Olá',
      ruleId: id,
      channel: 'instagram',
      requestId: crypto.randomUUID(),
    };
    assert.equal((await api(env, '/api/attendance/simulation', user.cookie, payload)).status, 200);
    assert.match(JSON.stringify(network.calls[0].body), /FUNIL_ESCOLHIDO/);
    await assertNotFoundWithoutChanges(
      db,
      () =>
        api(env, '/api/attendance/simulation', other.cookie, {
          ...payload,
          requestId: crypto.randomUUID(),
        }),
      'POST /api/attendance/simulation',
    );
    assert.equal(
      (
        await api(env, '/api/attendance/simulation', user.cookie, {
          ...payload,
          ruleId: 'naoexiste',
          requestId: crypto.randomUUID(),
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await api(env, '/api/attendance/simulation', user.cookie, {
          ...payload,
          ruleId: null,
          requestId: crypto.randomUUID(),
        })
      ).status,
      400,
    );
  } finally {
    network.restore();
  }
});

test('Excluir regra compartilhado confirma e pausa ambos os canais', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  await ready(db, user.id, false);
  const created = await api(env, '/api/rules', user.cookie, {
    ...handoffRule,
    name: 'Compartilhado',
  });
  const { rule } = (await created.json()) as any;
  for (const channel of ['whatsapp', 'instagram'])
    assert.equal(
      (await setChannelConfig(env, user.cookie, channel, { rule_id: rule.id })).status,
      200,
    );
  const igDelete = db.sqlite
    .prepare(
      `INSERT INTO channel_accounts(tenant_id,channel,external_account_id,status,access_token_enc)
       VALUES(?,'instagram','instagram-delete','connected','mock')`,
    )
    .run(user.id);
  db.sqlite
    .prepare(
      "INSERT OR IGNORE INTO attendance_bindings(tenant_id,channel_account_id,attendance_id) VALUES(?,?,'default')",
    )
    .run(user.id, Number(igDelete.lastInsertRowid));
  assert.equal((await operate(env, user.cookie)).status, 200);
  assert.equal((await operate(env, user.cookie, true, 'instagram')).status, 200);
  const path = '/api/rules/' + rule.id;
  const remove = (confirmation?: string) =>
    api(
      env,
      path,
      user.cookie,
      { updated_at: rule.updated_at, ...(confirmation ? { confirmation } : {}) },
      'DELETE',
    );
  const review = (await (await remove()).json()) as any;
  assert.equal(review.code, 'RULE_DELETE_CONFIRMATION');
  assert.deepEqual(
    review.channels.map((item: any) => item.channel),
    ['whatsapp', 'instagram'],
  );
  await db
    .prepare(
      "UPDATE channel_accounts SET ai_version=ai_version+1 WHERE tenant_id=?1 AND channel='whatsapp'",
    )
    .bind(user.id)
    .run();
  const outdated = await remove(review.confirmation);
  assert.equal(outdated.status, 409);
  const fresh = (await outdated.json()) as any;
  assert.equal((await remove(fresh.confirmation)).status, 200);
  const { access } = (await (await api(env, '/api/onboarding', user.cookie)).json()) as any;
  for (const channel of ['whatsapp', 'instagram']) {
    assert.equal(access.channels[channel].enabled, false);
    assert.equal(access.channels[channel].rule, null);
  }
  assert.equal((await api(env, path, user.cookie)).status, 404);
});

test('Editar funil compartilhado exige confirmação atual e pausa somente quando perde prontidão', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  await ready(db, user.id, false);
  const create = await api(env, '/api/rules', user.cookie, { ...handoffRule, name: 'Equipe' });
  const { rule } = (await create.json()) as any;
  const path = '/api/rules/' + rule.id;
  for (const channel of ['whatsapp', 'instagram']) {
    assert.equal(
      (await setChannelConfig(env, user.cookie, channel, { rule_id: rule.id })).status,
      200,
    );
  }
  const igTest = db.sqlite
    .prepare(
      `INSERT INTO channel_accounts(tenant_id,channel,external_account_id,status,access_token_enc)
       VALUES(?,'instagram','instagram-test','connected','mock-instagram')`,
    )
    .run(user.id);
  const igTestId = Number(igTest.lastInsertRowid);
  db.sqlite
    .prepare(
      "INSERT OR IGNORE INTO attendance_bindings(tenant_id,channel_account_id,attendance_id) VALUES(?,?,'default')",
    )
    .run(user.id, igTestId);
  assert.equal((await operate(env, user.cookie)).status, 200);
  const review = await api(env, activationPath + '?channelAccountId=' + igTestId, user.cookie);
  assert.equal(review.status, 200);
  const reviewId = ((await review.json()) as any).review.id;

  const edit = (payload: object) => api(env, path, user.cookie, payload, 'PATCH');
  const nameChange = { updated_at: rule.updated_at, name: 'Equipe atualizada' };
  const preview = await edit(nameChange);
  assert.equal(preview.status, 409);
  const first = (await preview.json()) as any;
  assert.deepEqual(
    first.impact.map(({ channel, pauses }: any) => ({ channel, pauses })),
    [{ channel: 'whatsapp', pauses: false }],
  );
  const saved = await edit({ ...nameChange, confirmation: first.confirmation });
  assert.equal(saved.status, 200);
  const current = ((await saved.json()) as any).rule;
  assert.equal(
    (
      await api(env, activationPath, user.cookie, {
        channelAccountId: igTestId,
        enabled: true,
        expectedConnectionVersion: 0,
        expectedAiVersion: 0,
        reviewId,
      })
    ).status,
    409,
  );
  assert.equal((await operate(env, user.cookie, true, 'instagram')).status, 200);

  const behavior = { updated_at: current.updated_at, behavior: { tone: 'sofisticado' } };
  const behaviorPreview = await edit(behavior);
  assert.equal(behaviorPreview.status, 409);
  const behaviorReview = (await behaviorPreview.json()) as any;
  assert.deepEqual(
    behaviorReview.impact.map(({ channel, pauses }: any) => ({ channel, pauses })),
    [
      { channel: 'whatsapp', pauses: false },
      { channel: 'instagram', pauses: false },
    ],
  );
  const behaviorSave = await edit({ ...behavior, confirmation: behaviorReview.confirmation });
  assert.equal(behaviorSave.status, 200);
  const edited = ((await behaviorSave.json()) as any).rule;
  assert.deepEqual(edited.behavior, behavior.behavior);
  assert.notEqual(edited.updated_at, current.updated_at);

  await db
    .prepare('UPDATE agenda_config SET agenda_ready_at=NULL WHERE tenant_id=?1')
    .bind(user.id)
    .run();
  const person = db.sqlite.prepare('SELECT id FROM business_people WHERE tenant_id=?').get(user.id);
  const schedule = {
    updated_at: edited.updated_at,
    steps: {
      ...handoffRule.steps,
      attendance_mode: 'local_agenda_with_room_link',
      service_id: 'avaliacao',
      professional_ids: [person?.id],
      scheduling_policy: 'customer_preference',
      room_link: 'https://example.test/meeting',
    },
  };
  const updated = await edit(schedule);
  assert.equal(updated.status, 409);
  const next = (await updated.json()) as any;
  assert.deepEqual(
    next.impact.map(({ channel, pauses }: any) => ({ channel, pauses })),
    [
      { channel: 'whatsapp', pauses: true },
      { channel: 'instagram', pauses: true },
    ],
  );
  assert.equal((await edit({ ...schedule, confirmation: first.confirmation })).status, 409);
  assert.equal((await edit({ ...schedule, confirmation: next.confirmation })).status, 200);
  assert.equal((await edit({ ...schedule, confirmation: next.confirmation })).status, 409);
  const { access } = (await (await api(env, '/api/onboarding', user.cookie)).json()) as any;
  for (const channel of ['whatsapp', 'instagram']) {
    assert.equal(access.channels[channel].enabled, false);
    assert.deepEqual(access.channels[channel].blockers, ['agenda']);
  }
});

test('Resposta em fila é regenerada quando a versão da regra muda durante a geração', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  await ready(db, user.id);
  const created = await api(env, '/api/rules', user.cookie, {
    ...handoffRule,
    name: 'Qualificação',
    behavior: { response_delay_seconds: 15, custom_instructions: 'MARCADOR_ANTIGO' },
  });
  const { rule } = (await created.json()) as any;
  assert.equal(
    (await setChannelConfig(env, user.cookie, 'whatsapp', { rule_id: rule.id })).status,
    200,
  );
  assert.equal((await operate(env, user.cookie)).status, 200);
  const jobs = captureReplyJobs(env);
  await inbound(env, user.id, 'funil-trocado-na-fila');
  assert.equal(jobs.length, 1);
  const { job } = jobs[0];
  await db
    .prepare('UPDATE conversations SET reply_scheduled_for=0 WHERE id=?1')
    .bind(job.conversationId)
    .run();

  const previousFetch = globalThis.fetch;
  const sent: string[] = [];
  let drafted = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const request = JSON.parse(String(init?.body));
    if (url.includes('anthropic')) {
      if (++drafted === 1) {
        assert.match(JSON.stringify(request), /Qual é sua meta/);
        assert.match(JSON.stringify(request), /MARCADOR_ANTIGO/);
        const change = {
          updated_at: rule.updated_at,
          behavior: { ...rule.behavior, custom_instructions: 'MARCADOR_NOVO' },
        };
        const path = '/api/rules/' + rule.id;
        const first = await api(env, path, user.cookie, change, 'PATCH');
        assert.equal(first.status, 409);
        const { confirmation } = (await first.json()) as any;
        assert.equal(
          (await api(env, path, user.cookie, { ...change, confirmation }, 'PATCH')).status,
          200,
        );
        return Response.json({
          content: [{ type: 'text', text: 'Resposta antiga.' }],
          stop_reason: 'end_turn',
        });
      }
      assert.match(JSON.stringify(request), /MARCADOR_NOVO/);
      assert.doesNotMatch(JSON.stringify(request), /MARCADOR_ANTIGO/);
      return Response.json({
        content: [{ type: 'text', text: 'O prazo é de dois dias.' }],
        stop_reason: 'end_turn',
      });
    }
    assert.match(url, /\/messages$/);
    sent.push(request.text.body);
    return Response.json({ messages: [{ id: 'versao-atual' }] });
  };
  try {
    assert.equal((await queueJob(env, job)).retried, true);
    assert.deepEqual(sent, []);
    assert.equal((await queueJob(env, job, 2)).acked, true);
    assert.deepEqual(sent, ['Qual é sua meta?']);
    assert.equal(drafted, 2);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('Fila usa os closers e a duração da reunião, envia sala só após reservar e mantém idempotência', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  await ready(db, user.id);
  const professionalId = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<number>('id');
  seedCatalogFixture(db.sqlite, user.id, [
    ...catalog,
    {
      id: 'estrategia',
      kind: 'service',
      page: 'services',
      modality: 'online',
      name: 'Sessão de estratégia',
      duration: '45 min',
      pricing: 'free',
    },
  ]);
  const roomLink = 'https://example.test/closer';
  const create = (
    serviceId: string | null = 'estrategia',
    professionalIds: number[] = [professionalId!],
  ) =>
    api(env, '/api/rules', user.cookie, {
      name: 'Reunião com sala',
      behavior: immediate,
      steps: {
        qualification_questions: ['Qual é o objetivo?'],
        attendance_mode: 'local_agenda_with_room_link',
        service_id: serviceId,
        professional_ids: professionalIds,
        scheduling_policy: 'customer_preference',
        room_link: roomLink,
      },
    });
  assert.equal((await create(null)).status, 400);
  assert.equal((await create('inexistente')).status, 404);
  assert.equal((await create('estrategia', [])).status, 400);
  const { rule } = (await (await create()).json()) as any;
  assert.equal(
    (await setChannelConfig(env, user.cookie, 'whatsapp', { rule_id: rule.id })).status,
    200,
  );
  assert.equal((await operate(env, user.cookie)).status, 200);
  const offerMock = (): MockClaudeReply => (body, call) => {
    if (call === 1)
      return withQualificationEvidence(
        body,
        claudeToolUse('oferecer_horario_reuniao', {
          preferred_at: '2030-01-02 11:00',
        }),
        ['Quero automatizar a agenda'],
      );
    return claudeText(String(lastToolResult(body)?.message ?? 'Horário disponível.'));
  };
  const bookingMock =
    (qualified = true): MockClaudeReply =>
    (body, call) => {
      if (call === 1) {
        return claudeToolUse('agendar_horario', {
          professional_id: 999,
          customer_name: 'Contato',
          service_name: 'Serviço errado',
          scheduled_at: '2030-01-02 11:00',
          qualified,
        });
      }
      const res = lastToolResult(body);
      return claudeText(
        res?.ok ? String(res.message) : String(res?.message ?? 'Vamos continuar a qualificação.'),
      );
    };

  const early = mockNetwork(bookingMock(false));
  try {
    await inbound(env, user.id, 'closer-sem-qualificacao');
    assert.equal(db.sqlite.prepare('SELECT count(*) AS total FROM appointments').get()?.total, 0);
    assert.doesNotMatch(
      early.calls.find((call) => call.body?.type === 'text')!.body.text.body,
      /example.test|reservado!/,
    );
  } finally {
    early.restore();
  }

  const offered = mockNetwork(offerMock());
  try {
    await inbound(env, user.id, 'closer-oferta', 'Quero automatizar a agenda');
    assert.match(
      offered.calls.find((call) => call.body?.type === 'text')!.body.text.body,
      /02\/01\/2030 às 11:00/,
    );
    assert.doesNotMatch(
      offered.calls.find((call) => call.body?.type === 'text')!.body.text.body,
      /example.test/,
    );
  } finally {
    offered.restore();
  }

  const first = mockNetwork(bookingMock(true));
  try {
    await inbound(env, user.id, 'closer-reserva');
    await inbound(env, user.id, 'closer-reserva');
    const appointments = db.sqlite
      .prepare(
        'SELECT service_id,service_name,professional_id,duration FROM appointments WHERE tenant_id=?',
      )
      .all(user.id);
    assert.deepEqual(
      appointments.map((row) => ({ ...row })),
      [
        {
          service_id: 'estrategia',
          service_name: 'Sessão de estratégia',
          professional_id: professionalId,
          duration: '45 min',
        },
      ],
    );
    assert.equal(first.calls.filter((call) => call.body?.type === 'text').length, 1);
    assert.match(
      first.calls.find((call) => call.body?.type === 'text')!.body.text.body,
      /https:\/\/example.test\/closer/,
    );
    await inbound(env, user.id, 'closer-conflito');
    assert.doesNotMatch(
      first.calls.filter((call) => call.body?.type === 'text').at(-1)!.body.text.body,
      /example.test/,
    );
  } finally {
    first.restore();
  }

  const added = await api(env, '/api/professionals', user.cookie, {
    name: 'Outra profissional',
    workingDays: [0, 1, 2, 3, 4, 5, 6],
  });
  assert.equal(added.status, 200);
  const { id: otherId } = (await added.json()) as { id: number };
  const multi = await create('estrategia', [professionalId!, otherId]);
  assert.equal(multi.status, 201);
  const multiId = ((await multi.json()) as any).rule.id;
  assert.equal(
    (await setChannelConfig(env, user.cookie, 'whatsapp', { rule_id: multiId })).status,
    200,
  );
  assert.equal((await operate(env, user.cookie)).status, 200);
  const access = await loadCommercialAccess(
    env.DB,
    (await getTenantById(env.DB, user.id))!,
    'whatsapp',
  );
  assert.equal(access.rule?.id, multiId);
  assert.deepEqual(access.blockers, []);
  assert.equal(access.can_operate, true);
  const secondOffer = mockNetwork(offerMock());
  try {
    assert.equal(
      (await inbound(env, user.id, 'closer-multi-oferta', 'Quero automatizar a agenda')).acked,
      true,
    );
    assert.match(
      secondOffer.calls.find((call) => call.body?.type === 'text')!.body.text.body,
      /Outra profissional/,
    );
  } finally {
    secondOffer.restore();
  }
  const available = mockNetwork(bookingMock(true));
  try {
    assert.equal((await inbound(env, user.id, 'closer-multi-reserva')).acked, true);
    assert.match(
      available.calls.find((call) => call.body?.type === 'text')!.body.text.body,
      /example.test\/closer/,
    );
    assert.equal(
      db.sqlite
        .prepare('SELECT count(*) AS total FROM appointments WHERE professional_id=?')
        .get(otherId)?.total,
      1,
    );
  } finally {
    available.restore();
  }
});

test('Reunião oferece o próximo horário dos closers selecionados e respeita três horas após o aceite', async (t) => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  await ready(db, user.id);
  const other = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<number>('id');
  const add = async (name: string) => {
    const response = await api(env, '/api/professionals', user.cookie, {
      name,
      workingDays: [0, 1, 2, 3, 4, 5, 6],
    });
    assert.equal(response.status, 200);
    return ((await response.json()) as { id: number }).id;
  };
  const first = await add('Closer A');
  const second = await add('Closer B');
  seedCatalogFixture(db.sqlite, user.id, [
    ...catalog,
    {
      id: 'reuniao',
      kind: 'service',
      page: 'services',
      modality: 'online',
      name: 'Reunião de estratégia',
      duration: '30 min',
      pricing: 'free',
    },
  ]);
  const create = (
    scheduling_policy: 'earliest_available' | 'customer_preference',
    professional_ids = [first, second],
  ) =>
    api(env, '/api/rules', user.cookie, {
      name: 'Reunião',
      behavior: immediate,
      steps: {
        qualification_questions: ['Qual é o objetivo?'],
        attendance_mode: 'local_agenda_with_room_link',
        service_id: 'reuniao',
        professional_ids,
        scheduling_policy,
        room_link: 'https://example.test/sala',
      },
    });
  assert.equal((await create('earliest_available', [first, 999999])).status, 404);
  const proactive = await create('earliest_available');
  assert.equal(proactive.status, 201);
  const preferred = await create('customer_preference');
  assert.equal(preferred.status, 201);
  const proactiveFunnel = ((await proactive.json()) as any).rule;
  assert.deepEqual(proactiveFunnel.steps.professional_ids, [first, second]);
  assert.equal(
    (await setChannelConfig(env, user.cookie, 'whatsapp', { rule_id: proactiveFunnel.id })).status,
    200,
  );
  assert.equal((await operate(env, user.cookie)).status, 200);
  const block = (id: number, start: string, end: string) =>
    db
      .prepare(`INSERT INTO appointment_blocks(tenant_id,professional_id,starts_at,ends_at)
    VALUES (?1,?2,?3,?4)`)
      .bind(user.id, id, start, end)
      .run();
  await block(first, '2030-01-02 10:30', '2030-01-02 12:00');
  await block(second, '2030-01-02 11:00', '2030-01-02 11:30');

  const now = Date.parse('2030-01-02T11:00:00Z');
  const clock = t.mock.method(Date, 'now', () => now);
  const send = async (
    messageId: string,
    userText: string,
    reply: MockClaudeReply,
    timestamp = now,
  ) => {
    const network = mockNetwork(reply);
    try {
      assert.equal(
        (
          await queueJob(env, {
            phoneNumberId: 'phone-' + user.id,
            from: '5511999999999',
            channel: 'whatsapp' as const,
            waMessageId: messageId,
            timestamp: timestamp / 1000,
            type: 'text',
            text: userText,
          })
        ).acked,
        true,
      );
      return network.calls.find((call) => call.body?.type === 'text')!.body.text.body as string;
    } finally {
      network.restore();
    }
  };
  const callToolAndEcho =
    (tool: string, input: Record<string, unknown>, evidence?: string): MockClaudeReply =>
    (body, call) => {
      if (call !== 1) return claudeText(String(lastToolResult(body)?.message ?? 'Ok.'));
      const response = claudeToolUse(tool, input);
      return evidence ? withQualificationEvidence(body, response, [evidence]) : response;
    };
  try {
    const early = await send(
      'reuniao-antes',
      'Como funciona?',
      callToolAndEcho('oferecer_horario_reuniao', { qualified: false }),
    );
    assert.doesNotMatch(early, /Posso marcar a reunião/);
    const waiting = await send(
      'reuniao-sem-aceite',
      'Quero melhorar o atendimento.',
      callToolAndEcho('oferecer_horario_reuniao', {}, 'Quero melhorar o atendimento'),
    );
    assert.match(waiting, /prosseguir para a reunião/);
    const invitation = await send(
      'reuniao-aceite',
      'Sim, quero prosseguir para a reunião.',
      callToolAndEcho('oferecer_horario_reuniao', { qualified: true, agreed: true }),
    );
    assert.match(invitation, /02\/01\/2030 às 11:30 com Closer B/);
    assert.doesNotMatch(invitation, /example.test/);
    assert.equal(db.sqlite.prepare('SELECT count(*) AS total FROM appointments').get()?.total, 0);
    const confirmation = await send(
      'reuniao-confirmacao',
      'Confirmo 11h30.',
      callToolAndEcho('agendar_horario', {
        customer_name: 'Contato',
        scheduled_at: '2030-01-02 11:30',
        professional_id: other,
        qualified: true,
      }),
    );
    assert.match(confirmation, /11:30 · com Closer B/);
    assert.match(confirmation, /https:\/\/example\.test\/sala/);
    assert.deepEqual(
      { ...db.sqlite.prepare('SELECT professional_id,scheduled_at FROM appointments').get() },
      { professional_id: second, scheduled_at: '2030-01-02 11:30' },
    );
    const another = await send(
      'reuniao-nova',
      'E se eu quiser outra reunião?',
      callToolAndEcho('oferecer_horario_reuniao', { qualified: true }),
    );
    assert.match(another, /prosseguir para a reunião/);
  } finally {
    clock.mock.restore();
  }

  assert.equal(
    (
      await setChannelConfig(env, user.cookie, 'whatsapp', {
        rule_id: ((await preferred.json()) as any).rule.id,
      })
    ).status,
    200,
  );
  assert.equal((await operate(env, user.cookie)).status, 200);
  const alternative = await send(
    'reuniao-preferencia',
    'Quero melhorar o atendimento. Prefiro 2 de janeiro de 2030 às 11h30.',
    callToolAndEcho(
      'oferecer_horario_reuniao',
      {
        qualified: true,
        preferred_at: '2030-01-02 11:30',
      },
      'Quero melhorar o atendimento',
    ),
    Date.now(),
  );
  assert.match(alternative, /02\/01\/2030 às 12:00/);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS total FROM appointments').get()?.total, 1);
});

test('Áudio recebido com IA pausada fica transcrito e disponível para o atendente', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id, false);
  const jobs = captureReplyJobs(env);
  const stored = new Map<string, ArrayBuffer>();
  env.MEDIA_BUCKET = {
    put: async (key: string, bytes: ArrayBuffer) => {
      stored.set(key, bytes);
    },
  } as unknown as R2Bucket;
  env.AI = { run: async () => ({ text: 'Preciso de uma proposta.' }) } as unknown as Ai;
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/audio-pausado'))
      return Response.json({ url: 'https://lookaside.fbsbx.com/test.wav', mime_type: 'audio/wav' });
    assert.equal(url, 'https://lookaside.fbsbx.com/test.wav');
    return new Response(wavFixture());
  };
  try {
    const job = {
      phoneNumberId: 'phone-' + user.id,
      from: '5511999999999',
      channel: 'whatsapp' as const,
      waMessageId: 'audio-pausado',
      type: 'audio',
      mediaId: 'audio-pausado',
      text: null,
    };
    assert.equal((await queueJob(env, job)).acked, true);
    assert.equal((await queueJob(env, job)).acked, true);
    assert.equal(jobs.length, 0);
    assert.equal(stored.size, 1);
    const row = await db
      .prepare('SELECT conversation_id,body,media_key,media_type,status FROM messages')
      .first<any>();
    assert.equal(row.body, '[Áudio transcrito]: Preciso de uma proposta.');
    assert.equal(row.media_type, 'audio');
    assert.equal(row.status, 'answered');
    assert.ok(stored.has(row.media_key));
    const usage = await db
      .prepare('SELECT amount,status FROM plan_usage WHERE metric=?1')
      .bind('transcription')
      .first();
    assert.deepEqual({ ...usage }, { amount: 4, status: 'completed' });
    const sync = await api(
      env,
      '/api/channels/whatsapp/conversations/sync?active_conversation_id=' + row.conversation_id,
      user.cookie,
    );
    assert.equal(((await sync.json()) as any).active_media_ready, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test('Envio sem confirmação pausa por falha técnica sem repetir o envio nem concluir transferência', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  await ready(db, user.id);
  const ruleId = await seedRule(env.DB, user.id, { ...handoffRule, behavior: immediate });
  assert.equal(
    (await setChannelConfig(env, user.cookie, 'whatsapp', { rule_id: ruleId })).status,
    200,
  );
  assert.equal((await operate(env, user.cookie)).status, 200);
  const original = globalThis.fetch;
  let sends = 0;
  globalThis.fetch = async (input) => {
    if (String(input).includes('anthropic')) {
      return Response.json(
        claudeToolUse(
          'transferir_para_equipe',
          { reason: 'Pediu proposta', qualified: true },
          {
            text: 'Vou encaminhar.',
            stopReason: 'end_turn',
          },
        ),
      );
    }
    sends++;
    return new Response('', { status: 503 });
  };
  try {
    assert.equal((await inbound(env, user.id, 'envio-incerto')).acked, true);
    assert.equal((await inbound(env, user.id, 'envio-incerto')).acked, true);
    assert.equal(sends, 1);
    const state = await db
      .prepare('SELECT ai_paused,handoff_reason,handoff_at FROM conversations')
      .first();
    assert.equal(state?.ai_paused, 1);
    assert.equal(
      state?.handoff_reason,
      'Envio sem confirmação. Revise a conversa antes de retomar a IA.',
    );
    assert.ok(state?.handoff_at);
    assert.equal(
      db.sqlite
        .prepare("SELECT count(*) AS n FROM tracking_events WHERE webhook_event='ai.handoff'")
        .get()?.n,
      0,
    );
    assert.equal(
      await db.prepare("SELECT status FROM plan_usage WHERE metric='responses'").first('status'),
      'released',
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('Rejeição de envio pausa o atendimento e só tenta o aviso antes de qualquer parte confirmada', async (t) => {
  const notice = 'Desculpe, ocorreu um problema e não consegui concluir este atendimento.';
  for (const [scenario, modelText, expectedAttempts, persisted] of [
    ['aviso rejeitado', 'Resposta gerada', ['Resposta gerada', notice], []],
    ['resposta parcial', 'Parte 1\n\nParte 2', ['Parte 1', 'Parte 2'], ['Parte 1']],
  ] as const) {
    await t.test(scenario, async (subtest) => {
      const { db, env } = setup();
      subtest.after(() => db.sqlite.close());
      const user = await account(env);
      await ready(db, user.id);
      await setLinkedRuleBehavior(env, user.cookie, 'whatsapp', {
        ...immediate,
        split_messages: true,
      });
      const attempts: string[] = [];
      subtest.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
        if (input.includes('anthropic')) return Response.json(claudeText(modelText));
        assert.ok(input.endsWith('/messages'));
        const { text } = JSON.parse(String(init?.body));
        attempts.push(text.body);
        if (text.body === 'Parte 1') return Response.json({ messages: [{ id: 'confirmed' }] });
        return new Response('', { status: 400 });
      });

      assert.equal((await inbound(env, user.id, 'envio-rejeitado')).acked, true);
      assert.equal((await inbound(env, user.id, 'envio-rejeitado')).acked, true);
      assert.deepEqual(attempts, expectedAttempts);
      assert.deepEqual(
        db.sqlite
          .prepare("SELECT body FROM messages WHERE direction='out'")
          .all()
          .map((row) => row.body),
        persisted,
      );
      const conversation = db.sqlite
        .prepare('SELECT ai_paused,handoff_reason FROM conversations')
        .get();
      assert.equal(conversation?.ai_paused, 1);
      assert.equal(conversation?.handoff_reason, 'Falha técnica no atendimento automático');
    });
  }
});

test('sub-cota da IA encerra a resposta automática e mantém o inbound disponível', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  await env.DB.prepare('UPDATE tenants SET monthly_responses_limit=0 WHERE id=?1')
    .bind(user.id)
    .run();
  const network = mockNetwork();
  try {
    const received = await inbound(env, user.id, 'workspace-limit', 'Preciso de atendimento');
    assert.deepEqual(received, { acked: true, retried: false });
    assert.equal(network.calls.length, 0);
    assert.equal(
      db.sqlite.prepare("SELECT body FROM messages WHERE direction='in'").get()?.body,
      'Preciso de atendimento',
    );
    assert.equal(db.sqlite.prepare('SELECT terminal FROM channel_reply_runs').get()?.terminal, 1);
    assert.equal(
      db.sqlite.prepare("SELECT count(*) AS total FROM plan_usage WHERE metric='responses'").get()
        ?.total,
      0,
    );
  } finally {
    network.restore();
  }
});

test('Ativação é isolada por canal e exige revisar a conta e a configuração atuais', async () => {
  const { db, env } = setup();
  const workspace = await account(env);
  await ready(db, workspace.id, false);
  await setChannelConfig(env, workspace.cookie, 'instagram', {
    rule_id: await seedRule(env.DB, workspace.id, handoffRule),
  });
  const connectInstagram = async () => {
    await db
      .prepare(`INSERT INTO channel_accounts (tenant_id,channel,external_account_id,username,access_token_enc)
    VALUES (?1,'instagram','123','conta_teste','mock') ON CONFLICT(tenant_id,channel,external_account_id) DO UPDATE SET
      status='connected',access_token_enc='mock',connection_version=connection_version+1`)
      .bind(workspace.id)
      .run();
    const row = db.sqlite
      .prepare("SELECT id FROM channel_accounts WHERE tenant_id=? AND channel='instagram'")
      .get(workspace.id) as { id: number };
    db.sqlite
      .prepare(
        "INSERT OR IGNORE INTO attendance_bindings(tenant_id,channel_account_id,attendance_id) VALUES(?,?,'default')",
      )
      .run(workspace.id, row.id);
  };
  await connectInstagram();

  const status = async () =>
    ((await (await api(env, '/api/onboarding', workspace.cookie)).json()) as any).access.channels;
  const review = async (channel: string) => {
    const conn = (await status())[channel].connection;
    const response = await api(
      env,
      activationPath + '?channelAccountId=' + conn.channelAccountId,
      workspace.cookie,
    );
    assert.equal(response.status, 200);
    return ((await response.json()) as any).review.id;
  };
  const confirm = async (channel: string, reviewId: string) => {
    const conn = (await status())[channel].connection;
    return api(env, activationPath, workspace.cookie, {
      channelAccountId: conn.channelAccountId,
      enabled: true,
      expectedConnectionVersion: conn.connectionVersion,
      expectedAiVersion: conn.aiVersion,
      reviewId,
    });
  };
  assert.equal((await status()).instagram.enabled, false);
  assert.equal((await status()).whatsapp.enabled, false);
  const firstReview = await review('whatsapp');
  await api(env, '/api/business/config', workspace.cookie, { address: 'Rua nova, 10' }, 'PATCH');
  assert.equal((await confirm('whatsapp', firstReview)).status, 409);
  const whatsappReview = await review('whatsapp');
  assert.equal((await confirm('instagram', whatsappReview)).status, 409);
  assert.equal((await confirm('whatsapp', whatsappReview)).status, 200);
  assert.equal((await status()).instagram.can_operate, false);

  const igReview = await review('instagram');
  assert.equal(
    (await api(env, '/api/channels/instagram/disconnect', workspace.cookie, {})).status,
    200,
  );
  await connectInstagram();
  assert.equal((await confirm('instagram', igReview)).status, 409);
  const reconnectReview = await review('instagram');
  assert.equal((await confirm('instagram', reconnectReview)).status, 200);
  assert.equal((await status()).whatsapp.can_operate, true);
  assert.equal((await status()).instagram.can_operate, true);

  await db
    .prepare(`INSERT INTO conversations (id,tenant_id,channel,channel_account_id,external_contact_id,reply_scheduled_for)
    SELECT channel,tenant_id,channel,id,'contato',9999999999999 FROM channel_accounts WHERE tenant_id=?1`)
    .bind(workspace.id)
    .run();
  await db
    .prepare(`INSERT INTO messages (tenant_id,channel,conversation_id,channel_account_id,direction,status)
    SELECT tenant_id,channel,id,channel_account_id,'in','received' FROM conversations WHERE tenant_id=?1`)
    .bind(workspace.id)
    .run();
  assert.equal((await operate(env, workspace.cookie, false, 'instagram')).status, 200);
  assert.equal((await confirm('instagram', reconnectReview)).status, 409);
  assert.equal(
    await db.prepare("SELECT status FROM messages WHERE channel='instagram'").first('status'),
    'answered',
  );
  assert.equal(
    await db.prepare("SELECT status FROM messages WHERE channel='whatsapp'").first('status'),
    'received',
  );
  assert.equal((await status()).whatsapp.can_operate, true);

  const professional = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(workspace.id)
    .first('id');
  assert.equal(
    (
      await api(
        env,
        '/api/professionals',
        workspace.cookie,
        { id: professional, active: false },
        'PATCH',
      )
    ).status,
    200,
  );
  assert.equal((await status()).whatsapp.enabled, true);
  assert.deepEqual((await status()).whatsapp.blockers, ['catalog_items', 'agenda']);
  assert.equal(
    (
      await api(
        env,
        '/api/professionals',
        workspace.cookie,
        { id: professional, active: true },
        'PATCH',
      )
    ).status,
    200,
  );
  assert.equal((await status()).whatsapp.can_operate, true);
  db.sqlite
    .prepare(
      "UPDATE channel_accounts SET status='disconnected' WHERE tenant_id=? AND channel='whatsapp'",
    )
    .run(workspace.id);
  connectWhatsAppFixture(db.sqlite, workspace.id, { phone: 'outro-numero', generation: 1 });
  assert.equal((await status()).whatsapp.enabled, false);
  assert.equal(
    await db.prepare("SELECT status FROM messages WHERE channel='whatsapp'").first('status'),
    'answered',
  );

  const member = await account(env);
  const wsTeamId = 'team-act-' + workspace.userId;
  await db
    .prepare('INSERT INTO account_teams(id,owner_user_id,name,slug) VALUES(?1,?2,?3,?4)')
    .bind(wsTeamId, workspace.userId, 'Equipe Ativ', 'equipe-ativ')
    .run();
  await db
    .prepare(
      "INSERT INTO team_members(id,team_id,user_id,role,all_workspaces) VALUES('tm-act',?1,?2,'member',1)",
    )
    .bind(wsTeamId, member.userId)
    .run();
  const memberToken = await createSessionToken(
    {
      userId: member.userId,
      tenantId: workspace.id,
      teamId: wsTeamId,
      email: 'member-act@test.com',
      name: 'Atendente',
      role: 'user',
    },
    env.AUTH_SECRET,
  );
  const memberHeaders = {
    cookie: `auth_session=${memberToken}`,
    'content-type': 'application/json',
  };
  assert.equal(
    (
      await worker.fetch(
        new Request(
          `https://equipe-ativ.pazo.dev${activationPath}?channel=instagram&w=${workspace.slug}`,
          { headers: memberHeaders },
        ),
        env,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await worker.fetch(
        new Request(`https://equipe-ativ.pazo.dev${activationPath}?w=${workspace.slug}`, {
          method: 'POST',
          headers: memberHeaders,
          body: JSON.stringify({ channel: 'instagram', enabled: false }),
        }),
        env,
      )
    ).status,
    403,
  );
});

test('Catálogo vincula serviços e produtos aas regras e preserva dados operacionais', async () => {
  const { db, env } = setup();
  const owner = await account(env);
  const other = await account(env);
  await ready(db, owner.id);
  const first = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(owner.id)
    .first<number>('id');
  const newPro = await api(env, '/api/professionals', owner.cookie, {
    name: 'Outra profissional',
    workingDays: [0, 1, 2, 3, 4, 5, 6],
  });
  const second = ((await newPro.json()) as any).id;
  const read = async () => {
    const response = await api(env, '/api/catalog', owner.cookie);
    assert.equal(response.status, 200);
    return response.json() as Promise<any>;
  };
  let directory = await read();
  assert.ok(directory.items[0].id);
  const write = async (data: object, id?: string, status = id ? 200 : 201) => {
    directory = await read();
    const response = await api(
      env,
      '/api/catalog' + (id ? '/' + id : ''),
      owner.cookie,
      { revision: directory.revision, ...data },
      id ? 'PATCH' : 'POST',
    );
    const result = (await response.json()) as any;
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };

  const service = {
    kind: 'service',
    page: 'services',
    modality: 'presencial',
    name: 'Limpeza',
    pricing: 'paid',
    duration: '30',
    price: '120,50',
    currency: 'USD',
    professional_ids: [first],
  };
  const advance = {
    deposit_percent: 30,
    payment_methods: ['Pix', 'Boleto'],
    payment_instructions: 'Sinal de 30% antes do atendimento.',
  };
  const item = (await write({ ...service, ...advance, category: 'Categoria legada' })).item;
  assert.equal(item.price, '120.50');
  assert.equal(item.currency, 'USD');
  assert.equal(item.modality, 'presencial');
  assert.deepEqual(item.payment_methods, advance.payment_methods);
  assert.equal(item.payment_instructions, advance.payment_instructions);
  await write({ ...service, modality: undefined }, undefined, 400);
  await write({ ...service, modality: 'invalida' }, undefined, 400);
  await write({ ...service, ...advance, payment_methods: ['inválido'] }, undefined, 400);
  await write({ ...service, ...advance, payment_instructions: 'a'.repeat(1001) }, undefined, 400);
  await write({ ...service, duration: undefined }, undefined, 400);
  await write({ ...service, duration: '1h' }, undefined, 400);
  await write({ ...service, duration: '721' }, undefined, 400);
  await write({ ...service, price: 'R$ 120' }, undefined, 400);
  await write({ ...service, price: '' }, undefined, 400);
  await write({ ...service, currency: 'CAD' }, undefined, 400);
  const secondService = (
    await write({ ...service, name: 'Revisão', duration: '45', price: '180', currency: 'BRL' })
  ).item;
  const firstFree = (await write({ ...service, ...advance, name: 'Retorno', pricing: 'free' }))
    .item;
  assert.equal(firstFree.deposit_percent, undefined);
  assert.equal(firstFree.payment_methods, undefined);
  assert.equal(firstFree.payment_instructions, undefined);
  const secondFree = (await write({ ...service, name: 'Consulta de cortesia', pricing: 'free' }))
    .item;
  const physical = {
    kind: 'physical',
    page: 'products',
    pricing: 'paid',
    name: 'Kit',
    note: 'Kit de cuidados',
    fulfillment: 'Retirada na loja',
    checkout_url: 'https://example.test/kit',
    price: '20,50',
    currency: 'USD',
  };
  const product = (await write(physical)).item;
  assert.equal(product.price, '20.50');
  assert.equal(product.currency, 'USD');
  assert.equal(product.payment_instructions, undefined);
  const gift = (
    await write({
      kind: 'digital',
      page: 'products',
      pricing: 'free',
      name: 'E-book de brinde',
      note: 'Guia rápido de cuidados',
      price: '99',
      no_checkout_url: true,
      payment_instructions: 'Enviamos o PDF por e-mail',
      fulfillment: 'Na hora, por e-mail',
    })
  ).item;
  assert.equal(gift.pricing, 'free');
  assert.equal(gift.price, undefined);
  assert.equal(gift.eligible, true);
  assert.deepEqual(gift.pending, []);
  const giftLink = (
    await write({
      kind: 'digital',
      page: 'products',
      pricing: 'free',
      name: 'Checklist grátis',
      note: 'Checklist',
      fulfillment: 'Download',
      confirm_incomplete: true,
    })
  ).item;
  assert.deepEqual(giftLink.pending, ['Link de entrega']);
  await write({ ...physical, name: 'Preço com letras', price: '20USD' }, undefined, 400);
  await write({ ...physical, name: 'Moeda inválida', currency: 'CAD' }, undefined, 400);
  const draft = {
    kind: 'digital',
    page: 'products',
    name: 'Guia',
    checkout_url: 'https://example.test/guia',
  };
  assert.match((await write(draft, undefined, 409)).error, /Confirme o salvamento/);
  assert.ok(!(await read()).items.some((row: any) => row.name === draft.name));
  const incomplete = (await write({ ...draft, confirm_incomplete: true })).item;
  assert.equal(incomplete.eligible, false);
  assert.deepEqual(incomplete.pending, [
    'Descrição',
    'Condição de pagamento',
    'Preço',
    'Como o cliente recebe o acesso',
  ]);
  await write(
    { kind: 'digital', page: 'products', name: 'Guia', checkout_url: 'javascript:void(0)' },
    incomplete.id,
    400,
  );

  const selectionPath = '/api/attendance/selection';
  const chooseOffers = async (
    vertical: 'agenda' | 'store',
    offers: object,
    cookie = owner.cookie,
  ) => {
    const current = ((await (await api(env, selectionPath, cookie)).json()) as any).selection;
    return confirmSelection((impactId) =>
      api(
        env,
        selectionPath,
        cookie,
        {
          vertical,
          updated_at: current?.updated_at ?? null,
          allow_catalog_actions: false,
          ...offers,
          impactId,
        },
        'PUT',
      ),
    );
  };
  const setVertical = (vertical: string) =>
    db.sqlite
      .prepare('UPDATE tenants SET preset_id=? WHERE id=?')
      .run(
        vertical === 'agenda'
          ? 'agenda_services_products'
          : testDefaultPreset(vertical as VerticalId),
        owner.id,
      );
  setVertical('store');
  assert.equal((await chooseOffers('store', { products: [{ id: incomplete.id }] })).status, 400);
  setVertical('agenda');
  const digital = (
    await write(
      {
        ...draft,
        pricing: 'paid',
        note: 'Guia em PDF',
        price: '15',
        fulfillment: 'Link enviado por e-mail',
      },
      incomplete.id,
    )
  ).item;
  assert.equal(digital.currency, 'BRL');
  const paidSteps = { service_ids: [item.id, secondService.id] };
  await assertNotFoundWithoutChanges(
    db,
    () => chooseOffers('agenda', paidSteps, other.cookie),
    'PUT /api/attendance/selection',
  );
  assert.equal((await chooseOffers('agenda', { service_ids: [] })).status, 400);
  const mixed = await chooseOffers('agenda', { service_ids: [item.id, firstFree.id] });
  assert.equal(mixed.status, 200);
  assert.deepEqual(((await mixed.json()) as any).selection.service_ids, [item.id, firstFree.id]);
  assert.equal(
    (await chooseOffers('agenda', { service_ids: [firstFree.id, secondFree.id] })).status,
    200,
  );
  assert.equal((await chooseOffers('agenda', paidSteps)).status, 200);
  const products = [{ id: digital.id, guidance: 'Quando pedir o guia' }, { id: product.id }];
  const faq_items = [
    {
      question: 'Como recebo o guia?',
      answer: 'O acesso chega por e-mail.',
      target_id: digital.id,
    },
  ];
  const objections = [
    {
      trigger: 'Não sei se vou usar tudo.',
      response: 'O kit pode ser usado por etapas.',
      target_id: product.id,
    },
  ];
  setVertical('store');
  const sell = await chooseOffers('store', { products });
  assert.equal(sell.status, 200);
  assert.deepEqual(((await sell.json()) as any).selection.products, products);
  const commonPath = '/api/attendance/settings';
  const { settings: prior } = (await (await api(env, commonPath, owner.cookie)).json()) as any;
  const common = await api(
    env,
    commonPath,
    owner.cookie,
    {
      updated_at: prior.updated_at,
      behavior: { ...immediate, price_strategy: 'valor_produto' },
      faq_items,
      objections,
    },
    'PUT',
  );
  assert.equal(common.status, 200);
  const { settings } = (await common.json()) as any;
  assert.deepEqual(settings.faq_items, faq_items);
  assert.deepEqual(settings.objections, objections);
  setVertical('agenda');
  const guidePayment = {
    ...draft,
    pricing: 'paid',
    note: 'Guia em PDF',
    price: '15',
    fulfillment: 'Enviado por e-mail',
    no_checkout_url: true,
  };
  assert.match((await write(guidePayment, digital.id, 409)).error, /Confirme o salvamento/);
  const manualPayment = (
    await write(
      { ...guidePayment, payment_instructions: 'Pague por Pix após a confirmação.' },
      digital.id,
    )
  ).item;
  assert.equal(manualPayment.eligible, true);
  assert.equal(manualPayment.no_checkout_url, true);
  assert.equal(manualPayment.checkout_url, undefined);
  assert.equal(
    (await read()).items.find((row: any) => row.id === digital.id).payment_instructions,
    'Pague por Pix após a confirmação.',
  );

  assert.deepEqual((await read()).items.find((row: any) => row.id === item.id).professional_ids, [
    first,
  ]);
  assert.equal(
    (
      await api(
        env,
        '/api/professionals',
        owner.cookie,
        { id: second, catalogScope: { mode: 'only', ids: [item.id] } },
        'PATCH',
      )
    ).status,
    200,
  );
  assert.deepEqual(
    (await read()).items.find((row: any) => row.id === item.id).professional_ids.sort(),
    [first, second].sort(),
  );
  const edited = await write({ ...service, name: 'Limpeza completa', price: '130' }, item.id);
  assert.deepEqual(edited.item.professional_ids, [first]);
  assert.equal(edited.item.category, 'Categoria legada');
  assert.equal(edited.item.deposit_percent, 30);
  assert.equal(
    (
      await api(
        env,
        '/api/professionals',
        owner.cookie,
        {
          id: second,
          catalogScope: { mode: 'only', ids: [item.id] },
          expectedCatalogScope: {
            scope: JSON.stringify({ mode: 'only', ids: [item.id] }),
          },
        },
        'PATCH',
      )
    ).status,
    409,
  );
  assert.match(
    (await write({ ...service, name: 'Limpeza completa', checked: false }, item.id, 409)).error,
    /Atendimento da Agenda/,
  );
  setVertical('store');
  assert.match(
    (await write({ ...physical, note: '', confirm_incomplete: true }, product.id, 409)).error,
    /Atendimento da Loja/,
  );
  await write({ ...physical, checkout_url: 'https://example.test/kit-atual' }, product.id);
  setVertical('agenda');
  assert.equal((await operate(env, owner.cookie)).status, 200);

  const invalidBooking = mockNetwork((body, call) => {
    if (call === 1) {
      return claudeToolUse('agendar_horario', {
        customer_name: 'Cliente',
        service_name: 'Limpeza completa',
        professional_id: second,
        scheduled_at: '2030-01-02 11:00',
      });
    }
    assert.equal(lastToolResult(body)?.ok, false);
    return claudeText('Profissional indisponível para esse serviço.');
  });
  try {
    await inbound(env, owner.id, 'catalog-invalid-professional');
    assert.equal(
      await db
        .prepare('SELECT count(*) AS n FROM appointments WHERE tenant_id=?1')
        .bind(owner.id)
        .first('n'),
      0,
    );
    const prompt = invalidBooking.calls.find((call) => call.url.includes('anthropic'))!.body
      .system[0].text;
    assert.match(prompt, /Limpeza completa[^\n]*?US\$ 130,00[^\n]*?Pix, Boleto[^\n]*?Sinal de 30%/);
    assert.match(prompt, /Revisão[^\n]*?R\$ 180,00/);
    assert.doesNotMatch(prompt, /MEIO LEGADO|Revisão[^\n]*?Pagamento antecipado/);
  } finally {
    invalidBooking.restore();
  }

  const validBooking = mockNetwork((body, call) => {
    if (call === 1) {
      return claudeToolUse('agendar_horario', {
        customer_name: 'Cliente',
        service_name: 'Revisão',
        professional_id: first,
        scheduled_at: '2030-01-02 11:00',
      });
    }
    assert.equal(lastToolResult(body)?.ok, true);
    return claudeText('Reservado!');
  });
  try {
    await inbound(env, owner.id, 'catalog-valid-professional');
    const appointment = await db
      .prepare('SELECT service_name,duration,professional_id FROM appointments WHERE tenant_id=?1')
      .bind(owner.id)
      .first();
    assert.deepEqual(
      { ...appointment },
      { service_name: 'Revisão', duration: '45 min', professional_id: first },
    );
  } finally {
    validBooking.restore();
  }
  setVertical('store');
  const connected = (await getTenantById(env.DB, owner.id))!.whatsapp;
  if (connected?.ai_enabled !== 1) assert.equal((await operate(env, owner.cookie)).status, 200);
  const sales = mockNetwork('Você pode pagar em https://example.test/kit');
  try {
    await inbound(env, owner.id, 'catalog-old-link');
    const body = sales.calls.find((call) => call.body?.type === 'text')!.body.text.body;
    assert.doesNotMatch(body, /https?:/);
    const simulation = await api(env, '/api/attendance/simulation', owner.cookie, {
      requestId: crypto.randomUUID(),
      ruleId: 'attendance:business',
      channel: 'instagram',
      message: 'Quero comprar o kit',
    });
    assert.equal(simulation.status, 200);
    const prompts = sales.calls
      .filter((call) => call.url.includes('anthropic'))
      .map((call) => JSON.stringify(call.body.system));
    assert.equal(prompts.length, 2);
    for (const prompt of prompts) {
      assert.match(prompt, /https:\/\/example\.test\/kit-atual/);
      assert.match(prompt, /US\$ 20,50/);
      assert.match(
        prompt,
        /- Guia \(Produto digital\)[^\\]*\| Sem link de pagamento \| Como pagar: Pague por Pix após a confirmação/,
      );
      assert.match(prompt, /ordem de preferência das ofertas prioritárias da regra/);
      assert.match(prompt, /- Guia \(Produto digital\).*- Kit \(Produto físico\)/);
      assert.match(prompt, /Sobre: Guia \| Pergunta: Como recebo o guia\?/);
      assert.match(prompt, /Sobre: Kit \| Objeção: Não sei se vou usar tudo\./);
      assert.match(
        prompt,
        /explique o valor do produto destacando benefícios ou características descritas no catálogo/,
      );
      assert.doesNotMatch(prompt, /https:\/\/example\.test\/guia/);
    }
  } finally {
    sales.restore();
  }
  const remove = async (id: string, revision: string) =>
    api(env, '/api/catalog/' + id, owner.cookie, { revision }, 'DELETE');
  const beforeRemoval = await read();
  const linkedRemoval = await remove(product.id, beforeRemoval.revision);
  assert.equal(linkedRemoval.status, 409);
  assert.match(((await linkedRemoval.json()) as any).error, /Atendimento da Loja/);
  setVertical('agenda');
  const linkedServiceRemoval = await remove(item.id, (await read()).revision);
  assert.equal(linkedServiceRemoval.status, 409);
  assert.match(
    ((await linkedServiceRemoval.json()) as any).error,
    /Retire o serviço.*Atendimento da Agenda/,
  );
  const spare = (await write({ ...physical, name: 'Produto avulso' })).item;
  assert.equal((await remove(spare.id, beforeRemoval.revision)).status, 409);
  const latest = await read();
  const removed = await remove(spare.id, latest.revision);
  assert.equal(removed.status, 200);
  assert.ok(!(await read()).items.some((row: any) => row.id === spare.id));

  const spareService = (await write({ ...service, name: 'Serviço avulso' })).item;
  await db
    .prepare('UPDATE agenda_schedules SET catalog_scope_json=?1 WHERE person_id=?2')
    .bind(JSON.stringify({ mode: 'only', ids: [spareService.id, item.id] }), first)
    .run();
  await db
    .prepare('UPDATE agenda_schedules SET catalog_scope_json=?1 WHERE person_id=?2')
    .bind(JSON.stringify({ mode: 'only', ids: [spareService.id] }), second)
    .run();
  const removedService = await remove(spareService.id, (await read()).revision);
  assert.equal(removedService.status, 200);
  const afterServiceRemoval = await read();
  assert.equal(((await removedService.json()) as any).revision, afterServiceRemoval.revision);
  assert.ok(!afterServiceRemoval.items.some((row: any) => row.id === spareService.id));
  const scope = async (id: number) =>
    db
      .prepare('SELECT catalog_scope_json FROM agenda_schedules WHERE person_id=?1')
      .bind(id)
      .first();
  assert.equal(
    (await scope(first))?.catalog_scope_json,
    JSON.stringify({ mode: 'only', ids: [item.id] }),
  );
  assert.deepEqual(
    { ...(await scope(second)) },
    { catalog_scope_json: JSON.stringify({ mode: 'only', ids: [] }) },
  );
  assert.ok((await getTenantById(db, owner.id))?.agenda_ready_at);
});

test('Catálogo aceita cadastros incompletos de serviços e produtos', async () => {
  const { env } = setup();
  const owner = await account(env);
  const create = async (kind: string, name: string, checked: boolean) => {
    const directory = (await (await api(env, '/api/catalog', owner.cookie)).json()) as {
      revision: string;
    };
    return api(env, '/api/catalog', owner.cookie, {
      revision: directory.revision,
      name,
      kind,
      page: kind === 'service' ? 'services' : 'products',
      checked,
      ...(kind === 'physical'
        ? { confirm_incomplete: true }
        : { duration: '30', modality: 'presencial' }),
    });
  };
  for (const [kind, name] of [
    ['service', 'Novo serviço'],
    ['physical', 'Novo produto'],
  ]) {
    for (const checked of [true, false]) {
      const response = await create(kind, name + (checked ? '' : ' arquivado'), checked);
      assert.equal(response.status, 201);
      const { item } = (await response.json()) as any;
      assert.equal(item.checked, checked);
      assert.equal(item.eligible, false);
      assert.ok(item.pending.length);
    }
  }
});
