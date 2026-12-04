import assert from 'node:assert/strict';
import test from 'node:test';
import { triageRule } from '../helpers/rule-fixtures';
import { tenantAccessFixture } from '../helpers/tenant-access';

test('Regra de outro negócio não pode ser editada, excluída ou vinculada ao Instagram', async (t) => {
  const { owner, rejectForeignId } = await tenantAccessFixture(t);
  const created = await owner.call('POST', '/api/rules', { ...triageRule, name: 'Suporte' });
  assert.equal(created.status, 201);
  const { rule } = (await created.json()) as { rule: { id: string; updated_at: string } };
  const route = '/api/rules/' + rule.id;

  await rejectForeignId('PATCH', route, { updated_at: rule.updated_at, name: 'Alterada' });
  await rejectForeignId('DELETE', route, { updated_at: rule.updated_at });
  await rejectForeignId('PATCH', '/api/channels/instagram/config', { rule_id: rule.id });
});

test('Regra não pode associar serviço, produto ou profissional de outro negócio', async (t) => {
  const { owner, other, rejectForeignId } = await tenantAccessFixture(t);
  const route = '/api/rules';
  const appointmentRule = {
    name: 'Agenda',
    objective_type: 'schedule_service',
    steps: { service_ids: [other.serviceId] },
  };
  const created = await other.call('POST', route, appointmentRule);
  assert.equal(created.status, 201);
  const { rule } = (await created.json()) as { rule: { id: string; updated_at: string } };
  await rejectForeignId('PATCH', route + '/' + rule.id, {
    updated_at: rule.updated_at,
    steps: { service_ids: [owner.serviceId] },
  });

  const catalog = await owner.call('GET', '/api/catalog');
  assert.equal(catalog.status, 200);
  const { revision } = (await catalog.json()) as { revision: string };
  const product = await owner.call('POST', '/api/catalog', {
    revision,
    kind: 'digital',
    name: 'Guia',
    note: 'Guia em PDF',
    pricing: 'free',
    checkout_url: 'https://example.test/guia',
    fulfillment: 'Download',
  });
  assert.equal(product.status, 201);
  const { item } = (await product.json()) as { item: { id: string } };
  await rejectForeignId('POST', route, {
    name: 'Vendas',
    objective_type: 'sell_link',
    steps: { products: [{ id: item.id }] },
  });

  await rejectForeignId('POST', route, {
    name: 'Reunião',
    objective_type: 'qualify_handoff',
    steps: {
      attendance_mode: 'local_agenda_with_room_link',
      service_id: other.serviceId,
      professional_ids: [owner.professionalId],
      scheduling_policy: 'customer_preference',
      qualification_questions: ['Qual é o objetivo?'],
      room_link: 'https://example.test/reuniao',
    },
  });
});
