import assert from 'node:assert/strict';
import test from 'node:test';
import { tenantAccessFixture } from '../helpers/tenant-access';

test('Catálogo recusa editar ou excluir item de outro negócio e vincular profissional externo', async (t) => {
  const { owner, other, rejectForeignId } = await tenantAccessFixture(t);
  const route = '/api/catalog';
  const directory = await other.call('GET', route);
  assert.equal(directory.status, 200);
  const { revision } = (await directory.json()) as { revision: string };
  const service = {
    revision,
    kind: 'service',
    page: 'services',
    name: 'Sessão de orientação',
    duration: '30',
    modality: 'online',
    pricing: 'free',
  };
  const foreignItem = route + '/' + owner.serviceId;
  await rejectForeignId('PATCH', foreignItem, service);
  await rejectForeignId('DELETE', foreignItem, { revision });
  const foreignProfessional = { ...service, professional_ids: [owner.professionalId] };
  await rejectForeignId('POST', route, foreignProfessional);
  await rejectForeignId('PATCH', route + '/' + other.serviceId, foreignProfessional);
});
