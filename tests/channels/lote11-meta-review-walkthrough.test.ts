import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import worker from '../../src/index';
import { hashPassword, encryptTenantTokenForEnv } from '../../src/account/auth';
import { claimChannelInbound, ensureConversation } from '../../src/channels';
import { eraseInstagramUnsent } from '../../src/channels/instagram/instagram-unsent';
import { runAttendanceSimulation } from '../../src/attendance';
import { businessAttendanceId } from '../../src/shared/vertical-contract';
import type { Env } from '../../src/shared/types';
import { MockD1Database } from '../helpers/d1-mock';

const origin = 'https://pazo.test';

test('T38 · Roteiro sintético do App Review da Meta (5 passos preservados sem tocar na conta real)', async (t) => {
  // Verifica rótulos obrigatórios citados nas instruções enviadas à Meta (AGENTS.md).
  const igSettings = fs.readFileSync(
    path.resolve('src/client/channels/instagram-settings.tsx'),
    'utf8',
  );
  const trackingScreen = fs.readFileSync(
    path.resolve('src/client/tracking/tracking-screen.tsx'),
    'utf8',
  );
  const chatComposer = fs.readFileSync(path.resolve('src/client/chat/chat-composer.tsx'), 'utf8');
  assert.ok(igSettings.includes('Sim · Conectar pelo Facebook'));
  assert.ok(trackingScreen.includes('Avançado'));
  assert.ok(trackingScreen.includes('Mandar um teste'));
  assert.ok(chatComposer.includes('Enviar'));

  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(path.resolve('migrations'));

  const env = {
    DB: db as unknown as D1Database,
    INBOX: { send: async () => {}, sendBatch: async () => {} } as unknown as Queue<any>,
    META_APP_ID: '123456789012345',
    META_APP_SECRETS: 'meta_secret_synthetic',
    META_EMBEDDED_CONFIG_ID: '987654321098765',
    META_IG_CONFIG_ID: '500',
    META_IG_PAGE_CONFIG_ID: '600',
    META_IG_REDIRECT_URI: `${origin}/api/channels/instagram/callback`,
    IG_VERIFY_TOKEN: 'ig_verify_synthetic',
    WA_VERIFY_TOKEN: 'wa_verify_synthetic',
    AUTH_SECRET: 'test_auth_secret_for_unit_tests_32chars',
    TOKEN_ENCRYPTION_KEY: 'test_token_aes_key_for_unit_tests_32',
    GRAPH_VERSION: 'v26.0',
    ANTHROPIC_API_KEY: 'sk-ant-synthetic',
    CLAUDE_MODEL: 'claude-haiku-5-5',
  } as unknown as Env;

  // Conta sintética com um único negócio (nunca usa revisor@pazo.dev).
  const hash = await hashPassword('SenhaSintetica123!');
  const igTokenEnc = await encryptTenantTokenForEnv('ig_synthetic_token', env);
  db.sqlite.exec(`
    INSERT INTO tenants (id, slug, name, business_profile, preset_id, active)
    VALUES ('ws-sintetico', 'ws-sintetico', 'Negócio Sintético', '{"business_name":"Negócio Sintético","business_description":"Atendimento sintético"}', 'agenda_services', 1);
  `);
  await db
    .prepare(
      `INSERT INTO users (tenant_id, email, password_hash, name, role, active)
       VALUES ('ws-sintetico', 'sintetico@pazo.test', ?1, 'Revisor Sintético', 'user', 1)`,
    )
    .bind(hash)
    .run();
  db.sqlite.exec(`
    UPDATE tenants SET owner_user_id=(SELECT id FROM users WHERE email='sintetico@pazo.test') WHERE id='ws-sintetico';
    INSERT OR IGNORE INTO business_addons (tenant_id, addon) VALUES ('ws-sintetico', 'tracking');
    INSERT INTO business_people (tenant_id, name, roles_json, active) VALUES ('ws-sintetico', 'Ana', '["resource"]', 1);
    INSERT INTO agenda_schedules (person_id, tenant_id, working_days, start_hour, end_hour, catalog_scope_json)
      SELECT id, 'ws-sintetico', '[1,2,3,4,5]', '09:00', '18:00', '{"mode":"all","ids":[]}' FROM business_people WHERE tenant_id='ws-sintetico';
    INSERT INTO agenda_config (tenant_id, schedule_mode, agenda_ready_at) VALUES ('ws-sintetico', 'pazo', datetime('now'));
    INSERT INTO catalog_items (tenant_id, id, vertical, kind, name, price_type, price_cents, currency, available, position)
      VALUES ('ws-sintetico', 'srv-1', 'agenda', 'service', 'Consulta', 'fixed', 10000, 'BRL', 1, 0);
    INSERT INTO agenda_service_details (tenant_id, item_id, duration, modality) VALUES ('ws-sintetico', 'srv-1', '30 min', 'online');
    INSERT INTO agenda_attendance (tenant_id, attendance_id, service_ids_json, allow_catalog_actions)
      VALUES ('ws-sintetico', 'default', '["srv-1"]', 0);
  `);
  const igAccountId = Number(
    db.sqlite
      .prepare(
        `INSERT INTO channel_accounts (tenant_id, channel, external_account_id, username, display_name, access_token_enc, status, connection_version, ai_enabled, ai_version)
         VALUES ('ws-sintetico', 'instagram', '17841400999999', 'sintetico_ig', 'Negócio Sintético', ?, 'connected', 1, 1, 1)`,
      )
      .run(igTokenEnc).lastInsertRowid,
  );
  db.sqlite
    .prepare(
      `INSERT INTO attendance_bindings (tenant_id, channel_account_id, attendance_id, revision)
       VALUES ('ws-sintetico', ?, 'default', 1)`,
    )
    .run(igAccountId);

  // Passo 1: Login com e-mail e senha entrando direto no único negócio sem passo extra.
  const loginRes = await worker.fetch(
    new Request(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'sintetico@pazo.test', password: 'SenhaSintetica123!' }),
    }),
    env,
  );
  assert.equal(loginRes.status, 200);
  const loginJson = (await loginRes.json()) as { user: { slug: string } };
  let cookie = `auth_session=${loginRes.headers.get('set-cookie')!.match(/auth_session=([^;]+)/)![1]}`;
  const enterWorkspace = await worker.fetch(
    new Request(`${origin}/${loginJson.user.slug}/ws-sintetico`, {
      headers: { 'X-Requested-With': 'Pazo', cookie },
    }),
    env,
  );
  assert.equal(enterWorkspace.status, 200);
  cookie = enterWorkspace.headers.get('set-cookie')?.split(';')[0] || cookie;

  const authed = (urlPath: string, method = 'GET', body?: unknown) =>
    worker.fetch(
      new Request(`${origin}${urlPath}`, {
        method,
        headers: {
          cookie,
          origin,
          'X-Requested-With': 'Pazo',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
      env,
    );

  // Passo 2: Conexões → Instagram ("Sim · Conectar pelo Facebook") e WhatsApp status.
  const igStart = await authed('/api/channels/instagram/connect/start?login=facebook');
  assert.equal(igStart.status, 200);
  assert.ok(((await igStart.json()) as { url: string }).url.includes('config_id=600'));
  const waStatus = await authed('/api/channels/whatsapp/status');
  assert.equal(waStatus.status, 200);

  // Mock Meta Graph + Anthropic para passos 3, 4 e 5 (sem chamadas reais).
  let sentManualText = '';
  let capiTestPayload: Record<string, unknown> | null = null;
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('anthropic.com')) {
      return Response.json({
        id: 'msg_review_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-haiku-5-5',
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'Oi! Como posso te ajudar hoje?' }],
        usage: { input_tokens: 80, output_tokens: 15 },
      });
    }
    if (url.includes('/messages')) {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { message?: { text?: string } };
      sentManualText = parsed.message?.text ?? '';
      return Response.json({ message_id: 'mid.manual.1' });
    }
    if (url.includes('/debug_token')) {
      return Response.json({
        data: {
          is_valid: true,
          app_id: '123456789012345',
          scopes: ['instagram_manage_events', 'instagram_manage_messages'],
        },
      });
    }
    if (url.includes('/dataset')) {
      return Response.json({ id: '777888999' });
    }
    if (url.includes('/events')) {
      capiTestPayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return Response.json({ events_received: 1 });
    }
    return Response.json({ ok: true });
  });

  // Passo 3: Atendimento com IA ligada no Instagram -> resposta simulada para "Oi".
  const simRes = await authed('/api/attendance/simulation', 'POST', {
    channel: 'instagram',
    ruleId: businessAttendanceId,
    attendanceId: 'default',
    channelAccountId: igAccountId,
    requestId: 'sim-review-1',
    message: 'Oi',
    history: [],
  });
  assert.equal(simRes.status, 200, await simRes.clone().text());
  assert.ok(((await simRes.json()) as { reply: string }).reply.includes('Oi!'));

  // Passo 4: Conversas exibe DM, resposta manual sai por Enviar e mensagem apagada vira "Mensagem apagada pelo cliente".
  const conv = await ensureConversation(
    env.DB,
    'ws-sintetico',
    'instagram',
    '17841400999999',
    '999888777111',
    'Cliente IG',
  );
  await claimChannelInbound(env.DB, conv, 'mid.in.1', 'Oi, quero agendar', 'Cliente IG');
  db.sqlite
    .prepare(
      "UPDATE messages SET provider_received_at=datetime('now') WHERE external_message_id='mid.in.1'",
    )
    .run();

  const sendRes = await authed(`/api/channels/instagram/conversations/${conv.id}/send`, 'POST', {
    text: 'Olá! Já te atendo por aqui.',
  });
  assert.equal(sendRes.status, 200, await sendRes.clone().text());
  assert.equal(sentManualText, 'Olá! Já te atendo por aqui.');

  const unsent = await eraseInstagramUnsent(env, {
    type: 'instagram_unsent',
    tenantId: 'ws-sintetico',
    channel: 'instagram',
    channelAccountId: igAccountId,
    connectionVersion: 1,
    externalAccountId: '17841400999999',
    externalContactId: '999888777111',
    externalMessageId: 'mid.in.1',
    receivedAt: Date.now(),
    text: null,
  });
  assert.equal(unsent.erased, true);
  const msgAfter = db.sqlite
    .prepare("SELECT body FROM messages WHERE external_message_id='mid.in.1'")
    .get() as { body: string };
  assert.equal(msgAfter.body, '[Mensagem apagada pelo cliente]');

  // Passo 5: Tráfego → Avançado → "Mandar um teste" envia evento com test_event_code.
  const capiRes = await authed('/api/workspace/tracking/capi-test', 'POST', {
    channel: 'instagram',
    conversation_id: conv.id,
    test_code: 'TEST_REVIEW_999',
  });
  assert.equal(capiRes.status, 200, await capiRes.clone().text());
  const capiJson = (await capiRes.json()) as { success: boolean };
  assert.equal(capiJson.success, true);
  assert.equal(capiTestPayload?.test_event_code, 'TEST_REVIEW_999');

  // Unused import check helper
  assert.equal(typeof runAttendanceSimulation, 'function');
});
