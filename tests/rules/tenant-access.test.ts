import assert from 'node:assert/strict';
import test from 'node:test';
import { handoffRule } from '../helpers/rule-fixtures';
import { tenantAccessFixture } from '../helpers/tenant-access';

test('Regra de outro negócio não pode ser editada, excluída ou vinculada ao Instagram', async (t) => {
  const { owner, rejectForeignId } = await tenantAccessFixture(t, 'consultive');
  const created = await owner.call('POST', '/api/rules', { ...handoffRule, name: 'Suporte' });
  assert.equal(created.status, 201);
  const { rule } = (await created.json()) as { rule: { id: string; updated_at: string } };
  const route = '/api/rules/' + rule.id;

  await rejectForeignId('PATCH', route, { updated_at: rule.updated_at, name: 'Alterada' });
  await rejectForeignId('DELETE', route, { updated_at: rule.updated_at });
  await rejectForeignId('PUT', '/api/attendance/profiles/default/rule', {
    ruleId: rule.id,
    allowCatalogActions: false,
    expectedRevision: 1,
  });
});

test('Regra não pode associar serviço, produto ou profissional de outro negócio', async (t) => {
  const { db, owner, other, rejectForeignId } = await tenantAccessFixture(t, 'consultive');
  const route = '/api/rules';
  const appointmentRule = {
    name: 'Agenda',
    steps: {
      attendance_mode: 'local_agenda_with_room_link',
      qualification_questions: ['Qual serviço?'],
      service_id: other.serviceId,
      professional_ids: [other.professionalId],
      scheduling_policy: 'customer_preference',
      room_link: 'https://example.test/agenda',
    },
  };
  const created = await other.call('POST', route, appointmentRule);
  assert.equal(created.status, 201);
  const { rule } = (await created.json()) as { rule: { id: string; updated_at: string } };
  await rejectForeignId('PATCH', route + '/' + rule.id, {
    updated_at: rule.updated_at,
    steps: { ...appointmentRule.steps, service_id: owner.serviceId },
  });

  // O Consultivo não vende produto: o dono passa a vender por link para cadastrar o guia.
  db.sqlite.prepare("UPDATE tenants SET preset_id='link_sales' WHERE id=?").run(owner.id);
  const catalog = await owner.call('GET', '/api/catalog');
  assert.equal(catalog.status, 200);
  const { revision } = (await catalog.json()) as { revision: string };
  const product = await owner.call('POST', '/api/catalog', {
    revision,
    kind: 'digital',
    page: 'products',
    name: 'Guia',
    note: 'Guia em PDF',
    pricing: 'free',
    checkout_url: 'https://example.test/guia',
    fulfillment: 'Download',
  });
  assert.equal(product.status, 201);
  const { item } = (await product.json()) as { item: { id: string } };
  db.sqlite.prepare("UPDATE tenants SET preset_id='link_sales' WHERE id=?").run(other.id);
  await rejectForeignId('PUT', '/api/attendance/selection', {
    vertical: 'store',
    updated_at: null,
    products: [{ id: item.id }],
    allow_catalog_actions: false,
  });
  db.sqlite.prepare("UPDATE tenants SET preset_id='consultive_leads' WHERE id=?").run(other.id);

  await rejectForeignId('POST', route, {
    name: 'Reunião',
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
