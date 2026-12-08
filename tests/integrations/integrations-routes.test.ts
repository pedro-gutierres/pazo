import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../../src/index';
import { tenantAccessFixture } from '../helpers/tenant-access';

test('Integrações (rotas): serviço sem adaptador configurado não aparece nem começa login', async (t) => {
  const { db, env, owner } = await tenantAccessFixture(t);
  for (const provider of ['mercadopago', 'google_calendar', 'shopify', 'ifood']) {
    const response = await owner.call('POST', `/api/integrations/${provider}/connect`, {});
    assert.equal(response.status, 404, provider);
    assert.equal((await response.json<{ code: string }>()).code, 'INTEGRATION_UNAVAILABLE');
  }
  assert.equal((await owner.call('GET', '/api/integrations/mercadopago/connect')).status, 405);
  const disconnect = await owner.call('POST', '/api/integrations/mercadopago/disconnect', {});
  assert.equal(disconnect.status, 200);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM oauth_states').get()?.n, 0);

  const anonymous = await worker.fetch(
    new Request('https://pazo.test/api/integrations/mercadopago/connect', {
      method: 'POST',
      headers: { 'X-Requested-With': 'Pazo', 'Content-Type': 'application/json' },
      body: '{}',
    }),
    env,
  );
  assert.equal(anonymous.status, 401);
});

test('Integrações (rotas): retorno e finish com state desconhecido mostram erro humano', async (t) => {
  const { env, owner } = await tenantAccessFixture(t);
  const callback = await worker.fetch(
    new Request('https://pazo.test/integrations/mercadopago/callback?state=abc&code=1'),
    env,
  );
  assert.equal(callback.status, 400);
  assert.match(await callback.text(), /Não deu para conectar/);

  const finish = await owner.call(
    'GET',
    '/integrations/google_calendar/finish?state=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
  );
  assert.equal(finish.status, 400);
  assert.match(await finish.text(), /Volte para Conexões/);
  assert.equal((await owner.call('POST', '/integrations/mercadopago/finish')).status, 405);
});
