import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import worker from '../../src/index';
import { createSessionToken, hashPassword } from '../../src/account/auth';
import type { Env } from '../../src/shared/types';
import type { MockD1Database } from './d1-mock';
import { type BusinessFixture, seedBusiness, seedUser, testDb } from './fixtures';

export const TEST_ORIGIN = 'https://pazo.test';

/** Chamada à API com a sessão já aberta no negócio. */
export type SignedCall = (method: string, path: string, body?: unknown) => Promise<Response>;

/** Ambiente com as variáveis da Meta, para conexões, webhooks e envios com dublês. */
export function metaEnv(db: MockD1Database, overrides: Partial<Env> = {}): Env {
  return {
    DB: db as unknown as D1Database,
    INBOX: { send: async () => {}, sendBatch: async () => {} } as unknown as Env['INBOX'],
    META_APP_ID: '123456789012345',
    META_APP_SECRETS: 'meta_app_secret_primary',
    META_EMBEDDED_CONFIG_ID: '987654321098765',
    META_IG_CONFIG_ID: '500',
    META_IG_PAGE_CONFIG_ID: '600',
    META_IG_REDIRECT_URI: `${TEST_ORIGIN}/api/channels/instagram/callback`,
    IG_VERIFY_TOKEN: 'ig_verify',
    WA_VERIFY_TOKEN: 'wa_verify',
    AUTH_SECRET: 'test_auth_secret_for_unit_tests_32chars',
    TOKEN_ENCRYPTION_KEY: 'test_token_aes_key_for_unit_tests_32',
    GRAPH_VERSION: 'v26.0',
    ANTHROPIC_API_KEY: 'sk-ant-test',
    CLAUDE_MODEL: 'mock',
    ...overrides,
  } as Env;
}

function signedCall(env: Env, cookie: string): SignedCall {
  return (method, path, body) => {
    const form = body instanceof FormData;
    return worker.fetch(
      new Request(`${TEST_ORIGIN}${path}`, {
        method,
        headers: {
          cookie,
          origin: TEST_ORIGIN,
          'X-Requested-With': 'Pazo',
          ...(body === undefined || form ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
      }),
      env,
    );
  };
}

/** Sessão do dono direto no negócio, sem passar pela tela de login. */
export async function ownerCall(
  env: Env,
  db: MockD1Database,
  workspaceId: string,
): Promise<SignedCall> {
  const owner = db.sqlite
    .prepare(
      'SELECT u.id,u.email,u.name FROM users u JOIN tenants t ON t.owner_user_id=u.id WHERE t.id=?',
    )
    .get(workspaceId) as { id: number; email: string; name: string };
  const token = await createSessionToken(
    { userId: owner.id, tenantId: workspaceId, email: owner.email, name: owner.name, role: 'user' },
    env.AUTH_SECRET!,
  );
  return signedCall(env, `auth_session=${token}`);
}

/** Entra com e-mail e senha e abre o negócio, pelo mesmo caminho da tela de login. */
export async function signIn(
  env: Env,
  credentials: { email: string; password: string },
  workspaceSlug: string,
): Promise<{ cookie: string; call: SignedCall }> {
  const login = await worker.fetch(
    new Request(`${TEST_ORIGIN}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(credentials),
    }),
    env,
  );
  assert.equal(login.status, 200, await login.clone().text());
  const { user } = (await login.json()) as { user: { slug: string } };
  const firstCookie = login.headers.get('set-cookie')!.split(';')[0]!;
  const enter = await worker.fetch(
    new Request(`${TEST_ORIGIN}/${user.slug}/${workspaceSlug}`, {
      headers: { 'X-Requested-With': 'Pazo', cookie: firstCookie },
    }),
    env,
  );
  assert.equal(enter.status, 200);
  const cookie = enter.headers.get('set-cookie')?.split(';')[0] || firstCookie;
  return { cookie, call: signedCall(env, cookie) };
}

/** Loja por link "bela", da Bia, com a sessão aberta, ao lado de um negócio de outra dona. */
export async function signedInStore(t: TestContext, business: Partial<BusinessFixture> = {}) {
  const db = testDb(t);
  const password = 'secret123';
  const owner = {
    email: 'bia@bela.test',
    name: 'Bia',
    passwordHash: await hashPassword(password),
  };
  seedBusiness(db.sqlite, {
    id: 'bela',
    name: 'Bela Cursos',
    preset: 'link_sales',
    owner,
    ...business,
  });
  seedBusiness(db.sqlite, { id: 'outra', name: 'Outra Escola', preset: 'link_sales' });
  const env = metaEnv(db);
  const session = await signIn(env, { email: owner.email, password }, 'bela');
  return { db, env, ...session };
}

/**
 * Pessoa nova no negócio, já com a sessão aberta. Quem cuida e quem só acompanha entram pela equipe do dono, no
 * endereço dela, com acesso só a este negócio.
 */
export async function roleSession(
  db: MockD1Database,
  env: Env,
  role: 'owner' | 'admin' | 'viewer',
  workspaceId = 'a',
) {
  const { sqlite } = db;
  const email = `${role}-${workspaceId}@pazo.example`;
  const userId = seedUser(sqlite, workspaceId, { email, name: role });
  const setOwner = (ownerId: number) =>
    sqlite.prepare('UPDATE tenants SET owner_user_id=? WHERE id=?').run(ownerId, workspaceId);
  let team: { id: string; slug: string } | undefined;
  if (role === 'owner') setOwner(userId);
  else {
    let ownerId = sqlite.prepare('SELECT owner_user_id FROM tenants WHERE id=?').get(workspaceId)
      ?.owner_user_id as number | null;
    if (!ownerId) {
      ownerId = seedUser(sqlite, workspaceId, { email: `dono-${workspaceId}@pazo.example` });
      setOwner(ownerId);
    }
    sqlite
      .prepare('INSERT OR IGNORE INTO account_teams(id,owner_user_id,name,slug) VALUES(?,?,?,?)')
      .run(`team-${ownerId}`, ownerId, `Equipe ${workspaceId}`, `equipe-${workspaceId}`);
    team = sqlite
      .prepare('SELECT id,slug FROM account_teams WHERE owner_user_id=?')
      .get(ownerId) as {
      id: string;
      slug: string;
    };
    const memberId = `tm-${team.id}-${userId}`;
    sqlite
      .prepare('INSERT INTO team_members(id,team_id,user_id,role,all_workspaces) VALUES(?,?,?,?,0)')
      .run(memberId, team.id, userId, role);
    sqlite
      .prepare('INSERT INTO team_member_workspaces(team_member_id,workspace_id) VALUES(?,?)')
      .run(memberId, workspaceId);
  }
  const token = await createSessionToken(
    {
      userId,
      tenantId: workspaceId,
      ...(team ? { teamId: team.id } : {}),
      email,
      name: role,
      role: 'user',
    },
    env.AUTH_SECRET!,
  );
  const origin = team ? `https://${team.slug}.pazo.dev` : TEST_ORIGIN;
  return (path: string, method = 'GET', body?: object, idempotencyKey?: string) =>
    worker.fetch(
      new Request(origin + path, {
        method,
        body: body && JSON.stringify(body),
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: 'auth_session=' + token,
          'content-type': 'application/json',
          'X-Workspace-Id': workspaceId,
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
      }),
      env,
    );
}
