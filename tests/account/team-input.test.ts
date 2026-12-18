import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createSessionToken } from '../../src/account/auth';
import { invitePurpose } from '../../src/account/team-contract';
import { hashInviteToken } from '../../src/account/team-invites-repo';
import worker from '../../src/index';
import type { Env } from '../../src/shared/types';
import { testDb } from '../helpers/fixtures';

const inviteToken = 'convite-de-teste-para-validacao';

async function teamFixture(t: TestContext) {
  const db = testDb(t);
  const env = {
    DB: db as unknown as D1Database,
    AUTH_SECRET: 'auth-for-team-input-tests-32-chars!!',
    APP_BASE_DOMAIN: 'pazo.dev',
  } as Env;
  db.sqlite.exec(`
    INSERT INTO users(id,tenant_id,email,password_hash,name,slug) VALUES
      (1,'','dono@pazo.example','hash','Dono','u_dono'),
      (2,'','membro@pazo.example','hash','Membro','u_membro');
    INSERT INTO tenants(id,slug,name,owner_user_id) VALUES
      ('clienta','clienta','Negócio A',1),
      ('clientb','clientb','Negócio B',1);
    INSERT INTO account_teams(id,owner_user_id,name,slug) VALUES('team-1',1,'Equipe Um','equipe-um');
    INSERT INTO team_members(id,team_id,user_id,role,all_workspaces) VALUES('tm-2','team-1',2,'viewer',1);
  `);
  db.sqlite
    .prepare(
      `INSERT INTO team_invites(id,team_id,name,email,role,all_workspaces,token_hash,invited_by_user_id,expires_at)
       VALUES('inv-1','team-1','Convidada','convidada@pazo.example','viewer',1,?,1,?)`,
    )
    .run(await hashInviteToken(inviteToken), new Date(Date.now() + 86_400_000).toISOString());

  const token = await createSessionToken(
    { userId: 1, tenantId: '', email: 'dono@pazo.example', name: 'Dono', role: 'user' },
    env.AUTH_SECRET,
  );
  const raw = (method: string, route: string, body: string, origin = 'https://pazo.dev') =>
    worker.fetch(
      new Request(origin + route, {
        method,
        body,
        headers: {
          'X-Requested-With': 'Pazo',
          'Content-Type': 'application/json',
          ...(origin === 'https://pazo.dev' ? { cookie: 'auth_session=' + token } : {}),
        },
      }),
      env,
    );
  const call = (method: string, route: string, body: unknown, origin?: string) =>
    raw(method, route, JSON.stringify(body), origin);
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  return { db, call, raw, totalChanges: () => changes.get()?.total };
}

const acceptRoute = `/api/team/invite/${inviteToken}/accept`;
const teamOrigin = 'https://equipe-um.pazo.dev';

const routes = [
  ['PUT', '/api/team', undefined],
  ['POST', '/api/team/invites', undefined],
  ['PATCH', '/api/team/members/tm-2', undefined],
  ['POST', acceptRoute, teamOrigin],
] as const;

test('Equipe indica o campo com tipo inválido sem alterar o banco', async (t) => {
  const { call, totalChanges } = await teamFixture(t);
  const before = totalChanges();

  for (const [method, route, body, field, origin] of [
    ['PUT', '/api/team', { name: 5, slug: 'equipe-um' }, 'name', undefined],
    ['PUT', '/api/team', { name: 'Equipe', slug: ['a'] }, 'slug', undefined],
    [
      'PUT',
      '/api/team',
      { name: 'Equipe', slug: 'nova-equipe', confirmSlugChange: 'sim' },
      'confirmSlugChange',
      undefined,
    ],
    ['POST', '/api/team/invites', { email: ['a@b.co'] }, 'email', undefined],
    ['POST', '/api/team/invites', { all_workspaces: 1 }, 'all_workspaces', undefined],
    ['POST', '/api/team/invites', { workspace_ids: 'clienta' }, 'workspace_ids', undefined],
    ['PATCH', '/api/team/members/tm-2', { role: 1 }, 'role', undefined],
    ['PATCH', '/api/team/members/tm-2', { workspace_ids: [1] }, 'workspace_ids.0', undefined],
    ['POST', acceptRoute, { password: 12345678 }, 'password', teamOrigin],
    ['POST', acceptRoute, { password: 'senha-forte-1', name: 7 }, 'name', teamOrigin],
  ] as const) {
    const response = await call(method, route, body, origin);
    assert.equal(response.status, 400, `${method} ${route} (${field})`);
    assert.deepEqual(await response.json(), {
      error: `Confira o campo “${field}”.`,
      code: 'INVALID_BODY',
    });
    assert.equal(totalChanges(), before, `${method} ${route} (${field})`);
  }
});

