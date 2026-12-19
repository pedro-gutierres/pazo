import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../src/index';
import { loadCommercialAccess } from '../../src/app/workspace/workspace-readiness';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { createSessionToken, encryptTenantToken } from '../../src/account/auth';
import {
  handoffRule,
  seedRule,
  claudeText,
  claudeToolUse,
  lastToolResult,
} from '../helpers/rule-fixtures';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import {
  account,
  activationPath,
  api,
  businessConfig,
  operate,
  ready,
  seedCatalog,
  setup,
} from '../helpers/account-fixtures';
import { inbound, mockNetwork, setChannelConfig } from '../helpers/reply-fixtures';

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
  // Sem nada que diga o que o negócio faz ou vende, a IA não atende.
  db.sqlite.prepare('DELETE FROM catalog_items WHERE tenant_id=?').run(user.id);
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
      "INSERT INTO team_members(id,team_id,user_id,role,all_workspaces) VALUES('tm-act',?1,?2,'viewer',1)",
    )
    .bind(wsTeamId, member.userId)
    .run();
  const memberToken = await createSessionToken(
    {
      userId: member.userId,
      tenantId: workspace.id,
      teamId: wsTeamId,
      email: 'member-act@test.com',
      name: 'Convidada',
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
