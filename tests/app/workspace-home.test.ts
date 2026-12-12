import assert from 'node:assert/strict';
import test from 'node:test';
import {
  completeSimulationRequest,
  recordProductRequest,
} from '../../src/attendance/simulation-repo';
import type { WorkspaceHome } from '../../src/app/workspace-home-contract';
import { BUSINESS_PRESETS, canGrowPreset, PRESET_IDS } from '../../src/shared/business-presets';
import { buildWorkspaceSidebarZones } from '../../src/client/core/sidebar-items';
import { closeDayBlock } from '../../src/client/home/home-actions';
import { homeQuickActions, loadWorkspaceHome } from '../../src/app/workspace-home';
import { getTenantById } from '../../src/app/tenant-repo';
import { recordOwnerQuestion } from '../../src/attendance/owner-questions';
import { resolveNichePack } from '../../src/shared/niche-packs';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';
import { tenantAccessFixture } from '../helpers/tenant-access';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

type Call = (method: string, route: string, body?: object) => Promise<Response>;

async function home(call: Call): Promise<WorkspaceHome> {
  const response = await call('GET', '/api/workspace/home');
  assert.equal(response.status, 200, await response.clone().text());
  return (await response.json()) as WorkspaceHome;
}

const step = (data: WorkspaceHome, id: string) => {
  const found = data.journey.find((item) => item.id === id);
  assert.ok(found, `passo ${id}`);
  return found;
};

test('Início: cada modelo tem jornada que termina em conectar, números próprios e menu com Início', () => {
  for (const id of PRESET_IDS) {
    const recipe = BUSINESS_PRESETS[id];
    assert.ok(recipe.homeJourney.length >= 3 && recipe.homeJourney.length <= 4, id);
    assert.equal(recipe.homeJourney.at(-1), 'connect', id);
    assert.ok(recipe.homeJourney.includes('test'), id);
    assert.ok(recipe.homeNumbers.length >= 3, id);
    const tabs = buildWorkspaceSidebarZones({ presetId: id, isTeam: true, canManage: true })
      .flatMap((zone) => zone.items)
      .map((item) => item.tab);
    assert.equal(tabs[0], 'inicio', id);
    // Quem não cuida do negócio entra direto nas Conversas, sem Início.
    const memberTabs = buildWorkspaceSidebarZones({ presetId: id, isTeam: true, canManage: false })
      .flatMap((zone) => zone.items)
      .map((item) => item.tab);
    assert.ok(!memberTabs.includes('inicio'), id);
  }
  // Crescer é só acréscimo: Agenda passa a vender produtos; trocar o jeito de fechar não existe.
  assert.ok(canGrowPreset('agenda_services', 'agenda_services_products'));
  assert.ok(!canGrowPreset('agenda_services', 'quotes_services'));
  assert.ok(!canGrowPreset('agenda_services_products', 'agenda_services'));
  assert.ok(!canGrowPreset('orders_menu', 'orders_retail'));
});

