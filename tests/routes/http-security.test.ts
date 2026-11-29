import test from 'node:test';
import assert from 'node:assert/strict';
import { timingSafeEqual, verifyWebhookToken } from '../../src/shared/http';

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
