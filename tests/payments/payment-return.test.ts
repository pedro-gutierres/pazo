import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../../src/index';
import type { Env } from '../../src/shared/types';
import { testDb } from '../helpers/fixtures';

function env(t: test.TestContext): Env {
  const db = testDb(t);
  return { DB: db as unknown as D1Database, APP_BASE_DOMAIN: 'pazo.dev' } as Env;
}

const visit = (e: Env, pathname: string) =>
  worker.fetch(new Request(`https://pazo.dev${pathname}`), e, {
    waitUntil: () => {},
    passThroughOnException: () => {},
  } as unknown as ExecutionContext);

test('quem paga pelo link volta para uma página do Pazo que manda voltar para a conversa', async (t) => {
  const e = env(t);
  const pages: Array<[string, RegExp]> = [
    ['/pagamento/concluido', /Pagamento feito/],
    ['/pagamento/nao-concluido', /não foi concluído/],
    ['/pagamento/pendente', /Falta pouco/],
  ];
  for (const [pathname, text] of pages) {
    const response = await visit(e, `${pathname}?external_reference=abc&status=approved`);
    assert.equal(response.status, 200, pathname);
    assert.match(response.headers.get('content-type') ?? '', /text\/html/);
    const html = await response.text();
    assert.match(html, text);
    assert.match(html, /conversa/);
    assert.doesNotMatch(html, /abc/, 'nada do que veio na URL aparece na página');
  }
  const unknown = await visit(e, '/pagamento/qualquer');
  assert.notEqual(unknown.status, 200, 'endereço desconhecido segue o caminho normal do site');
});
