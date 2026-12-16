import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../src/index';
import { MockD1Database } from '../helpers/d1-mock';
import { createSessionToken, makeSessionCookie } from '../../src/account/auth';
import { createTestEnv } from '../helpers/registration-fixtures';

test('Global error boundary catches unhandled worker exceptions and returns friendly 500', async () => {
  const db = new MockD1Database();
  const env = createTestEnv(db);
  const brokenDbEnv = {
    ...env,
    DB: {
      prepare: () => {
        throw new Error('Simulated D1 connection error');
      },
    } as any,
  };

  // Page request to "/" throws in publishedOffers(env.DB) -> returns 500 HTML
  const pageRes = await worker.fetch(new Request('https://pazo.test/'), brokenDbEnv);
  assert.equal(pageRes.status, 500);
  assert.equal(pageRes.headers.get('content-type'), 'text/html; charset=utf-8');
  const pageHtml = await pageRes.text();
  assert.ok(pageHtml.includes('Instabilidade temporária'));

  // Authenticated API request throws when accessing DB -> returns 500 JSON
  const token = await createSessionToken(
    {
      userId: 1,
      userSlug: 'u_test',
      tenantId: 't1',
      activeWorkspaceSlug: 'ws1',
      email: 'a@b.com',
      name: 'User',
      role: 'user',
    },
    env.AUTH_SECRET,
  );
  const apiRes = await worker.fetch(
    new Request('https://pazo.test/api/business/config', {
      headers: {
        'X-Requested-With': 'Pazo',
        cookie: makeSessionCookie(token, false),
        'X-Workspace-Slug': 'ws1',
      },
    }),
    brokenDbEnv,
  );
  assert.equal(apiRes.status, 500);
  assert.equal(apiRes.headers.get('content-type'), 'application/json; charset=utf-8');
  const apiJson = (await apiRes.json()) as any;
  assert.equal(apiJson.code, 'INTERNAL_ERROR');
});
