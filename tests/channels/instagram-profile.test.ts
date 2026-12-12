import assert from 'node:assert/strict';
import test from 'node:test';
import { getInstagramContact } from '../../src/channels/instagram/instagram-profile';

function withGraph(
  handler: (path: string, token: string) => { status: number; body: unknown },
  run: () => Promise<void>,
) {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const token = String(new Headers(init?.headers).get('authorization')).replace('Bearer ', '');
    calls.push(`${token} ${url.pathname.replace(/^\/v\d+\.\d+/, '')}`);
    const { status, body } = handler(url.pathname.replace(/^\/v\d+\.\d+/, ''), token);
    return Response.json(body, { status });
  };
  return run()
    .then(() => calls)
    .finally(() => {
      globalThis.fetch = original;
    });
}

test('conexão pelo Instagram: o nome vem com a chave da conexão', async () => {
  const calls = await withGraph(
    () => ({ status: 200, body: { name: 'Alice', username: 'palice.z' } }),
    async () => {
      assert.deepEqual(await getInstagramContact('user-key', '205', '178'), {
        name: 'Alice',
        username: 'palice.z',
      });
    },
  );
  assert.equal(calls.length, 1);
});

test('conexão pelo Facebook: com recusa, busca o nome com a chave da Página certa', async () => {
  const calls = await withGraph(
    (path, token) => {
      if (path === '/205' && token === 'user-key')
        return { status: 400, body: { error: { code: 100 } } };
      if (path === '/me/assigned_pages')
        return {
          status: 200,
          body: {
            data: [
              { id: '1', access_token: 'other-page', instagram_business_account: { id: '999' } },
              { id: '760', instagram_business_account: { id: '178' } },
            ],
          },
        };
      if (path === '/760') return { status: 200, body: { access_token: 'page-key' } };
      if (path === '/205' && token === 'page-key')
        return { status: 200, body: { username: 'palice.z' } };
      return { status: 500, body: {} };
    },
    async () => {
      assert.deepEqual(await getInstagramContact('user-key', '205', '178'), {
        name: null,
        username: 'palice.z',
      });
    },
  );
  assert.ok(!calls.some((call) => call.startsWith('other-page')));
});

test('sem Página ligada, o nome fica vazio sem quebrar o atendimento', async () => {
  await withGraph(
    (path) =>
      path === '/me/assigned_pages' || path === '/me/accounts'
        ? { status: 200, body: { data: [] } }
        : { status: 400, body: { error: { code: 100 } } },
    async () => {
      assert.deepEqual(await getInstagramContact('user-key', '205', '178'), {
        name: null,
        username: null,
      });
    },
  );
});
