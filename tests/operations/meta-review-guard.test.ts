// Trava do App Review da Meta (seção "Conta do revisor" do AGENTS.md). As instruções enviadas à Meta
// citam estes nomes e passos em português: se um teste daqui falhar, avise o titular antes de publicar.
// Tudo é sintético: nunca usa a conta do revisor.
import assert from 'node:assert/strict';
import test from 'node:test';
import { h, render } from 'preact';
import { encryptTenantTokenForEnv, hashPassword } from '../../src/account/auth';
import { claimChannelInbound } from '../../src/channels';
import { eraseInstagramUnsent } from '../../src/channels/instagram/instagram-unsent';
import { InstagramSettings } from '../../src/client/channels/instagram-settings';
import { ChatComposer } from '../../src/client/chat/chat-composer';
import { buildWorkspaceSidebarZones } from '../../src/client/core/sidebar-items';
import { createTrackingModel } from '../../src/client/tracking/tracking-model';
import { TrackingScreen } from '../../src/client/tracking/tracking-screen';
import { businessAttendanceId } from '../../src/shared/vertical-contract';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';
import { connectInstagramFixture, seedBusiness, testDb } from '../helpers/fixtures';
import { seedPersonWithSchedule } from '../helpers/people-fixtures';
import { preactDom } from '../helpers/preact-dom';
import { claudeText } from '../helpers/rule-fixtures';
import { metaEnv, signIn } from '../helpers/session-fixtures';
import { ensureConversation } from '../helpers/conversation-fixtures';

test('Os nomes citados nas instruções da Meta continuam na tela', () => {
  const menu = buildWorkspaceSidebarZones({
    presetId: 'agenda_services',
    addons: ['tracking'],
    isTeam: false,
    canManage: true,
  }).flatMap((zone) => zone.items);
  for (const label of ['Conexões', 'Atendimento', 'Conversas', 'Tráfego'])
    assert.ok(
      menu.some((item) => item.label === label),
      label,
    );

  const dom = preactDom();
  const button = (label: string) =>
    [...dom.container.querySelectorAll('button')].find(
      (item) => (item.getAttribute('aria-label') ?? item.textContent?.trim()) === label,
    );
  try {
    // Conexões → Instagram
    render(
      h(InstagramSettings, {
        state: {
          status: 'Desconectado',
          notice: '',
          connected: false,
          showChoice: true,
          logins: ['facebook', 'instagram'],
          connectDisabled: false,
          busy: false,
        },
        onConnect: () => {},
        onDisconnect: () => {},
      }),
      dom.container,
    );
    assert.ok(button('Sim · Conectar pelo Facebook'));

    // Conversas → Enviar
    render(
      h(ChatComposer, {
        hasActive: true,
        instagram: true,
        composerAvailable: true,
        sending: false,
        draft: 'Olá',
        attachmentName: null,
        onDraft: () => {},
        onAttachment: () => {},
        onSend: () => {},
      }),
      dom.container,
    );
    assert.ok(button('Enviar'));

    // Tráfego → Avançado → Mandar um teste
    const model = createTrackingModel(() => render(h(TrackingScreen, { model }), dom.container));
    model.render();
    const advanced = [...dom.container.querySelectorAll('details')].find(
      (item) => item.querySelector('summary')?.textContent === 'Avançado',
    );
    assert.ok(advanced?.contains(button('Mandar um teste')!));
  } finally {
    dom.cleanup();
  }
});

test('O roteiro do App Review da Meta funciona do login ao evento de teste', async (t) => {
  const db = testDb(t);
  const env = metaEnv(db);
  const tenantId = 'ws-sintetico';
  const password = 'SenhaSintetica123!';
  const email = 'sintetico@pazo.test';
  seedBusiness(db.sqlite, {
    id: tenantId,
    name: 'Negócio Sintético',
    preset: 'agenda_services',
    profile: {
      business_name: 'Negócio Sintético',
      business_description: 'Atendimento sintético',
    },
    addons: ['tracking'],
    owner: { email, name: 'Revisor Sintético', passwordHash: await hashPassword(password) },
  });
  seedPersonWithSchedule(db.sqlite, tenantId, {
    name: 'Ana',
    catalogScopeJson: '{"mode":"all","ids":[]}',
  });
  seedCatalogFixture(db.sqlite, tenantId, [
    {
      id: 'srv-1',
      kind: 'service',
      name: 'Consulta',
      pricing: 'paid',
      price_cents: 10000,
      currency: 'BRL',
      duration: '30 min',
      modality: 'online',
    },
  ]);
  db.sqlite.exec(`
    INSERT INTO agenda_config (tenant_id, schedule_mode, agenda_ready_at)
      VALUES ('${tenantId}', 'pazo', datetime('now'));
    INSERT INTO agenda_attendance (tenant_id, service_ids_json) VALUES ('${tenantId}', '["srv-1"]');
  `);
  const igAccountId = connectInstagramFixture(db.sqlite, tenantId, {
    externalId: '17841400999999',
    username: 'sintetico_ig',
    token: await encryptTenantTokenForEnv('ig_synthetic_token', env),
    aiEnabled: true,
    bindProfile: 'default',
  });

  // Passo 1: e-mail e senha entram direto no único negócio.
  const { call } = await signIn(env, { email, password }, tenantId);

  // Passo 2: Conexões → Instagram pelo Facebook e WhatsApp.
  const igStart = await call('GET', '/api/channels/instagram/connect/start?login=facebook');
  assert.equal(igStart.status, 200);
  assert.ok(((await igStart.json()) as { url: string }).url.includes('config_id=600'));
  assert.equal((await call('GET', '/api/channels/whatsapp/status')).status, 200);

  // Mock Meta Graph + Anthropic para passos 3, 4 e 5 (sem chamadas reais).
  let sentManualText = '';
  let capiTestPayload: Record<string, unknown> | null = null;
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('anthropic.com')) {
      return Response.json(claudeText('Oi! Como posso te ajudar hoje?'));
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
  const simRes = await call('POST', '/api/attendance/simulation', {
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
    tenantId,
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

  const sendRes = await call('POST', `/api/channels/instagram/conversations/${conv.id}/send`, {
    text: 'Olá! Já te atendo por aqui.',
  });
  assert.equal(sendRes.status, 200, await sendRes.clone().text());
  assert.equal(sentManualText, 'Olá! Já te atendo por aqui.');

  const unsent = await eraseInstagramUnsent(env, {
    type: 'instagram_unsent',
    tenantId,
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
  const capiRes = await call('POST', '/api/workspace/tracking/capi-test', {
    channel: 'instagram',
    conversation_id: conv.id,
    test_code: 'TEST_REVIEW_999',
  });
  assert.equal(capiRes.status, 200, await capiRes.clone().text());
  const capiJson = (await capiRes.json()) as { success: boolean };
  assert.equal(capiJson.success, true);
  assert.equal(capiTestPayload?.test_event_code, 'TEST_REVIEW_999');
});
