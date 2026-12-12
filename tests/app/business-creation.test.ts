import assert from 'node:assert/strict';
import test from 'node:test';
import { tenantAccessFixture } from '../helpers/tenant-access';

// Criação do negócio pelo ramo: o dono escolhe um ramo pronto e responde as perguntas fixas.
// O servidor decide o modelo pelo pacote do ramo, grava as respostas e cria as ofertas sugeridas.

type Fixture = Awaited<ReturnType<typeof tenantAccessFixture>>;

const WEEK = [1, 2, 3, 4, 5].map((day) => ({
  day,
  enabled: true,
  startHour: '08',
  startMinute: '00',
  endHour: '18',
  endMinute: '00',
}));

function body(overrides: Record<string, unknown> = {}) {
  return {
    niche: 'dentist',
    name: 'Sorriso Leve',
    answers: { insurance: true, insurance_names: 'Amil', urgency: true },
    address: 'Rua das Flores, 10',
    schedule_days: WEEK,
    team_structure: 'solo',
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
  return { res, text, json: res.ok ? ((await res.json()) as { workspace: { id: string } }) : null };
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

test('cria dentista com convênio, respostas no perfil e ofertas sugeridas', async (t) => {
  const fixture = await tenantAccessFixture(t);
  const { res, text, json } = await create(fixture, body());
  assert.equal(res.status, 201, text);
  const id = json!.workspace.id;
  const row = tenantRow(fixture, id);
  assert.equal(row.preset_id, 'agenda_services');
  assert.equal(row.niche_template, 'dentist');
  const profile = JSON.parse(row.business_profile);
  assert.equal(profile.business_name, 'Sorriso Leve');
  assert.equal(profile.address, 'Rua das Flores, 10');
  assert.deepEqual(profile.niche_answers, {
    insurance: true,
    insurance_names: 'Amil',
    urgency: true,
  });
  assert.equal(profile.schedule_days.length, 5);

  const items = fixture.db.sqlite
    .prepare(
      `SELECT c.name, c.price_type, c.available, c.price_cents, d.duration, d.return_after_days
       FROM catalog_items c LEFT JOIN agenda_service_details d
         ON d.tenant_id=c.tenant_id AND d.item_id=c.id
       WHERE c.tenant_id=? ORDER BY c.position`,
    )
    .all(id) as {
    name: string;
    price_type: string;
    available: number;
    duration: string;
    return_after_days: number | null;
  }[];
  assert.equal(items.length, 7);
  assert.equal(items[0]!.name, 'Avaliação');
  const cleaning = items.find((item) => item.name === 'Limpeza')!;
  assert.equal(cleaning.duration, '45 min');
  assert.equal(cleaning.return_after_days, 180, 'limpeza nasce com retorno de 6 meses');
  assert.equal(cleaning.available, 0, 'sem preço, a oferta espera o dono');
  const canal = items.find((item) => item.name === 'Canal')!;
  assert.equal(canal.price_type, 'quote');
  assert.equal(canal.available, 1, 'sob avaliação não precisa de preço');
});

test('dentista nasce com saúde ligada', async (t) => {
  const fixture = await tenantAccessFixture(t);
  const { json } = await create(fixture, body());
  const res = await fixture.owner.call('GET', '/api/workspaces');
  const list = (await res.json()) as { workspaces: { id: string; modules: { health: boolean } }[] };
  const created = list.workspaces.find((w) => w.id === json!.workspace.id)!;
  assert.equal(created.modules.health, true);
});

test('salão que vende produtos nasce com Agenda + produtos', async (t) => {
  const fixture = await tenantAccessFixture(t);
  const { res, text, json } = await create(
    fixture,
    body({ niche: 'salon', name: 'Studio Bela', answers: { sells_products: true } }),
  );
  assert.equal(res.status, 201, text);
  assert.equal(tenantRow(fixture, json!.workspace.id).preset_id, 'agenda_services_products');
});

test('descarta resposta de pergunta que não existe ou está escondida', async (t) => {
  const fixture = await tenantAccessFixture(t);
  const { json } = await create(
    fixture,
    body({ answers: { insurance: false, insurance_names: 'Amil', invented: 'x' } }),
  );
  const profile = JSON.parse(tenantRow(fixture, json!.workspace.id).business_profile);
  assert.deepEqual(profile.niche_answers, { insurance: false });
});

test('recusa tipo de negócio fora dos ramos prontos', async (t) => {
  const fixture = await tenantAccessFixture(t);
  const { res } = await create(fixture, body({ niche: 'barbershop' }));
  assert.equal(res.status, 400);
});

test('remonta negócio vazio no lugar, só pelo titular', async (t) => {
  const fixture = await tenantAccessFixture(t);
  const { db, owner, other } = fixture;
  const payload = body({ niche: 'aesthetics', name: 'Clínica Pele', answers: { packages: false } });

  // Com item na oferta, o negócio já começou: não troca.
  const busy = await owner.call('POST', '/api/workspace/rebuild', payload);
  assert.equal(busy.status, 409);
  assert.equal(((await busy.json()) as { code: string }).code, 'WORKSPACE_NOT_EMPTY');

  db.sqlite.prepare('DELETE FROM catalog_items WHERE tenant_id=?').run(owner.id);
  const rebuilt = await owner.call('POST', '/api/workspace/rebuild', payload);
  assert.equal(rebuilt.status, 200, await rebuilt.clone().text());
  const row = tenantRow(fixture, owner.id);
  assert.equal(row.preset_id, 'agenda_services');
  assert.equal(row.niche_template, 'aesthetics');
  assert.equal(row.name, 'Clínica Pele');
  const count = db.sqlite
    .prepare('SELECT count(*) AS n FROM catalog_items WHERE tenant_id=?')
    .get(owner.id) as { n: number };
  assert.equal(count.n, 6);

  db.sqlite.prepare('DELETE FROM catalog_items WHERE tenant_id=?').run(other.id);
  db.sqlite.prepare('UPDATE tenants SET owner_user_id=NULL WHERE id=?').run(other.id);
  const notOwner = await other.call('POST', '/api/workspace/rebuild', payload);
  assert.ok([403, 404].includes(notOwner.status), String(notOwner.status));
});
