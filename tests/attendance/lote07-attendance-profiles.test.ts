import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { pauseAllAccountAttendance } from '../../src/app/attendance/attendance-profiles';
import {
  guardedAttendanceImpact,
  resolveSimulationProfile,
  loadEffectiveAccountAttendance,
} from '../../src/app/attendance/connection-impact';
import { tenantAccessFixture } from '../helpers/tenant-access';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';

const profiles = '/api/attendance/profiles';
const selection = '/api/attendance/selection';
const impact = '/api/attendance/impact';
async function json(response: Response, status = 200) {
  const body = (await response.json()) as any;
  assert.equal(response.status, status, JSON.stringify(body));
  return body;
}
async function pilot(t: TestContext) {
  const { db, env, owner, other } = await tenantAccessFixture(t, 'store');
  const { call, id } = owner;
  const sql = db.sqlite;
  seedCatalogFixture(
    sql,
    id,
    ['A', 'B', 'C', 'D'].map((key) => ({
      id: key,
      name: 'Curso ' + key,
      kind: 'digital' as const,
      page: 'products' as const,
      pricing: 'paid' as const,
      price: '97',
      currency: 'BRL',
      note: 'Curso online',
      fulfillment: 'Por email',
      checkout_url: 'https://example.test/' + key,
    })),
  );
  const initial = {
    vertical: 'store',
    updated_at: null,
    products: [{ id: 'A' }, { id: 'B' }],
    allow_catalog_actions: false,
  };
  const saved = await json(await call('PUT', selection, initial));
  const create = { name: 'Avançado', copyFromId: 'default', requestId: crypto.randomUUID() };
  const { profile } = await json(await call('POST', profiles, create), 201);
  const extra = profile.id as string;
  for (const n of [1101, 1102, 1103])
    sql
      .prepare(
        "INSERT INTO channel_accounts(id,tenant_id,channel,external_account_id,connection_version) VALUES(?,?,'whatsapp',?,1)",
      )
      .run(n, id, String(n));
  for (const n of [1101, 1102]) {
    await json(
      await call('PUT', `/api/attendance/bindings/${n}`, {
        attendanceId: 'default',
        expectedBindingRevision: null,
        expectedConnectionVersion: 1,
      }),
    );
  }
  const bind = { attendanceId: extra, expectedBindingRevision: 1, expectedConnectionVersion: 1 };
  await json(
    await call('PUT', '/api/attendance/bindings/1103', {
      attendanceId: extra,
      expectedBindingRevision: null,
      expectedConnectionVersion: 1,
    }),
  );
  sql.exec('UPDATE channel_accounts SET ai_enabled=1 WHERE id IN (1101,1103)');
  const active = () =>
    sql
      .prepare('SELECT id FROM channel_accounts WHERE ai_enabled=1 ORDER BY id')
      .all()
      .map((a) => a.id);
  const tenant = (await getTenantById(env.DB, id))!;
  return { sql, env, call, other, tenant, extra, bind, active, create, original: saved.selection };
}

test('T20 · cópia isolada, repetição, arquivamento e restrições por negócio', async (t) => {
  const { sql, call, extra, create, other, tenant, env } = await pilot(t);
  const repeated = await json(await call('POST', profiles, create));
  assert.equal(repeated.profile.id, extra);
  assert.deepEqual(repeated.profile.validOfferIds, ['A', 'B']);
  await json(await call('POST', profiles, { ...create, name: 'Outro' }), 409);
  const archive = { archive: true, expectedRevision: 1 };
  await json(await call('PATCH', profiles + '/default', archive), 400);
  await json(await call('PATCH', profiles + '/' + extra, archive), 409);
  await json(await other.call('PATCH', profiles + '/' + extra, archive), 404);
  assert.throws(
    () =>
      sql
        .prepare(
          'INSERT INTO attendance_bindings(tenant_id,channel_account_id,attendance_id) VALUES(?,?,?)',
        )
        .run(other.id, 1101, extra),
    /FOREIGN KEY/,
  );
  const { profile } = await json(
    await call('POST', profiles, { ...create, requestId: crypto.randomUUID() }),
    201,
  );
  assert.equal(
    (
      await resolveSimulationProfile(env.DB, tenant, {
        attendanceId: profile.id,
        channel: 'whatsapp',
      })
    ).profileId,
    profile.id,
  );
  await json(await call('PATCH', profiles + '/' + profile.id, archive));
  for (const preset of ['orders_menu', 'quotes_services']) {
    sql.prepare('UPDATE tenants SET preset_id=? WHERE id=?').run(preset, other.id);
    await json(
      await other.call('POST', profiles, { name: 'Segundo', requestId: crypto.randomUUID() }),
      400,
    );
  }
});