test('Equipe recusa JSON malformado, lista no lugar de objeto e corpo acima de 32 KiB', async (t) => {
  const { call, raw, totalChanges } = await teamFixture(t);
  const before = totalChanges();

  for (const [method, route, origin] of routes) {
    const malformed = await raw(method, route, '{"name":', origin);
    assert.equal(malformed.status, 400, `${method} ${route} malformed`);
    assert.deepEqual(await malformed.json(), {
      error: 'Envie um corpo com JSON válido.',
      code: 'INVALID_JSON',
    });

    const list = await raw(method, route, '[]', origin);
    assert.equal(list.status, 400, `${method} ${route} list`);
    assert.deepEqual(await list.json(), {
      error: 'O corpo da requisição tem formato inválido.',
      code: 'INVALID_BODY',
    });

    const tooLarge = await call(method, route, { extra: 'é'.repeat(16_384) }, origin);
    assert.equal(tooLarge.status, 413, `${method} ${route} too large`);
    assert.deepEqual(await tooLarge.json(), {
      error: 'Conteúdo maior que o limite permitido.',
      code: 'BODY_TOO_LARGE',
    });
    assert.equal(totalChanges(), before, `${method} ${route}`);
  }
});

test('Equipe mantém as regras de papel, negócios, nome e aceite de convite', async (t) => {
  const { db, call, totalChanges } = await teamFixture(t);

  const before = totalChanges();
  for (const [body, error] of [
    [{ role: 'chefe' }, 'Escolha o que a pessoa faz.'],
    [{ role: 'member' }, 'Escolha o que a pessoa faz.'],
    [
      { role: 'admin', all_workspaces: false, workspace_ids: [' ', ''] },
      'Selecione pelo menos um negócio ou marque "Todos os negócios".',
    ],
    [{ role: 'admin' }, 'Selecione pelo menos um negócio ou marque "Todos os negócios".'],
    [
      { role: 'admin', all_workspaces: false, workspace_ids: ['clienta', 'clienta'] },
      'Há negócios repetidos na seleção.',
    ],
    [
      { role: 'admin', all_workspaces: true, workspace_ids: ['clienta'] },
      'Quando escolher "Todos os negócios", não informe negócios específicos.',
    ],
  ] as const) {
    const response = await call('PATCH', '/api/team/members/tm-2', body);
    assert.equal(response.status, 400);
    assert.equal(((await response.json()) as { error: string }).error, error);
  }
  const shortName = await call('PUT', '/api/team', { name: 'E', slug: 'equipe-um' });
  assert.equal(shortName.status, 400);
  assert.equal(
    ((await shortName.json()) as { error: string }).error,
    'O nome da equipe deve ter entre 2 e 80 caracteres.',
  );
  assert.equal(totalChanges(), before);

  const member = await call('PATCH', '/api/team/members/tm-2', {
    role: 'admin',
    all_workspaces: false,
    workspace_ids: [' clienta '],
    extra: 'ignorado',
  });
  assert.equal(member.status, 200);
  assert.deepEqual(
    db.sqlite
      .prepare('SELECT workspace_id FROM team_member_workspaces WHERE team_member_id=?')
      .all('tm-2')
      .map((row) => ({ ...row })),
    [{ workspace_id: 'clienta' }],
  );
  assert.deepEqual(
    {
      ...db.sqlite.prepare('SELECT role, all_workspaces FROM team_members WHERE id=?').get('tm-2'),
    },
    { role: 'admin', all_workspaces: 0 },
  );

  const renamed = await call('PUT', '/api/team', { name: ' Equipe Dois ', slug: 'equipe-um' });
  assert.equal(renamed.status, 200);
  assert.equal(((await renamed.json()) as { team: { name: string } }).team.name, 'Equipe Dois');

  const accepted = await call(
    'POST',
    acceptRoute,
    { password: 'senha-forte-1', name: ' Carla ' },
    teamOrigin,
  );
  assert.equal(accepted.status, 200);
  assert.deepEqual(
    { ...db.sqlite.prepare('SELECT name FROM users WHERE email=?').get('convidada@pazo.example') },
    { name: 'Carla' },
  );
});

test('O convite diz para que a pessoa foi chamada', () => {
  assert.equal(invitePurpose('viewer', ['Clínica Viva'], false), 'para acompanhar Clínica Viva');
  assert.equal(invitePurpose('admin', ['A', 'B'], false), 'para cuidar de A e B');
  assert.equal(invitePurpose('admin', ['A', 'B', 'C'], false), 'para cuidar de 3 negócios');
  assert.equal(invitePurpose('viewer', ['A'], true), 'para acompanhar todos os negócios');
});
