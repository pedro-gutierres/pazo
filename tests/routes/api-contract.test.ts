import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as v from 'valibot';
import { defineRoute, matchRoutePath, responseOf, routeUrl } from '../../src/shared/api-contract';
import {
  matchRoute,
  readRouteBody,
  readRouteQuery,
  routeResponse,
  unmatchedRoute,
} from '../../src/routes/route-io';

const item = defineRoute({
  method: 'PATCH',
  path: '/api/shelf/:shelfId/items/:itemId',
  query: v.object({ notify: v.optional(v.picklist(['yes', 'no'])), q: v.optional(v.string()) }),
  body: v.object({ name: v.string() }),
  bodyLimit: 64,
  response: responseOf<{ ok: boolean }>(),
});
const shelf = defineRoute({
  method: 'GET',
  path: '/api/shelf',
  response: responseOf<{ ok: boolean }>(),
});

const request = (method: string, path: string, body?: string) =>
  new Request('https://pazo.dev' + path, { method, body });

test('O endereço sai do contrato com os valores escapados e sem parâmetro vazio', () => {
  assert.equal(
    routeUrl(item, {
      params: { shelfId: 'a/b', itemId: 7 },
      query: { notify: 'yes', q: 'pão & café' },
    }),
    '/api/shelf/a%2Fb/items/7?notify=yes&q=p%C3%A3o+%26+caf%C3%A9',
  );
  assert.equal(
    routeUrl(item, { params: { shelfId: 'a', itemId: 'b' }, query: { q: undefined } }),
    '/api/shelf/a/items/b',
  );
  assert.equal(routeUrl(shelf), '/api/shelf');
});

test('O caminho recebido devolve os parâmetros e recusa o que não é da rota', () => {
  assert.deepEqual(matchRoutePath(item.path, '/api/shelf/a%2Fb/items/7'), {
    shelfId: 'a/b',
    itemId: '7',
  });
  assert.deepEqual(matchRoutePath(shelf.path, '/api/shelf'), {});
  for (const path of [
    '/api/shelf/a/items',
    '/api/shelf/a/items/',
    '/api/shelf/a/items/7/x',
    '/api/shelf/a/other/7',
    '/api/shelf/%E0%A4%A/items/7',
  ])
    assert.equal(matchRoutePath(item.path, path), null, path);
});

test('A rota só atende o método do contrato', () => {
  const url = new URL('https://pazo.dev/api/shelf');
  assert.deepEqual(matchRoute(shelf, request('GET', '/api/shelf'), url), {});
  assert.equal(matchRoute(shelf, request('POST', '/api/shelf', '{}'), url), null);
});

test('A consulta vale pelo contrato: primeiro valor, extras ignorados e erro com o campo', () => {
  const read = (search: string) => readRouteQuery(item, new URL('https://pazo.dev/x' + search));
  assert.deepEqual(read('?notify=yes&notify=no&other=1'), { notify: 'yes' });
  assert.deepEqual(read(''), {});
  assert.throws(() => read('?notify=talvez'), {
    status: 400,
    code: 'INVALID_QUERY',
    message: 'Confira o campo “notify”.',
  });
});

test('O corpo é lido com o esquema e o limite do contrato', async () => {
  const read = (body: string) => readRouteBody(item, request('PATCH', '/x', body));
  assert.deepEqual(await read('{"name":"Pão","extra":1}'), { name: 'Pão' });
  await assert.rejects(read('{"name":1}'), { status: 400, code: 'INVALID_BODY' });
  await assert.rejects(read(`{"name":"${'x'.repeat(64)}"}`), {
    status: 413,
    code: 'BODY_TOO_LARGE',
  });
});

test('A resposta leva o JSON, o status e os cabeçalhos pedidos', async () => {
  const response = routeResponse(shelf, { ok: true }, 201, { 'Cache-Control': 'no-store' });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(await response.json(), { ok: true });
});

test('Grupos com rotas de mesmo nome atendem cada um o seu endereço', () => {
  const answer = (method: string, path: string) =>
    unmatchedRoute(
      [{ open: shelf }, { open: item }],
      request(method, path),
      new URL('https://pazo.dev' + path),
    )?.status ?? null;
  assert.equal(answer('GET', '/api/shelf'), null);
  assert.equal(answer('PATCH', '/api/shelf/a/items/b'), null);
  assert.equal(answer('DELETE', '/api/shelf'), 405);
  assert.equal(answer('GET', '/api/other'), 404);
});

test('Cada rota é declarada uma vez só, e as rotas leem o corpo pelo contrato', () => {
  const files = fs
    .readdirSync('src', { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .map((file) => ({ file, code: fs.readFileSync(`src/${file}`, 'utf8') }));
  const declared = files.flatMap(({ code }) =>
    [...code.matchAll(/defineRoute\(\{\s*method: '(\w+)',\s*path:\s*'([^']+)'/g)].map(
      ([, method, path]) => `${method} ${path.replace(/:\w+/g, ':id')}`,
    ),
  );
  assert.ok(declared.length > 100, `só achei ${declared.length} rotas`);
  const repeated = declared.filter((route, index) => declared.indexOf(route) !== index);
  assert.deepEqual(repeated, []);

  // O aviso do Mercado Pago vem de fora do painel e não faz parte do contrato.
  const direct = files
    .filter(
      ({ file, code }) => file.startsWith('routes/') && /\bread(?:Optional)?JsonBody\(/.test(code),
    )
    .map(({ file }) => file);
  assert.deepEqual(direct.sort(), ['routes/integrations-webhook-routes.ts', 'routes/route-io.ts']);
});