test('Início da Agenda: passos saem dos dados, e o primeiro teste como cliente fica guardado', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  let data = await home(owner.call);
  assert.equal(data.preset_id, 'agenda_services_products');
  assert.equal(data.live, false);
  assert.deepEqual(
    data.journey.map((item) => item.id),
    ['hours', 'offers', 'test', 'connect'],
  );
  // Tem serviço e falta produto: o passo leva à página que falta.
  assert.deepEqual(step(data, 'offers'), { id: 'offers', done: false, tab: 'produtos' });
  assert.equal(step(data, 'test').done, false);
  assert.deepEqual(step(data, 'connect'), {
    id: 'connect',
    done: false,
    tab: 'conexoes/whatsapp',
  });
  assert.equal(data.can_rebuild, false, 'já tem item na oferta');
  assert.deepEqual(data.growth, []);
  assert.deepEqual(
    data.numbers.map((item) => item.id),
    ['appointments_today', 'confirmed_today', 'new_contacts'],
  );

  seedCatalogFixture(db.sqlite, owner.id, [
    { id: owner.serviceId, kind: 'service', name: 'Sessão', modality: 'online', pricing: 'free' },
    { id: 'pomada', kind: 'physical', name: 'Pomada', vertical: 'store' },
  ]);
  const ownerId = (
    db.sqlite.prepare('SELECT owner_user_id FROM tenants WHERE id=?').get(owner.id) as {
      owner_user_id: number;
    }
  ).owner_user_id;
  db.sqlite
    .prepare(
      `INSERT INTO attendance_simulation_requests(tenant_id,user_id,request_id,payload_hash,status,lease,lease_until,updated_at)
       VALUES(?,?,'r1','h','pending','l',?,?)`,
    )
    .run(owner.id, ownerId, Date.now() + 60_000, Date.now());
  assert.ok(
    await completeSimulationRequest(db as unknown as D1Database, {
      tenantId: owner.id,
      userId: ownerId,
      requestId: 'r1',
      lease: 'l',
      updatedAt: Date.now(),
      replyJson: '{}',
    }),
  );
  // A limpeza das tentativas do simulador não apaga o passo.
  db.sqlite.exec('DELETE FROM attendance_simulation_requests');
  connectWhatsAppFixture(db.sqlite, owner.id, { phone: '5511999990000', token: 'enc' });

  data = await home(owner.call);
  assert.equal(step(data, 'offers').done, true);
  assert.equal(step(data, 'test').done, true);
  assert.equal(step(data, 'connect').tab, 'atendimento', 'conectado: falta ligar a IA');
});

test('Início: pendências e números de Orçamentos, só quando existem', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  db.sqlite.prepare("UPDATE tenants SET preset_id='quotes_services' WHERE id=?").run(owner.id);
  db.sqlite.prepare('INSERT INTO quotes_attendance(tenant_id) VALUES(?)').run(owner.id);

  let data = await home(owner.call);
  assert.deepEqual(data.pending, []);
  assert.deepEqual(
    data.journey.map((item) => item.id),
    ['offers', 'deposit_pix', 'test', 'connect'],
  );
  assert.deepEqual(step(data, 'deposit_pix'), {
    id: 'deposit_pix',
    done: false,
    tab: 'atendimento',
    optional: true,
  });

  const accountId = connectWhatsAppFixture(db.sqlite, owner.id, {
    phone: '5511999990001',
    token: 'enc',
  });
  db.sqlite.exec(`
    INSERT INTO quotes(id,tenant_id,quote_number,service_name,status) VALUES('q1','${owner.id}',1,'Tatuagem','waiting');
    INSERT INTO quotes(id,tenant_id,quote_number,service_name,status,sent_at) VALUES('q2','${owner.id}',2,'Tatuagem','sent',datetime('now','-2 days'));
    INSERT INTO quotes(id,tenant_id,quote_number,service_name,status,sent_at) VALUES('q3','${owner.id}',3,'Tatuagem','sent',datetime('now','-1 hour'));
    INSERT INTO quotes(id,tenant_id,quote_number,service_name,status,approved_cents,approved_at) VALUES('q4','${owner.id}',4,'Tatuagem','approved',45000,datetime('now'));
    INSERT INTO charges(id,tenant_id,subject_type,subject_id,subject_name,status) VALUES('c1','${owner.id}','quote','q4','Sinal','informed');
    INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,ai_paused,handoff_at,last_inbound_at,last_outbound_at)
      VALUES('conv1','${owner.id}','whatsapp',${accountId},'5511888880000',1,datetime('now'),datetime('now'),datetime('now','-1 hour'));
    INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,ai_paused,handoff_at,last_inbound_at,last_outbound_at)
      VALUES('conv2','${owner.id}','whatsapp',${accountId},'5511888880001',1,datetime('now','-2 hours'),datetime('now','-2 hours'),datetime('now'));
  `);
  db.sqlite
    .prepare("UPDATE channel_accounts SET health_status='disconnected' WHERE id=?")
    .run(accountId);

  data = await home(owner.call);
  assert.deepEqual(data.pending, [
    { id: 'pix_to_check', count: 1, tab: 'orcamentos' },
    { id: 'waiting_conversations', count: 1, tab: 'conversas' },
    { id: 'channel_down', count: 1, tab: 'conexoes/whatsapp' },
    { id: 'stalled_quotes', count: 1, tab: 'orcamentos' },
  ]);
  assert.deepEqual(data.numbers, [
    { id: 'quotes_waiting', value: 1 },
    { id: 'quotes_sent', value: 2 },
    { id: 'quotes_approved_month', value: 1 },
    { id: 'quotes_approved_month_value', value: 45000 },
  ]);
});