test('T21 · ofertas exigem confirmação exata e pausam apenas o atendimento afetado', async (t) => {
  const { call, active, original } = await pilot(t);
  const price = await json(
    await call('POST', impact, {
      action: 'catalog_item_patch',
      itemId: 'B',
      changes: { price: '120' },
    }),
  );
  assert.deepEqual(
    price.affectedAccounts.map((a: any) => a.channelAccountId),
    [1101, 1102, 1103],
  );
  await json(await call('PATCH', profiles + '/default', { expectedRevision: 1, name: 'Formação' }));
  const draft = { ...original, products: [{ id: 'A' }] };
  const preview = (await json(await call('PUT', selection, draft), 409)).impact;
  assert.deepEqual(
    preview.affectedAccounts.map((a: any) => a.channelAccountId),
    [1101, 1102],
  );
  assert.deepEqual(active(), [1101, 1103]);
  await json(await call('PUT', selection, { ...draft, impactId: preview.impactId }));
  assert.deepEqual(active(), [1103]);
});

test('T22 · revisão vencida e falha final não deixam pausas parciais', async (t) => {
  const { call, env, sql, tenant, active, bind } = await pilot(t);
  const preview = await json(
    await call('POST', impact, { action: 'binding_put', channelAccountId: 1101, ...bind }),
  );
  sql.exec('UPDATE channel_accounts SET connection_version=2 WHERE id=1101');
  await json(
    await call('PUT', '/api/attendance/bindings/1101', { ...bind, impactId: preview.impactId }),
    409,
  );
  sql.exec('UPDATE channel_accounts SET ai_enabled=1 WHERE id=1101');
  const targets = sql
    .prepare(
      'SELECT id AS channelAccountId,connection_version AS expectedConnectionVersion,ai_version AS expectedAiVersion FROM channel_accounts WHERE ai_enabled=1',
    )
    .all() as any[];
  const all = await json(await call('POST', impact, { action: 'pause_all', targets }));
  await assert.rejects(
    pauseAllAccountAttendance(
      env.DB,
      tenant,
      { targets, impactId: all.impactId },
      tenant.owner_user_id!,
      { injectLastStatement: env.DB.prepare('UPDATE attendance_profiles SET revision=0') },
    ),
    /CHECK/,
  );
  assert.deepEqual(active(), [1101, 1103]);
  await json(await call('POST', '/api/attendance/pause-all', { targets, impactId: all.impactId }));
  assert.deepEqual(active(), []);
});

test('T23 · teste e produção respeitam vínculo e exceções de comportamento', async (t) => {
  const { call, env, tenant, active, extra, bind } = await pilot(t);
  const path = profiles + '/' + extra;
  await json(
    await call('PATCH', path, { expectedRevision: 1, overrides: { tone: 'friendly' } }),
    400,
  );
  const overrides = { tone: 'tecnico', response_delay_seconds: 0, split_messages: false };
  await json(await call('PATCH', path, { expectedRevision: 1, overrides }));
  const preview = await json(
    await call('POST', impact, { action: 'binding_put', channelAccountId: 1101, ...bind }),
  );
  await json(
    await call('PUT', '/api/attendance/bindings/1101', { ...bind, impactId: preview.impactId }),
  );
  assert.deepEqual(active(), [1103]);
  const sim = (attendanceId: string) =>
    resolveSimulationProfile(env.DB, tenant, {
      attendanceId,
      channel: 'whatsapp',
      channelAccountId: 1101,
    });
  await assert.rejects(sim('default'), /vinculada/);
  assert.deepEqual((await sim(extra)).overrides, overrides);
  assert.deepEqual(
    (await loadEffectiveAccountAttendance(env.DB, tenant, 'whatsapp', 1101)).overrides,
    overrides,
  );
  await json(
    await call('PATCH', path, {
      expectedRevision: 2,
      overrides: { tone: null, response_delay_seconds: null },
    }),
  );
  assert.deepEqual((await sim(extra)).overrides, { split_messages: false });
});

test('T22 · a gravação revalida a permissão, o catálogo, a conexão e a agenda no próprio lote', async (t) => {
  const { env, sql, tenant, bind, active } = await pilot(t);
  const { assertCurrent } = await guardedAttendanceImpact(env.DB, tenant, {
    action: 'binding_put',
    channelAccountId: 1101,
    ...bind,
  });
  const write = (userId: number) =>
    env.DB.batch([
      assertCurrent(userId),
      env.DB.prepare('UPDATE channel_accounts SET ai_enabled=0 WHERE id=1101'),
    ]);
  await assert.rejects(write(-1), /ATTENDANCE_EDIT_CONFLICT/);
  for (const change of [
    'UPDATE channel_accounts SET ai_version=ai_version+1 WHERE id=1101',
    'UPDATE catalog_items SET price_cents=1234',
    'UPDATE business_people SET active=0',
  ]) {
    const { assertCurrent: guard } = await guardedAttendanceImpact(
      env.DB,
      (await getTenantById(env.DB, tenant.id))!,
      { action: 'binding_put', channelAccountId: 1101, ...bind },
    );
    sql.exec(change);
    await assert.rejects(
      env.DB.batch([
        guard(tenant.owner_user_id!),
        env.DB.prepare('UPDATE channel_accounts SET ai_enabled=0 WHERE id=1101'),
      ]),
      /ATTENDANCE_EDIT_CONFLICT/,
    );
    assert.deepEqual(active(), [1101, 1103]);
  }
});

