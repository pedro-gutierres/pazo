import test from 'node:test';
import assert from 'node:assert/strict';
import { array, nullish, number, object, optional, pipe, record, string, trim } from 'valibot';
import { AppError } from '../../src/shared/errors';
import {
  readJsonBody,
  readOptionalJsonBody,
  timingSafeEqual,
  verifyWebhookToken,
} from '../../src/shared/http';

test('timingSafeEqual compara strings idênticas, diferentes e tamanhos distintos corretamente', async () => {
  assert.equal(await timingSafeEqual('segredo-123', 'segredo-123'), true);
  assert.equal(await timingSafeEqual('segredo-123', 'segredo-124'), false);
  assert.equal(await timingSafeEqual('curto', 'muito-mais-longo'), false);
  assert.equal(await timingSafeEqual('', ''), true);
  assert.equal(await timingSafeEqual('', 'a'), false);
});

test('verifyWebhookToken valida tokens de webhook em tempo constante e rejeita vazios', async () => {
  assert.equal(await verifyWebhookToken('meta-verify-token', 'meta-verify-token'), true);
  assert.equal(await verifyWebhookToken('  meta-verify-token  ', 'meta-verify-token '), true);
  assert.equal(await verifyWebhookToken('meta-verify-token', 'outro-token'), false);
  assert.equal(await verifyWebhookToken('', 'meta-verify-token'), false);
  assert.equal(await verifyWebhookToken('   ', '   '), false);
  assert.equal(await verifyWebhookToken(null, 'meta-verify-token'), false);
  assert.equal(await verifyWebhookToken('meta-verify-token', undefined), false);
});

const jsonRequest = (body?: BodyInit) =>
  new Request('https://pazo.test/api/test', { method: 'POST', body });

test('Leitura JSON devolve a saída do esquema e aceita o corpo no limite exato de bytes', async () => {
  const schema = object({ name: pipe(string(), trim()), count: optional(number(), 1) });
  const text = JSON.stringify({ name: '  Lívia  ', ignored: true });
  const max = new TextEncoder().encode(text).byteLength;
  assert.deepEqual(await readJsonBody(jsonRequest(text), schema, max), { name: 'Lívia', count: 1 });
});

test('Leitura JSON rejeita sintaxe inválida, corpo vazio e UTF-8 inválido com erro 400', async () => {
  const schema = object({ name: string() });
  const invalidUtf8 = new Uint8Array([0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]);
  for (const body of ['{"name":', undefined, invalidUtf8]) {
    await assert.rejects(readJsonBody(jsonRequest(body), schema, 100), {
      name: 'AppError',
      status: 400,
      code: 'INVALID_JSON',
      message: 'Envie um corpo com JSON válido.',
    });
  }
});

test('Leitura JSON aponta o campo inválido em português sem reproduzir o valor enviado', async () => {
  const schema = object({ members: array(object({ name: string() })) });
  const body = JSON.stringify({ members: [{ name: ['valor privado'] }] });
  await assert.rejects(readJsonBody(jsonRequest(body), schema, 100), {
    name: 'AppError',
    status: 400,
    code: 'INVALID_BODY',
    message: 'Confira o campo “members.0.name”.',
  });
  await assert.rejects(readJsonBody(jsonRequest('null'), schema, 100), {
    name: 'AppError',
    status: 400,
    code: 'INVALID_BODY',
    message: 'O corpo da requisição tem formato inválido.',
  });
  for (const list of ['[]', '[{"name":"Lívia"}]'])
    await assert.rejects(
      readJsonBody(jsonRequest(list), object({ name: optional(string()) }), 100),
      {
        name: 'AppError',
        status: 400,
        code: 'INVALID_BODY',
        message: 'O corpo da requisição tem formato inválido.',
      },
    );
  const nested = object({
    profile: nullish(object({ name: optional(string()) })),
    members: optional(array(object({ name: optional(string()) }))),
    targets: optional(record(string(), string())),
  });
  for (const [body, field] of [
    ['{"profile":[]}', 'profile'],
    ['{"members":[{"name":"Ana"},[]]}', 'members.1'],
    ['{"targets":[]}', 'targets'],
  ])
    await assert.rejects(readJsonBody(jsonRequest(body), nested, 100), {
      name: 'AppError',
      status: 400,
      code: 'INVALID_BODY',
      message: `Confira o campo “${field}”.`,
    });
  assert.deepEqual(
    await readJsonBody(jsonRequest('{"profile":null,"members":[{"name":"Ana"}]}'), nested, 100),
    { profile: null, members: [{ name: 'Ana' }] },
  );
  assert.deepEqual(await readJsonBody(jsonRequest('[1,2]'), array(number()), 100), [1, 2]);
});

test('Leitura JSON interrompe o fluxo ao exceder o limite de bytes e responde 413', async () => {
  const body = JSON.stringify({ name: 'Lívia' });
  const bytes = new TextEncoder().encode(body);
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 8));
      controller.enqueue(bytes.subarray(8));
    },
    cancel() {
      cancelled = true;
      throw new Error('Origem já encerrada');
    },
  });
  const request = new Request('https://pazo.test/api/test', {
    method: 'POST',
    body: stream,
    duplex: 'half',
  });
  await assert.rejects(readJsonBody(request, object({ name: string() }), body.length), {
    name: 'AppError',
    status: 413,
    code: 'BODY_TOO_LARGE',
    message: 'Conteúdo maior que o limite permitido.',
  });
  assert.equal(cancelled, true);
  assert.equal(stream.locked, false);
});

test('Leitura JSON deixa falhas inesperadas do fluxo chegarem ao tratamento interno', async () => {
  const failure = new RangeError('Falha da origem');
  const stream = new ReadableStream({
    start(controller) {
      controller.error(failure);
    },
  });
  const request = new Request('https://pazo.test/api/test', {
    method: 'POST',
    body: stream,
    duplex: 'half',
  });
  await assert.rejects(readJsonBody(request, object({ name: string() }), 100), (error) => {
    assert.equal(error, failure);
    assert.equal(error instanceof AppError, false);
    return true;
  });
});

test('Leitura JSON opcional trata corpo ausente ou vazio como ausente e confere o resto', async () => {
  const schema = object({ id: number() });
  const request = (body?: BodyInit) =>
    new Request('https://pazo.test/api/test', { method: 'DELETE', body });
  assert.equal(await readOptionalJsonBody(request(), schema, 64), undefined);
  const empty = request('');
  assert.notEqual(empty.body, null);
  assert.equal(await readOptionalJsonBody(empty, schema, 64), undefined);
  assert.deepEqual(await readOptionalJsonBody(request('{"id":7}'), schema, 64), { id: 7 });
  await assert.rejects(readOptionalJsonBody(request('{'), schema, 64), {
    status: 400,
    code: 'INVALID_JSON',
  });
  await assert.rejects(readOptionalJsonBody(request('{"id":"7"}'), schema, 64), {
    status: 400,
    code: 'INVALID_BODY',
  });
  await assert.rejects(readOptionalJsonBody(request('x'.repeat(65)), schema, 64), {
    status: 413,
    code: 'BODY_TOO_LARGE',
  });
});