test('Início do Cardápio: entrega e pagamento só contam com bairro ou sem entrega', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  db.sqlite.prepare("UPDATE tenants SET preset_id='orders_menu' WHERE id=?").run(owner.id);
  db.sqlite.prepare('INSERT INTO orders_attendance(tenant_id) VALUES(?)').run(owner.id);
  let data = await home(owner.call);
  assert.deepEqual(
    data.journey.map((item) => item.id),
    ['offers', 'delivery_pix', 'test', 'connect'],
  );
  assert.deepEqual(step(data, 'offers'), { id: 'offers', done: false, tab: 'cardapio' });
  assert.equal(step(data, 'delivery_pix').done, false);
  db.sqlite
    .prepare("INSERT INTO order_delivery_zones(id,tenant_id,name) VALUES('z1',?,'Centro')")
    .run(owner.id);
  data = await home(owner.call);
  assert.equal(step(data, 'delivery_pix').done, true);
});

test('Início: "Conte de novo" só para o titular de um negócio vazio', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  db.sqlite.prepare('DELETE FROM catalog_items WHERE tenant_id=?').run(owner.id);
  assert.equal((await home(owner.call)).can_rebuild, true);
  connectWhatsAppFixture(db.sqlite, owner.id, { phone: '5511999990002' });
  assert.equal((await home(owner.call)).can_rebuild, false);
});

test('Crescer: Agenda passa a vender produtos, só pelo caminho definido e só uma vez', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  db.sqlite
    .prepare(
      "UPDATE tenants SET preset_id='agenda_services', niche_template='barbershop' WHERE id=?",
    )
    .run(owner.id);
  let data = await home(owner.call);
  assert.deepEqual(data.growth, ['agenda_services_products']);
  assert.equal(data.product_requests, 0);
  // A IA anota cada conversa em que pediram produto, uma vez só por conversa.
  await recordProductRequest(db as unknown as D1Database, owner.id, 'conv-a');
  await recordProductRequest(db as unknown as D1Database, owner.id, 'conv-a');
  await recordProductRequest(db as unknown as D1Database, owner.id, 'conv-b');
  data = await home(owner.call);
  assert.equal(data.product_requests, 2);

  const wrong = await owner.call('POST', '/api/workspace/grow', { preset_id: 'quotes_services' });
  assert.equal(wrong.status, 409);
  assert.equal(((await wrong.json()) as { code: string }).code, 'WORKSPACE_GROWTH_UNAVAILABLE');

  const invalid = await owner.call('POST', '/api/workspace/grow', { preset_id: 'reservas' });
  assert.equal(invalid.status, 400);

  const grown = await owner.call('POST', '/api/workspace/grow', {
    preset_id: 'agenda_services_products',
  });
  assert.equal(grown.status, 200, await grown.clone().text());
  const row = db.sqlite
    .prepare('SELECT preset_id, vertical, niche_template FROM tenants WHERE id=?')
    .get(owner.id) as Record<string, string>;
  assert.deepEqual(
    { ...row },
    {
      preset_id: 'agenda_services_products',
      vertical: 'agenda',
      niche_template: 'barbershop',
    },
  );
  // O serviço que já existia continua na página Serviços; a página Produtos aparece vazia.
  assert.equal(step(await home(owner.call), 'offers').tab, 'produtos');

  const again = await owner.call('POST', '/api/workspace/grow', {
    preset_id: 'agenda_services_products',
  });
  assert.equal(again.status, 409);
  data = await home(owner.call);
  assert.deepEqual(data.growth, []);
  assert.equal(data.product_requests, 0, 'já vende produtos: o sinal some');
});

