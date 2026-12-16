import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBusinessSection } from '../../src/attendance/prompt/business';
import type { BotConfig } from '../../src/shared/types';
import { tenantAccessFixture } from '../helpers/tenant-access';

test('Apelido independente do nome na IA, marca preserva pessoal, conflito de revisão e contexto digital/misto', async (t) => {
  const fixture = await tenantAccessFixture(t);
  const setupRes = await fixture.owner.call('PATCH', '/api/business/config', {
    business_name: 'Studio Bela',
    solo_identity_mode: 'brand',
    solo_profile_name: 'Bia Alves',
    address: 'Rua das Flores, 100',
    parking: 'Estacionamento próprio gratuito',
    service_location_details: 'Atendimento presencial no salão.',
    online_service_details: 'Atendimento online por vídeo.',
    delivery_details: 'Entrega por motoboy.',
  });
  assert.equal(setupRes.status, 200, await setupRes.clone().text());

  // 1. Ler profileRevision e alterar apenas o apelido interno (tenants.name)
  const get1 = await fixture.owner.call('GET', '/api/business/config');
  assert.equal(get1.status, 200);
  const body1 = (await get1.json()) as { config: BotConfig; profileRevision?: string };
  assert.ok(body1.profileRevision);

  const patchNick = await fixture.owner.call('PATCH', '/api/business/config', {
    workspace_name: 'Studio Bela - Matriz Interna',
    expectedRevision: body1.profileRevision,
  });
  assert.equal(patchNick.status, 200);
  const nickBody = (await patchNick.json()) as { config: BotConfig; profileRevision?: string };
  assert.equal(nickBody.config.business_name, 'Studio Bela', 'apelido não sobrescreve marca na IA');
  assert.equal(
    nickBody.config.solo_profile_name,
    'Bia Alves',
    'alterar marca/apelido não apaga nome pessoal',
  );
  assert.notEqual(nickBody.profileRevision, body1.profileRevision);

  // 2. Enviar revisão antiga retorna 409 PROFILE_CONFLICT sem sobrescrever
  const stalePatch = await fixture.owner.call('PATCH', '/api/business/config', {
    address: 'Rua Nova, 999',
    expectedRevision: body1.profileRevision,
  });
  assert.equal(stalePatch.status, 409);
  const staleErr = (await stalePatch.json()) as { code?: string };
  assert.equal(staleErr.code, 'PROFILE_CONFLICT');

  // 3. Prompt em loja digital não expõe endereço, estacionamento, entrega nem atendimento presencial
  const digitalPrompt = buildBusinessSection(
    {
      ...nickBody.config,
      offerings: ['digital_products'],
    },
    undefined,
    false,
  ).join('\n');
  assert.match(digitalPrompt, /Studio Bela/);
  assert.doesNotMatch(digitalPrompt, /Studio Bela - Matriz Interna/);
  assert.doesNotMatch(digitalPrompt, /Rua das Flores/);
  assert.doesNotMatch(digitalPrompt, /Estacionamento/);
  assert.doesNotMatch(digitalPrompt, /motoboy/);
  assert.doesNotMatch(digitalPrompt, /Atendimento presencial/);

  // 4. Prompt em negócio misto (serviços online + presenciais) informa só modalidades pertinentes
  const mixedPrompt = buildBusinessSection(
    {
      ...nickBody.config,
      offerings: ['in_person_services', 'online_services'],
    },
    undefined,
    false,
  ).join('\n');
  assert.match(mixedPrompt, /Rua das Flores/);
  assert.match(mixedPrompt, /Atendimento presencial/);
  assert.match(mixedPrompt, /Atendimento online/);
  assert.doesNotMatch(mixedPrompt, /motoboy/, 'sem produto físico, não expõe entrega');
});