test('T21 · mudar o preço de B exige revisão e pausa os dois atendimentos na mesma gravação', async (t) => {
  const { call, active, sql } = await pilot(t);
  const { revision } = await json(await call('GET', '/api/catalog'));
  const draft = {
    revision,
    page: 'products',
    kind: 'digital',
    name: 'Curso B',
    pricing: 'paid',
    price: '125',
    currency: 'BRL',
    fulfillment: 'Por email',
    checkout_url: 'https://example.test/B',
    note: 'Curso online',
  };
  const patch = (impactId?: string) => call('PATCH', '/api/catalog/B', { ...draft, impactId });
  const first = await json(await patch(), 409);
  assert.equal(first.code, 'IMPACT_REVIEW_REQUIRED');
  assert.deepEqual(
    first.impact.affectedAccounts.map((a: any) => a.channelAccountId),
    [1101, 1102, 1103],
  );
  assert.deepEqual(active(), [1101, 1103]);
  await json(await patch(first.impact.impactId));
  assert.deepEqual(active(), []);
  assert.equal(
    sql.prepare("SELECT price_cents FROM catalog_items WHERE id='B'").get()?.price_cents,
    12500,
  );
  assert.equal(
    sql.prepare('SELECT ai_version FROM channel_accounts WHERE id=1102').get()?.ai_version,
    0,
  );
});

test('T20 · conexão sem vínculo não herda o padrão implicitamente e exige escolha antes de ativar', async (t) => {
  const { call, env, sql, tenant } = await pilot(t);
  sql
    .prepare(
      "INSERT INTO channel_accounts(id,tenant_id,channel,external_account_id,connection_version,health_status,diagnosed_at,access_token_enc) VALUES(1104,?,'whatsapp','1104',1,'connected','2026-12-13T00:00:00.000Z','enc')",
    )
    .run(tenant.id);
  const { connections } = await json(await call('GET', '/api/connections'));
  const unbound = connections.find((c: any) => c.id === 1104);
  assert.equal(unbound.attendanceId, null);
  assert.equal(unbound.profileName, null);
  assert.equal(unbound.bindingRevision, null);

  const eff = await loadEffectiveAccountAttendance(env.DB, tenant, 'whatsapp', 1104);
  assert.equal(eff.profileId, null);
  assert.equal(eff.rule, null);

  await assert.rejects(
    resolveSimulationProfile(env.DB, tenant, { channel: 'whatsapp', channelAccountId: 1104 }),
    /não está vinculada/,
  );

  // Não pode ativar IA sem vínculo explícito
  await json(await call('GET', '/api/workspace/operational?channelAccountId=1104'), 409);

  // Editar oferta usada pelos perfis vinculados não inclui a conta 1104 sem vínculo
  const preview = await json(
    await call('POST', impact, {
      action: 'catalog_item_patch',
      itemId: 'A',
      changes: { price: '150' },
    }),
  );
  assert.deepEqual(
    preview.affectedAccounts.map((a: any) => a.channelAccountId),
    [1101, 1102, 1103],
  );

  // Após vincular explicitamente com expectedBindingRevision=null, passa a refletir o perfil
  const bound = await json(
    await call('PUT', '/api/attendance/bindings/1104', {
      attendanceId: 'default',
      expectedBindingRevision: null,
      expectedConnectionVersion: 1,
    }),
  );
  assert.equal(bound.binding.attendanceId, 'default');
  assert.equal(bound.binding.revision, 1);
});

test('T30 · revisão ativa somente a conta selecionada mesmo com nome vindo dos metadados do WhatsApp', async (t) => {
  const { call, sql, active } = await pilot(t);
  sql
    .prepare(
      'UPDATE tenants SET business_profile=? WHERE id=(SELECT tenant_id FROM channel_accounts WHERE id=1101)',
    )
    .run(JSON.stringify({ business_name: 'Cursos', business_description: 'Treinamento online' }));
  sql.exec(`UPDATE channel_accounts
    SET ai_enabled=0, access_token_enc='synthetic', diagnosed_at='2026-12-13',
      username=NULL, display_name='Cursos', metadata_json='{"display_phone":"Final 1101","verified_name":"Nome Meta"}'
    WHERE id=1101`);
  const endpoint = '/api/workspace/operational';
  const review = await json(await call('GET', endpoint + '?channelAccountId=1101'));
  assert.equal(review.label, 'Final 1101');
  const intent = {
    channelAccountId: 1101,
    enabled: true,
    expectedConnectionVersion: review.connectionVersion,
    expectedAiVersion: review.aiVersion,
    reviewId: review.review.id,
  };
  await json(await call('POST', endpoint, intent));
  assert.deepEqual(active(), [1101, 1103]);
  await json(await call('POST', endpoint, { ...intent, channelAccountId: 1102 }), 409);
  assert.deepEqual(active(), [1101, 1103]);
});