test('dentista vê os números do pacote', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  db.sqlite
    .prepare("UPDATE tenants SET preset_id='agenda_services', niche_template='dentist' WHERE id=?")
    .run(owner.id);
  const data = await home(owner.call);
  assert.deepEqual(
    data.numbers.map((item) => item.id),
    [...resolveNichePack('agenda_services', 'dentist').homeNumbers],
  );
  assert.ok(data.numbers.some((item) => item.id === 'returns_booked'));
});

test('pergunta aberta aparece em Pede você', async (t) => {
  const { db, env, owner } = await tenantAccessFixture(t);
  const accountId = connectWhatsAppFixture(db.sqlite, owner.id, {
    phone: '5511999990001',
    token: 'enc',
  });
  db.sqlite.exec(`
    INSERT INTO contacts(id,tenant_id,name) VALUES('ct-q','${owner.id}','Marina');
    INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,contact_id)
      VALUES('conv-q','${owner.id}','whatsapp',${accountId},'5511888880000','ct-q');
  `);
  const id = await recordOwnerQuestion(env.DB, owner.id, 'conv-q', 'Aceita Unimed?');
  const data = await home(owner.call);
  assert.deepEqual(data.owner_questions, [
    { id: id!, question: 'Aceita Unimed?', contact_name: 'Marina' },
  ]);
  assert.ok(data.pending.some((item) => item.id === 'owner_questions' && item.count === 1));
});

test('Pede você fica só com quem cuida do negócio', async (t) => {
  const { db, env, owner } = await tenantAccessFixture(t);
  const accountId = connectWhatsAppFixture(db.sqlite, owner.id, {
    phone: '5511999990002',
    token: 'enc',
  });
  db.sqlite.exec(`
    INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id)
      VALUES('conv-m','${owner.id}','whatsapp',${accountId},'5511888880001');
  `);
  await recordOwnerQuestion(env.DB, owner.id, 'conv-m', 'Aceita Unimed?');
  const tenant = (await getTenantById(env.DB, owner.id))!;
  const member = await loadWorkspaceHome(env, tenant, 1, false);
  assert.deepEqual(member.owner_questions, []);
  assert.equal(
    member.pending.some((item) => item.id === 'owner_questions'),
    false,
  );
  const manager = await loadWorkspaceHome(env, tenant, 1, true);
  assert.equal(manager.owner_questions.length, 1);
});

test('membro da equipe não vê ajustes rápidos', () => {
  assert.deepEqual(homeQuickActions('agenda_services', false), []);
  assert.deepEqual(homeQuickActions('agenda_services', true), [
    'block_time',
    'close_day',
    'pause_ai',
  ]);
  assert.deepEqual(homeQuickActions('orders_menu', true), ['pause_ai']);
});

test('fechar o dia cria bloqueio do dia inteiro', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  const response = await owner.call('POST', '/api/agenda/blocks', closeDayBlock('2026-12-24'));
  assert.equal(response.status, 201, await response.clone().text());
  const blocks = db.sqlite
    .prepare('SELECT professional_id, starts_at, ends_at FROM appointment_blocks WHERE tenant_id=?')
    .all(owner.id) as Array<{ professional_id: number; starts_at: string; ends_at: string }>;
  const active = db.sqlite
    .prepare('SELECT count(*) AS n FROM business_people WHERE tenant_id=? AND active=1')
    .get(owner.id) as { n: number };
  assert.ok(active.n > 0);
  assert.equal(blocks.length, active.n);
  for (const block of blocks) {
    assert.equal(block.starts_at, '2026-12-24 00:00');
    assert.equal(block.ends_at, '2026-12-25 00:00');
  }
});
