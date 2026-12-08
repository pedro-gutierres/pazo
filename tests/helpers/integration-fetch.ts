import fs from 'node:fs';
import path from 'node:path';
import type { FetchLike } from '../../src/integrations';

// `fetch` falso das integrações: casa método + URL com respostas gravadas. Chamada não
// prevista falha o teste (em `assertDone`), mesmo que o código engula o erro.

export interface RecordedResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface RecordedRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
}

export interface ExpectedCall {
  method: string;
  url: string | RegExp;
  respond: RecordedResponse | ((request: RecordedRequest) => RecordedResponse);
  /** Quantas vezes a resposta pode ser usada (padrão 1). */
  times?: number;
}

/** Resposta gravada de `tests/fixtures/integrations/<serviço>/<nome>.json`. */
export function integrationFixture(provider: string, name: string): RecordedResponse {
  const file = path.resolve('tests/fixtures/integrations', provider, `${name}.json`);
  return JSON.parse(fs.readFileSync(file, 'utf8')) as RecordedResponse;
}

export function fakeIntegrationFetch(expected: ExpectedCall[]) {
  const pending = expected.map((call) => ({ ...call, left: call.times ?? 1 }));
  const calls: RecordedRequest[] = [];
  const unexpected: string[] = [];

  const fetch: FetchLike = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = typeof init?.body === 'string' ? init.body : null;
    const request = { method, url, headers, body };
    calls.push(request);
    const match = pending.find(
      (call) =>
        call.left > 0 &&
        call.method === method &&
        (typeof call.url === 'string' ? call.url === url : call.url.test(url)),
    );
    if (!match) {
      unexpected.push(`${method} ${url}`);
      throw new Error(`Chamada não prevista: ${method} ${url}`);
    }
    match.left--;
    const recorded = typeof match.respond === 'function' ? match.respond(request) : match.respond;
    return new Response(
      recorded.body === undefined
        ? null
        : typeof recorded.body === 'string'
          ? recorded.body
          : JSON.stringify(recorded.body),
      {
        status: recorded.status ?? 200,
        headers: { 'content-type': 'application/json', ...recorded.headers },
      },
    );
  };

  return {
    fetch,
    calls,
    /** Confere que não houve chamada fora do roteiro e que as obrigatórias aconteceram. */
    assertDone(options: { allowUnused?: boolean } = {}) {
      if (unexpected.length) throw new Error(`Chamadas não previstas:\n${unexpected.join('\n')}`);
      const unused = pending.filter((call) => call.left > 0 && call.times === undefined);
      if (!options.allowUnused && unused.length)
        throw new Error(
          `Chamadas esperadas que não aconteceram: ${unused.map((c) => c.url).join(', ')}`,
        );
    },
  };
}
