import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../../src/index';
import { inviteFixture, teamEnv } from '../helpers/team-fixtures';

test('Cliente convidado só acompanha: vê o negócio e nenhuma gravação passa', async (t) => {
  const { db, workspace, api, accept } = await inviteFixture(t, 'estudio-vista');
  const invited = await api('/api/team/invites', 'POST', {
    name: 'Cliente',
    email: 'cliente@pazo.dev',
    role: 'viewer',
    all_workspaces: false,
    workspace_ids: [workspace.id],
  });
  assert.equal(invited.status, 201, await invited.clone().text());
  const { inviteUrl } = (await invited.json()) as { inviteUrl: string };
  const accepted = await accept(inviteUrl);
  assert.equal(accepted.status, 200, await accepted.clone().text());
  const cookie = accepted.headers.get('set-cookie')!.split(';')[0];
  const { redirect, redirectUrl } = (await accepted.clone().json()) as Record<string, string>;
  const landing = redirect ?? redirectUrl;
  if (landing) assert.match(landing, /\/inicio$/);

  const env = teamEnv(db);
  const call = (method: string, route: string, body?: object) =>
    worker.fetch(
      new Request(`https://estudio-vista.pazo.dev${route}`, {
        method,
        headers: {
          'X-Requested-With': 'Pazo',
          'content-type': 'application/json',
          'X-Workspace-Id': workspace.id,
          cookie,
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
      env,
    );

  for (const route of [
    '/api/workspace/home',
    '/api/channels/whatsapp/conversations',
    '/api/appointments?from=2030-07-01&to=2030-08-01',
  ]) {
    const response = await call('GET', route);
    assert.equal(response.status, 200, `${route} ${await response.clone().text()}`);
  }
  const home = (await (await call('GET', '/api/workspace/home')).json()) as Record<string, any>;
  assert.ok(home.numbers.length > 0);
  for (const key of ['journey', 'pending', 'growth', 'owner_questions', 'quick_actions'])
    assert.deepEqual(home[key], [], key);

  const changes = () => Number(db.sqlite.prepare('SELECT total_changes() n').get()?.n);
  for (const [method, route] of [
    ['POST', '/api/appointments'],
    ['PATCH', '/api/appointments?id=1'],
    ['DELETE', '/api/appointments?id=1'],
    ['POST', '/api/agenda/blocks'],
    ['POST', '/api/channels/whatsapp/conversations/contacts'],
    ['POST', '/api/channels/whatsapp/conversations/x/send'],
    ['POST', '/api/channels/whatsapp/conversations/x/pause'],
    ['PATCH', '/api/channels/whatsapp/config'],
  ]) {
    const before = changes();
    const response = await call(method, route, method === 'DELETE' ? undefined : {});
    assert.equal(response.status, 403, `${method} ${route}`);
    assert.equal(((await response.json()) as { code: string }).code, 'VIEW_ONLY', route);
    assert.equal(changes(), before, `${method} ${route}`);
  }
  assert.equal((await call('GET', '/api/team')).status, 403);
});
