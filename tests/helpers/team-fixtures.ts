import type { TestContext } from 'node:test';
import { createTestBusinessFor } from './workspace-create';
import assert from 'node:assert/strict';
import worker from '../../src/index';
import type { Env } from '../../src/shared/types';
import type { MockD1Database } from './d1-mock';
import { testDb } from './fixtures';
import { createTestEnv, registerTestAccount } from './registration-fixtures';

export const teamEnv = (db: MockD1Database, overrides: Partial<Env> = {}) =>
  createTestEnv(db, { APP_BASE_DOMAIN: 'pazo.dev', ...overrides });

export async function registerOwner(env: Env, email: string) {
  const res = await registerTestAccount(env, email, undefined, 'https://pazo.dev');
  assert.equal(res.status, 201);
  const { userSlug } = (await res.json()) as { userSlug: string };
  return { cookie: res.headers.get('set-cookie')!.split(';')[0], userSlug };
}

export async function createWorkspace(env: Env, cookie: string, name: string) {
  return createTestBusinessFor(env, cookie, name, undefined, {
    agenda: true,
    crm: true,
    followup: true,
    tracking: true,
  });
}

export async function inviteFixture(t: TestContext, slug: string) {
  const db = testDb(t);
  const env = teamEnv(db);
  const owner = await registerOwner(env, `dona-${slug}@pazo.dev`);
  const workspace = await createWorkspace(env, owner.cookie, 'Studio');
  const headers = {
    'X-Requested-With': 'Pazo',
    'content-type': 'application/json',
    cookie: owner.cookie,
  };
  const api = (route: string, method: string, body?: object) =>
    worker.fetch(
      new Request(`https://pazo.dev${route}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      }),
      env,
    );
  assert.equal((await api('/api/team', 'PUT', { name: 'Equipe', slug })).status, 201);
  const invite = async (email: string) => {
    const response = await api('/api/team/invites', 'POST', {
      name: 'Convidada',
      email,
      role: 'viewer',
      all_workspaces: true,
    });
    assert.equal(response.status, 201);
    return (await response.json()) as { inviteUrl: string; invite: { id: string } };
  };
  const accept = (inviteUrl: string) => {
    const url = new URL(inviteUrl);
    return worker.fetch(
      new Request(`${url.origin}/api/team/invite/${url.pathname.split('/').at(-1)}/accept`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'password123' }),
      }),
      env,
    );
  };
  /** Roda `action` logo depois da leitura cujo SQL casa com `pattern`, uma vez só. */
  const afterRead = (pattern: RegExp, action: () => Promise<void>) => {
    const prepare = db.prepare.bind(db);
    db.prepare = (sql: string) => {
      const statement = prepare(sql);
      if (!pattern.test(sql)) return statement;
      db.prepare = prepare;
      const bind = statement.bind.bind(statement);
      statement.bind = (...values: unknown[]) => {
        const bound = bind(...values);
        const first = bound.first.bind(bound);
        bound.first = (async (column?: string) => {
          const row = await first(column);
          await action();
          return row;
        }) as typeof bound.first;
        return bound;
      };
      return statement;
    };
  };
  const count = (sql: string) => Number(db.sqlite.prepare(sql).get()?.n);
  return { db, workspace, api, invite, accept, afterRead, count };
}
