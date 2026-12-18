import test from 'node:test';
import { testCreationBody } from '../helpers/workspace-create';
import assert from 'node:assert/strict';
import worker from '../../src/index';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { reservePlanUsage, planUsage } from '../../src/billing/plans';
import { testDb } from '../helpers/fixtures';
import { createTestEnv, registerTestAccount } from '../helpers/registration-fixtures';

test('Subscription and plan quotas aggregate to the workspace creator', async () => {
  const db = testDb();
  const env = createTestEnv(db);

  // Register Owner
  const regOwner = await registerTestAccount(env, 'dr.pagante@clinica.com', 'password123');
  const ownerData = (await regOwner.json()) as any;
  const ownerCookie = regOwner.headers.get('set-cookie')!;
  const ownerUserId = ownerData.user?.id || 1;

  // Create Workspace A
  const createWsA = await worker.fetch(
    new Request('https://pazo.test/api/workspaces', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ownerCookie,
      },
      body: JSON.stringify(testCreationBody('Unidade A')),
    }),
    env,
  );
  const wsAData = (await createWsA.json()) as any;
  const wsAId = wsAData.workspace.id;
  const wsASlug = wsAData.workspace.slug;

  // Upgrade Owner to 'pro' plan on users table
  const now = new Date();
  const subEnds = new Date(now.getTime() + 30 * 86400000).toISOString();
  await db
    .prepare(
      "UPDATE users SET plan_tier = 'pro', plan_offer_id = 'pro-v1', commercial_status = 'active', subscription_ends_at = ?2, quota_anchor_at = ?3 WHERE id = ?1",
    )
    .bind(ownerUserId, subEnds, now.toISOString())
    .run();

  // Create Workspace B
  const createWsB = await worker.fetch(
    new Request('https://pazo.test/api/workspaces', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ownerCookie,
      },
      body: JSON.stringify(testCreationBody('Unidade B')),
    }),
    env,
  );
  const wsBData = (await createWsB.json()) as any;
  const wsBId = wsBData.workspace.id;

  // Invite Member via Team Portal to Workspace A
  assert.equal(
    (
      await worker.fetch(
        new Request('https://pazo.test/api/team', {
          method: 'PUT',
          headers: {
            'X-Requested-With': 'Pazo',
            'content-type': 'application/json',
            cookie: ownerCookie,
          },
          body: JSON.stringify({ name: 'Clinica Pagante', slug: 'clinica-pagante' }),
        }),
        env,
      )
    ).status,
    201,
  );

  const memberInviteRes = await worker.fetch(
    new Request('https://pazo.test/api/team/invites', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'Pazo',
        'content-type': 'application/json',
        cookie: ownerCookie,
      },
      body: JSON.stringify({
        name: 'Carla',
        email: 'carla@clinica.com',
        role: 'viewer',
        all_workspaces: false,
        workspace_ids: [wsAId],
      }),
    }),
    env,
  );
  assert.equal(memberInviteRes.status, 201);
  const memberInviteToken = String(((await memberInviteRes.json()) as any).inviteUrl).split(
    '/convite/',
  )[1];
  const billingAccept = await worker.fetch(
    new Request(`https://clinica-pagante.pazo.dev/api/team/invite/${memberInviteToken}/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'password123' }),
    }),
    env,
  );
  assert.equal(billingAccept.status, 200);
  const memberCookie = billingAccept.headers.get('set-cookie')!.split(';')[0];

  // Both workspaces inherit the 'pro' plan from owner user
  const tenantA = (await getTenantById(env.DB, wsAId))!;
  const tenantB = (await getTenantById(env.DB, wsBId))!;
  assert.equal(tenantA.plan_tier, 'pro');
  assert.equal(tenantB.plan_tier, 'pro');

  // Initial quota is 3000 responses for both workspaces
  const initialUsageA = await planUsage(env, tenantA, ownerUserId);
  const initialUsageB = await planUsage(env, tenantB, ownerUserId);
  assert.equal(initialUsageA.available.responses, 3000);
  assert.equal(initialUsageB.available.responses, 3000);

  // Consume 600 responses in Workspace A
  assert.equal(await reservePlanUsage(env, tenantA, 'responses', 'req-wsa-1', 600), 'reserved');

  // Check quota usage across workspaces - both reflect the 600 consumed
  const usageAAfter600 = await planUsage(env, tenantA, ownerUserId);
  const usageBAfter600 = await planUsage(env, tenantB, ownerUserId);
  assert.equal(usageAAfter600.used.responses, 600);
  assert.equal(usageAAfter600.available.responses, 2400);
  assert.equal(usageBAfter600.used.responses, 600);
  assert.equal(usageBAfter600.available.responses, 2400);

  // Consume 2400 responses in Workspace B
  assert.equal(await reservePlanUsage(env, tenantB, 'responses', 'req-wsb-1', 2400), 'reserved');

  // Total consumed = 3000 (quota exhausted)
  const usageAFull = await planUsage(env, tenantA, ownerUserId);
  const usageBFull = await planUsage(env, tenantB, ownerUserId);
  assert.equal(usageAFull.used.responses, 3000);
  assert.equal(usageAFull.available.responses, 0);
  assert.equal(usageBFull.used.responses, 3000);
  assert.equal(usageBFull.available.responses, 0);

  // Any further reservations in EITHER workspace are blocked by the owner user quota
  assert.equal(await reservePlanUsage(env, tenantA, 'responses', 'req-wsa-overflow', 1), 'limit');
  assert.equal(await reservePlanUsage(env, tenantB, 'responses', 'req-wsb-overflow', 1), 'limit');

  const member = await worker.fetch(
    new Request('https://clinica-pagante.pazo.dev/api/billing', {
      headers: { 'X-Requested-With': 'Pazo', cookie: memberCookie, 'X-Workspace-Slug': wsASlug },
    }),
    env,
  );
  assert.equal(member.status, 403);
  const billing = await worker.fetch(
    new Request('https://pazo.test/api/billing', {
      headers: { 'X-Requested-With': 'Pazo', cookie: ownerCookie, 'X-Workspace-Slug': wsASlug },
    }),
    env,
  );
  assert.equal(billing.status, 200);
  const billingData = (await billing.json()) as any;
  assert.equal(billingData.plan, 'pro');
  assert.equal(billingData.usage.available.responses, 0);
  assert.equal(billingData.usage.used.responses, 3000);
});

test('O limite conta apenas negócios próprios ativos e protege a última vaga', async () => {
  const db = testDb();
  const env = createTestEnv(db);
  const register = async (email: string) => {
    const response = await registerTestAccount(env, email, 'password123');
    assert.equal(response.status, 201);
    return response.headers.get('set-cookie')!;
  };
  const owner = await register('limits@pazo.test');
  const guest = await register('guest-limits@pazo.test');
  const create = (cookie: string, name: string) =>
    worker.fetch(
      new Request('https://pazo.test/api/workspaces', {
        method: 'POST',
        headers: { 'X-Requested-With': 'Pazo', cookie, 'content-type': 'application/json' },
        body: JSON.stringify(testCreationBody(name)),
      }),
      env,
    );
  const guestWorkspace = (await (await create(guest, 'Negócio de outro titular')).json()) as any;
  const guestOwnerId = await db
    .prepare("SELECT id FROM users WHERE email='guest-limits@pazo.test'")
    .first<number>('id');
  const limitUserId = await db
    .prepare("SELECT id FROM users WHERE email='limits@pazo.test'")
    .first<number>('id');
  await db
    .prepare(
      "INSERT INTO account_teams(id,owner_user_id,name,slug) VALUES('team-guest',?1,'Equipe Guest','equipe-guest')",
    )
    .bind(guestOwnerId)
    .run();
  await db
    .prepare(
      "INSERT INTO team_members(id,team_id,user_id,role,all_workspaces) VALUES('tm-guest','team-guest',?1,'admin',0)",
    )
    .bind(limitUserId)
    .run();
  await db
    .prepare(
      "INSERT INTO team_member_workspaces(team_member_id,workspace_id) VALUES('tm-guest',?1)",
    )
    .bind(guestWorkspace.workspace.id)
    .run();

  assert.equal((await create(owner, 'Primeiro negócio')).status, 201);
  const results = await Promise.all([
    create(owner, 'Segundo negócio'),
    create(owner, 'Terceiro negócio'),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), [201, 403]);
  const blocked = (await results.find((result) => result.status === 403)!.json()) as any;
  assert.equal(blocked.code, 'WORKSPACE_LIMIT_REACHED');
  assert.match(blocked.error, /Free.*2 negócios ativos/);

  const id = await db.prepare("SELECT id FROM users WHERE email='limits@pazo.test'").first('id');
  await db.prepare('UPDATE tenants SET active=0 WHERE owner_user_id=?1').bind(id).run();
  assert.equal((await create(owner, 'Substituto')).status, 201);

  const end = new Date(Date.now() + 86400000).toISOString();
  for (const [tier, existing, max] of [
    ['pro', 1, 3],
    ['ultra', 3, 10],
  ] as const) {
    await db
      .prepare('UPDATE users SET plan_tier=?1,plan_offer_id=?2,subscription_ends_at=?3 WHERE id=?4')
      .bind(tier, tier + '-v1', end, id)
      .run();
    for (let i = existing; i < max; i++) {
      assert.equal((await create(owner, 'Negócio ' + i)).status, 201);
    }
    const response = await create(owner, 'Negócio adicional');
    assert.equal(response.status, 403);
    assert.match(((await response.json()) as any).error, new RegExp(String(max)));
  }
  await db.prepare("UPDATE plan_offers SET workspaces=NULL WHERE id='ultra-v1'").run();
  assert.equal((await create(owner, 'Negócio ilimitado')).status, 201);
  await db
    .prepare('UPDATE users SET subscription_ends_at=?1 WHERE id=?2')
    .bind('2020-01-01', id)
    .run();
  const downgraded = await create(owner, 'Negócio após o vencimento');
  assert.equal(downgraded.status, 403);
  assert.match(((await downgraded.json()) as any).error, /Free.*2 negócios ativos/);
});
