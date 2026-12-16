import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import * as v from 'valibot';
import { defineRoute, responseOf } from '../../src/shared/api-contract';

const scope = globalThis as any;
scope.window ??= {};
scope.location ??= new URL('https://pazo.dev/loja/pizza');
const { callApi } = await import('../../src/client/core/api-client');

const rename = defineRoute({
  method: 'PUT',
  path: '/api/shelf/:id',
  query: v.object({ page: v.optional(v.string()) }),
  body: v.object({ name: v.string() }),
  response: responseOf<{ ok: boolean }>(),
});
const list = defineRoute({
  method: 'GET',
  path: '/api/shelf',
  response: responseOf<{ names: string[] }>(),
});
const upload = defineRoute({
  method: 'POST',
  path: '/api/shelf/photo',
  multipart: true,
  response: responseOf<{ ok: boolean }>(),
});

function stubFetch(t: TestContext, respond: () => Response) {
  const calls: { url: string; init: RequestInit & { headers: Headers } }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: any) => {
    calls.push({ url, init });
    return respond();
  });
  return calls;
}

test('A chamada monta método, endereço, corpo e cabeçalhos pelo contrato', async (t) => {
  const calls = stubFetch(t, () => Response.json({ ok: true }));
  const signal = new AbortController().signal;
  const result = await callApi(rename, {
    params: { id: 'a/b' },
    query: { page: 2 },
    body: { name: 'Pão' },
    workspaceSlug: 'pizza',
    headers: { 'Idempotency-Key': 'k1' },
    keepalive: true,
    signal,
  });
  assert.deepEqual(result, { ok: true });
  const [{ url, init }] = calls;
  assert.equal(url, '/api/shelf/a%2Fb?page=2');
  assert.equal(init.method, 'PUT');
  assert.equal(init.body, '{"name":"Pão"}');
  assert.equal(init.signal, signal);
  assert.equal(init.keepalive, true);
  assert.equal(init.headers.get('content-type'), 'application/json');
  assert.equal(init.headers.get('x-requested-with'), 'Pazo');
  assert.equal(init.headers.get('x-workspace-slug'), 'pizza');
  assert.equal(init.headers.get('idempotency-key'), 'k1');
});

test('Sem corpo não há tipo de conteúdo, e arquivo segue como formulário', async (t) => {
  const calls = stubFetch(t, () => Response.json({ ok: true, names: [] }));
  await callApi(list);
  assert.equal(calls[0].init.body, undefined);
  assert.equal(calls[0].init.headers.has('content-type'), false);
  const form = new FormData();
  await callApi(upload, { body: form });
  assert.equal(calls[1].init.body, form);
  assert.equal(calls[1].init.headers.has('content-type'), false);
});

test('A recusa vira erro com a mensagem, o código e os dados da resposta', async (t) => {
  const payload = { error: 'Já existe.', code: 'TAKEN', impact: 3 };
  stubFetch(t, () => Response.json(payload, { status: 409 }));
  await assert.rejects(callApi(list), {
    name: 'ApiError',
    message: 'Já existe.',
    status: 409,
    code: 'TAKEN',
    payload,
  });
});

test('Resposta sem JSON usa a mensagem da tela, com sucesso ou recusa', async (t) => {
  for (const status of [200, 502]) {
    stubFetch(t, () => new Response('<html>', { status }));
    await assert.rejects(callApi(list, { fallbackError: 'Tente de novo.' }), {
      name: 'ApiError',
      message: 'Tente de novo.',
      status,
    });
    t.mock.restoreAll();
  }
});
