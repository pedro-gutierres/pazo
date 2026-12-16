import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword } from '../../src/account/auth';
import { account, api, setup } from '../helpers/account-fixtures';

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
