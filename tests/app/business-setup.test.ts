import test from 'node:test';
import assert from 'node:assert/strict';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { encryptTenantToken } from '../../src/account/auth';
import { createRegistrationVerification } from '../../src/account/registration-verification';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { account, api, businessConfig, operate, setup } from '../helpers/account-fixtures';
import { mockNetwork } from '../helpers/reply-fixtures';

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
