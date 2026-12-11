import assert from 'node:assert/strict';
import test from 'node:test';
import { tenantAccessFixture } from '../helpers/tenant-access';

// Configurações pelo ramo: as respostas do pacote ficam em `niche_answers`, limpas pelo pacote, e
// uma resposta que muda o modelo só vale quando é um crescimento previsto (salão → produtos).

type Fixture = Awaited<ReturnType<typeof tenantAccessFixture>>;

function asNiche(fixture: Fixture, preset: string, niche: string | null) {
  fixture.db.sqlite
    .prepare('UPDATE tenants SET preset_id=?, niche_template=? WHERE id=?')
    .run(preset, niche, fixture.owner.id);
}

function row(fixture: Fixture) {
  const found = fixture.db.sqlite
    .prepare('SELECT preset_id, niche_template, business_profile FROM tenants WHERE id=?')
    .get(fixture.owner.id) as {
    preset_id: string;
    niche_template: string;
    business_profile: string;
  };
  return { ...found, profile: JSON.parse(found.business_profile) as Record<string, unknown> };
}

const save = (fixture: Fixture, body: object) =>
  fixture.owner.call('PATCH', '/api/business/config', body);

test('salvar grava niche_answers limpas pelo pacote do ramo', async (t) => {
  const fixture = await tenantAccessFixture(t);
  asNiche(fixture, 'agenda_services', 'dentist');
  const res = await save(fixture, {
    niche_answers: { insurance: false, insurance_names: 'Amil', invented: 'x', urgency: true },
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.deepEqual(row(fixture).profile.niche_answers, { insurance: false, urgency: true });
  const body = (await res.json()) as { config: { niche_answers: unknown } };
  assert.deepEqual(body.config.niche_answers, { insurance: false, urgency: true });
});

test('salão que passa a vender produtos cresce para Agenda + produtos', async (t) => {
  const fixture = await tenantAccessFixture(t);
  asNiche(fixture, 'agenda_services', 'salon');
  const res = await save(fixture, { niche_answers: { sells_products: true, deposit: false } });
  assert.equal(res.status, 200, await res.clone().text());
  const after = row(fixture);
  assert.equal(after.preset_id, 'agenda_services_products');
  assert.equal(after.niche_template, 'salon');
  assert.equal(
    after.profile.niche_answers && (after.profile.niche_answers as any).sells_products,
    true,
  );
});

test('salão com produtos que responde não continua com produtos', async (t) => {
  const fixture = await tenantAccessFixture(t);
  asNiche(fixture, 'agenda_services_products', 'salon');
  const res = await save(fixture, { niche_answers: { sells_products: false } });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(row(fixture).preset_id, 'agenda_services_products');
});

test('negócio com ramo antigo salva pelo pacote básico, sem respostas soltas', async (t) => {
  const fixture = await tenantAccessFixture(t);
  asNiche(fixture, 'agenda_services', 'health_clinic');
  const res = await save(fixture, { niche_answers: { insurance: true }, address: 'Rua A, 1' });
  assert.equal(res.status, 200, await res.clone().text());
  const after = row(fixture);
  assert.equal(after.profile.niche_answers, undefined);
  assert.equal(after.profile.address, 'Rua A, 1');
});

test('campos antigos de saúde e a resposta "health" não entram mais', async (t) => {
  const fixture = await tenantAccessFixture(t);
  asNiche(fixture, 'agenda_services', 'dentist');
  for (const field of ['doctor_name', 'doctor_cro', 'insurance', 'clinical_rules', 'health']) {
    const res = await save(fixture, { [field]: field === 'health' ? true : 'x' });
    assert.equal(res.status, 400, field);
  }
});
