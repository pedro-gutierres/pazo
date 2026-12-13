import assert from 'node:assert/strict';
import test from 'node:test';
import { tenantAccessFixture } from '../helpers/tenant-access';

// Criação curta do negócio pelo ramo (Lote 04 — T11):
// corpo estrito `{ niche, name, answers, requestId }`, idempotência por requestId + hash,
// zero itens/pessoas semeados automaticamente, limite Free sob concorrência e rebuild seguro.

type Fixture = Awaited<ReturnType<typeof tenantAccessFixture>>;

function body(overrides: Record<string, unknown> = {}) {
  return {
    niche: 'salon',
    name: 'Studio Bela',
    answers: {},
    requestId: crypto.randomUUID(),
    ...overrides,
  };
}

/** O plano Free permite um negócio ativo: o da fixture sai da conta para abrir espaço. */
function freeSlot({ db, owner }: Fixture) {
  db.sqlite.prepare('UPDATE tenants SET active=0 WHERE id=?').run(owner.id);
}

async function create(fixture: Fixture, payload: Record<string, unknown>) {
  freeSlot(fixture);
  const res = await fixture.owner.call('POST', '/api/workspaces', payload);
  const text = await res.clone().text();
  return {
    res,
    text,
    json: res.ok ? ((await res.json()) as { workspace: { id: string; slug: string } }) : null,
  };
}

function tenantRow(fixture: Fixture, id: string) {
  return fixture.db.sqlite
    .prepare('SELECT preset_id, niche_template, name, business_profile FROM tenants WHERE id=?')
    .get(id) as {
    preset_id: string;
    niche_template: string;
    name: string;
    business_profile: string;
  };
}

test('T11: cria salão curto sem gravar sugestões nem pessoa titular automaticamente', async (t) => {
  const fixture = await tenantAccessFixture(t);
  const { res, text, json } = await create(fixture, body());
  assert.equal(res.status, 201, text);
  const id = json!.workspace.id;
  const row = tenantRow(fixture, id);
  assert.equal(row.preset_id, 'agenda_services');
  assert.equal(row.niche_template, 'salon');
  const profile = JSON.parse(row.business_profile);
  assert.equal(profile.business_name, 'Studio Bela');

  const catalogCount = fixture.db.sqlite
    .prepare('SELECT count(*) AS n FROM catalog_items WHERE tenant_id=?')
    .get(id) as { n: number };
  assert.equal(catalogCount.n, 0, 'sugestões não são inseridas automaticamente em catalog_items');

  const peopleCount = fixture.db.sqlite
    .prepare('SELECT count(*) AS n FROM business_people WHERE tenant_id=?')
    .get(id) as { n: number };
  assert.equal(peopleCount.n, 0, 'titular não é criado automaticamente como recurso na agenda');
});

test('T11: mesmo requestId devolve o mesmo negócio sem duplicar e corpo trocado conflita (409)', async (t) => {
  const fixture = await tenantAccessFixture(t);
  const requestId = crypto.randomUUID();
  const payload = body({ requestId, name: 'Studio Bela' });

  const first = await create(fixture, payload);
  assert.equal(first.res.status, 201, first.text);

  // Repetição idêntica com mesmo requestId devolve o mesmo negócio mesmo sob limite Free=1
  const retry = await fixture.owner.call('POST', '/api/workspaces', payload);
  assert.equal(retry.status, 201);
  const retryJson = (await retry.json()) as { workspace: { id: string; slug: string } };
  assert.equal(retryJson.workspace.id, first.json!.workspace.id);
  assert.equal(retryJson.workspace.slug, first.json!.workspace.slug);

  // Mesmo requestId com corpo alterado retorna 409 CREATION_REQUEST_CONFLICT
  const conflict = await fixture.owner.call(
    'POST',
    '/api/workspaces',
    body({ requestId, name: 'Outro Nome' }),
  );
  assert.equal(conflict.status, 409);
  const conflictJson = (await conflict.json()) as { code?: string };
  assert.equal(conflictJson.code, 'CREATION_REQUEST_CONFLICT');
});

test('T11: limite Free bloqueia duas criações concorrentes com requestIds distintos', async (t) => {
  const fixture = await tenantAccessFixture(t);
  freeSlot(fixture);

  const [r1, r2] = await Promise.all([
    fixture.owner.call('POST', '/api/workspaces', body({ name: 'Salão Um' })),
    fixture.owner.call('POST', '/api/workspaces', body({ name: 'Salão Dois' })),
  ]);
  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  assert.deepEqual(
    statuses,
    [201, 403],
    'exatamente uma criação passa e a outra bate no limite Free',
  );
  const blocked = r1.status === 403 ? r1 : r2;
  assert.equal(((await blocked.json()) as { code?: string }).code, 'WORKSPACE_LIMIT_REACHED');
});

test('dentista nasce com saúde ligada e descarta respostas fora do pacote', async (t) => {
  const fixture = await tenantAccessFixture(t);
  const { json } = await create(
    fixture,
    body({
      niche: 'dentist',
      name: 'Sorriso Leve',
      answers: { insurance: false, insurance_names: 'Amil', invented: 'x' },
    }),
  );
  const profile = JSON.parse(tenantRow(fixture, json!.workspace.id).business_profile);
  assert.deepEqual(profile.niche_answers, { insurance: false });

  const res = await fixture.owner.call('GET', '/api/workspaces');
  const list = (await res.json()) as { workspaces: { id: string; modules: { health: boolean } }[] };
  const created = list.workspaces.find((w) => w.id === json!.workspace.id)!;
  assert.equal(created.modules.health, true);
});

test('recusa campos extras fora do contrato estrito e ramo fora dos prontos', async (t) => {
  const fixture = await tenantAccessFixture(t);
  const badNiche = await create(fixture, body({ niche: 'barbershop' }));
  assert.equal(badNiche.res.status, 400);

  const extraField = await fixture.owner.call(
    'POST',
    '/api/workspaces',
    body({ team_structure: 'solo' }),
  );
  assert.equal(extraField.status, 400, 'contrato estrito recusa campos antigos na criação');
});

test('T11: remonta negócio realmente vazio no lugar e bloqueia se houver pessoa/escala/oferta', async (t) => {
  const fixture = await tenantAccessFixture(t);
  const { db, owner, other } = fixture;
  const payload = body({ niche: 'aesthetics', name: 'Clínica Pele', answers: {} });

  // Com item na oferta e profissional, o negócio já começou: não troca.
  const busy = await owner.call('POST', '/api/workspace/rebuild', payload);
  assert.equal(busy.status, 409);
  assert.equal(((await busy.json()) as { code: string }).code, 'WORKSPACE_NOT_EMPTY');

  // Apagar só catálogo não basta se ainda há pessoa/escala
  db.sqlite.prepare('DELETE FROM catalog_items WHERE tenant_id=?').run(owner.id);
  const hasPerson = await owner.call('POST', '/api/workspace/rebuild', payload);
  assert.equal(hasPerson.status, 409);

  // Negócio realmente vazio (mesmo com sugestões exibidas no Início) pode ser refeito
  db.sqlite.prepare('DELETE FROM agenda_schedules WHERE tenant_id=?').run(owner.id);
  db.sqlite.prepare('DELETE FROM business_people WHERE tenant_id=?').run(owner.id);
  const rebuilt = await owner.call('POST', '/api/workspace/rebuild', payload);
  assert.equal(rebuilt.status, 200, await rebuilt.clone().text());
  const row = tenantRow(fixture, owner.id);
  assert.equal(row.preset_id, 'agenda_services');
  assert.equal(row.niche_template, 'aesthetics');
  assert.equal(row.name, 'Clínica Pele');
  const count = db.sqlite
    .prepare('SELECT count(*) AS n FROM catalog_items WHERE tenant_id=?')
    .get(owner.id) as { n: number };
  assert.equal(count.n, 0, 'rebuild também não insere sugestões automaticamente');

  db.sqlite.prepare('DELETE FROM catalog_items WHERE tenant_id=?').run(other.id);
  db.sqlite.prepare('DELETE FROM agenda_schedules WHERE tenant_id=?').run(other.id);
  db.sqlite.prepare('DELETE FROM business_people WHERE tenant_id=?').run(other.id);
  db.sqlite.prepare('UPDATE tenants SET owner_user_id=NULL WHERE id=?').run(other.id);
  const notOwner = await other.call('POST', '/api/workspace/rebuild', payload);
  assert.ok([403, 404].includes(notOwner.status), String(notOwner.status));
});
