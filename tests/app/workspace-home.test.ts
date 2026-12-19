import assert from 'node:assert/strict';
import test from 'node:test';
import {
  completeSimulationRequest,
  recordProductRequest,
} from '../../src/attendance/simulation/simulation-repo';
import type { WorkspaceHome } from '../../src/app/workspace/workspace-home-contract';
import { BUSINESS_PRESETS, canGrowPreset, PRESET_IDS } from '../../src/shared/business-presets';
import { buildWorkspaceSidebarZones } from '../../src/client/core/sidebar-items';
import { loadWorkspaceHome } from '../../src/app/workspace/workspace-home';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { recordOwnerQuestion } from '../../src/attendance/owner/owner-questions';
import { insertGraveCase } from '../../src/attendance/owner/owner-questions-repo';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';
import { tenantAccessFixture } from '../helpers/tenant-access';
import { aiAnswered } from '../helpers/usage-fixtures';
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

test('Início: cada modelo tem jornada que termina em conectar, gráficos próprios e menu com Início', () => {
  for (const id of PRESET_IDS) {
    const recipe = BUSINESS_PRESETS[id];
    assert.ok(recipe.homeJourney.length >= 3 && recipe.homeJourney.length <= 4, id);
    assert.equal(recipe.homeJourney.at(-1), 'connect', id);
    assert.ok(recipe.homeJourney.includes('test'), id);
    assert.equal(recipe.home.charts.length, 2, id);
    const tabs = buildWorkspaceSidebarZones({ presetId: id, canManage: true })
      .flatMap((zone) => zone.items)
      .map((item) => item.tab);
    assert.equal(tabs[0], 'inicio', id);
    // Quem não cuida do negócio entra direto nas Conversas, sem Início.
    const memberTabs = buildWorkspaceSidebarZones({ presetId: id, canManage: false })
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
  assert.equal(data.moment, 'setup');
  assert.equal(data.day, null, 'enquanto monta, só os passos');
  assert.deepEqual(
    data.journey.map((item) => item.id),
    ['hours', 'offers', 'test', 'connect'],
  );
  // A oferta principal (serviço já pronto) basta; produto secundário vazio não segura o passo.
  assert.deepEqual(step(data, 'offers'), { id: 'offers', done: true, tab: 'servicos' });
  assert.equal(step(data, 'test').done, false);
  assert.deepEqual(step(data, 'connect'), {
    id: 'connect',
    done: false,
    tab: 'conexoes',
  });
  assert.equal(data.can_rebuild, false, 'já tem item na oferta');

  seedCatalogFixture(db.sqlite, owner.id, [
    {
      id: owner.serviceId,
      kind: 'service',
      name: 'Sessão',
      duration: '30 min',
      modality: 'online',
      pricing: 'free',
    },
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

test('Precisa de você em Orçamentos: só o que existe, na ordem, e o caso único abre direto', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  db.sqlite.prepare("UPDATE tenants SET preset_id='quotes_services' WHERE id=?").run(owner.id);
  db.sqlite.prepare('INSERT INTO quotes_attendance(tenant_id) VALUES(?)').run(owner.id);

  let data = await home(owner.call);
  assert.deepEqual(data.needs, []);
  assert.deepEqual(
    data.journey.map((item) => item.id),
    ['offers', 'deposit_pix', 'test', 'connect'],
  );
  assert.deepEqual(step(data, 'deposit_pix'), {
    id: 'deposit_pix',
    done: false,
    tab: 'workspace-settings',
    field: 'receiptsPixKey',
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

  aiAnswered(db, owner.id, 'conv2');
  data = await home(owner.call);
  assert.equal(data.moment, 'paused');
  assert.deepEqual(
    data.needs.map(({ since: _since, ...need }) => need),
    [
      // O canal caiu: não repete que a IA pausou.
      { id: 'channel_down', count: 1, tab: 'conexoes/whatsapp' },
      {
        id: 'waiting_conversations',
        count: 1,
        tab: 'conversas',
        who: '5511888880000',
        conversation: { id: 'conv1', channel: 'whatsapp' },
      },
      { id: 'pix_to_check', count: 1, tab: 'orcamentos', about: 'Sinal', itemId: 'q4' },
      { id: 'quotes_waiting', count: 1, tab: 'orcamentos', about: 'Tatuagem', itemId: 'q1' },
    ],
  );
  assert.deepEqual(
    data.opportunity?.people.map((person) => person.id),
    ['q2'],
    'o orçamento sem resposta vem em quem vale chamar',
  );
  assert.deepEqual(data.day, {
    kind: 'quotes',
    waiting: 1,
    sent: 2,
    approved: 1,
    approved_cents: 45000,
  });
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
  db.sqlite.prepare('DELETE FROM agenda_schedules WHERE tenant_id=?').run(owner.id);
  db.sqlite.prepare('DELETE FROM business_people WHERE tenant_id=?').run(owner.id);
  assert.equal((await home(owner.call)).can_rebuild, true);
  connectWhatsAppFixture(db.sqlite, owner.id, { phone: '5511999990002' });
  assert.equal((await home(owner.call)).can_rebuild, false);
});

test('Crescer: Agenda passa a vender produtos, só pelo caminho definido e só uma vez', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  db.sqlite
    .prepare("UPDATE tenants SET preset_id='agenda_services', niche_template='salon' WHERE id=?")
    .run(owner.id);
  const grow = async () =>
    (await home(owner.call)).needs.find((need) => need.id === 'grow_products')?.count;
  aiAnswered(db, owner.id, 'conv-a');
  assert.equal(await grow(), undefined);
  // A IA anota cada conversa em que pediram produto, uma vez só por conversa.
  await recordProductRequest(db as unknown as D1Database, owner.id, 'conv-a');
  await recordProductRequest(db as unknown as D1Database, owner.id, 'conv-a');
  await recordProductRequest(db as unknown as D1Database, owner.id, 'conv-b');
  assert.equal(await grow(), 2);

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
      niche_template: 'salon',
    },
  );
  const again = await owner.call('POST', '/api/workspace/grow', {
    preset_id: 'agenda_services_products',
  });
  assert.equal(again.status, 409);
  assert.equal(await grow(), undefined, 'já vende produtos: o convite some');
});

test('dúvida da IA aparece com quem perguntou e responde sem sair do Início', async (t) => {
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
  aiAnswered(db, owner.id, 'conv-q');
  const data = await home(owner.call);
  const [paused, question] = data.needs;
  assert.deepEqual(paused, { id: 'ai_paused', count: 1, tab: 'atendimento' });
  assert.ok(Date.parse(question!.since!) > Date.now() - 60_000);
  assert.deepEqual(
    { ...question, since: '' },
    {
      id: 'owner_question',
      count: 1,
      tab: 'conversas',
      who: 'Marina',
      about: 'Aceita Unimed?',
      since: '',
      conversation: { id: 'conv-q', channel: 'whatsapp' },
      questionId: id,
    },
  );
});

test('Fonte única de prontidão distingue vazio, só incompletos, só desativados, pronto sem seleção e selecionado inválido', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  db.sqlite
    .prepare("UPDATE tenants SET preset_id='agenda_services', niche_template='salon' WHERE id=?")
    .run(owner.id);
  const getAccess = async () =>
    (
      (await (await owner.call('GET', '/api/onboarding')).json()) as {
        access: {
          issues?: Array<{
            code: string;
            incompleteCount?: number;
            target: { tab: string; itemId?: string };
          }>;
          channels: {
            whatsapp: {
              can_simulate: boolean;
              ready: boolean;
              issues?: Array<{
                code: string;
                blocks: string[];
                target: { tab: string; itemId?: string };
              }>;
            };
          };
        };
      }
    ).access;

  // 1) Nenhum item -> offer_missing
  db.sqlite.prepare('DELETE FROM catalog_items WHERE tenant_id=?').run(owner.id);
  let access = await getAccess();
  let data = await home(owner.call);
  assert.ok(access.issues?.some((i) => i.code === 'offer_missing' && i.target.tab === 'servicos'));
  assert.equal(step(data, 'offers').done, false);
  assert.equal(step(data, 'offers').incompleteCount, undefined);

  // 2) Apenas itens incompletos (ex.: 2 sugestões sem preço) -> offer_incomplete com itemId e contagem
  seedCatalogFixture(db.sqlite, owner.id, [
    {
      id: 's-corte',
      kind: 'service',
      name: 'Corte',
      duration: '60 min',
      modality: 'presencial',
      pricing: 'paid',
    },
    {
      id: 's-escova',
      kind: 'service',
      name: 'Escova',
      duration: '45 min',
      modality: 'presencial',
      pricing: 'paid',
    },
  ]);
  access = await getAccess();
  data = await home(owner.call);
  const incIssue = access.issues?.find((i) => i.code === 'offer_incomplete');
  assert.ok(incIssue);
  assert.equal(incIssue.incompleteCount, 2);
  assert.equal(incIssue.target.tab, 'servicos');
  assert.ok(incIssue.target.itemId);
  assert.equal(step(data, 'offers').done, false);
  assert.equal(step(data, 'offers').incompleteCount, 2);
  assert.equal(step(data, 'offers').itemId, incIssue.target.itemId);

  // 3) Apenas desativados -> offer_missing (item desativado não é sugestão para completar)
  db.sqlite.prepare('UPDATE catalog_items SET available=0 WHERE tenant_id=?').run(owner.id);
  access = await getAccess();
  assert.ok(access.issues?.some((i) => i.code === 'offer_missing'));
  assert.ok(!access.issues?.some((i) => i.code === 'offer_incomplete'));

  // 4) Apto sem seleção -> sem offer_missing nem offer_incomplete; pede selection
  seedCatalogFixture(db.sqlite, owner.id, [
    {
      id: 's-corte',
      kind: 'service',
      name: 'Corte',
      duration: '60 min',
      modality: 'presencial',
      pricing: 'paid',
      price: '80',
      price_cents: 8000,
    },
  ]);
  db.sqlite.prepare('DELETE FROM agenda_attendance WHERE tenant_id=?').run(owner.id);
  access = await getAccess();
  assert.ok(
    !access.issues?.some((i) => i.code === 'offer_missing' || i.code === 'offer_incomplete'),
  );
  assert.ok(access.issues?.some((i) => i.code === 'selection' && i.target.tab === 'atendimento'));

  // 5) Selecionado tornou-se inválido (desativado) -> offer_incomplete apontando para o itemId
  const saveSel = await owner.call('PUT', '/api/attendance/selection', {
    vertical: 'agenda',
    updated_at: null,
    service_ids: ['s-corte'],
    allow_catalog_actions: false,
  });
  assert.equal(saveSel.status, 200, await saveSel.clone().text());
  db.sqlite
    .prepare("UPDATE catalog_items SET available=0 WHERE tenant_id=? AND id='s-corte'")
    .run(owner.id);
  access = await getAccess();
  const invalidSel = access.issues?.find((i) => i.code === 'offer_incomplete');
  assert.ok(invalidSel);
  assert.equal(invalidSel.target.itemId, 's-corte');
});

test('Sem conexão simula mas não ativa, salva endereço sem descrição e revisão anterior falha após mudança', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  db.sqlite
    .prepare(
      "UPDATE tenants SET preset_id='agenda_services_products', niche_template='salon' WHERE id=?",
    )
    .run(owner.id);
  db.sqlite
    .prepare(
      "INSERT OR REPLACE INTO agenda_config(tenant_id, schedule_mode, agenda_ready_at) VALUES(?, 'pazo', datetime('now'))",
    )
    .run(owner.id);

  // Salva endereço válido SEM descrição (descrição é opcional e vira recomendação)
  const patchRes = await owner.call('PATCH', '/api/business/config', {
    business_name: 'Studio Bela',
    business_description: null,
    address: 'Rua das Flores, 100',
    hours: 'Seg a Sex 09h às 18h',
  });
  assert.equal(patchRes.status, 200, await patchRes.clone().text());

  // Serviço pronto, produto secundário vazio, sem conexão
  seedCatalogFixture(db.sqlite, owner.id, [
    {
      id: owner.serviceId,
      kind: 'service',
      name: 'Corte',
      duration: '60 min',
      modality: 'presencial',
      pricing: 'paid',
      price: '80',
      price_cents: 8000,
    },
  ]);
  const selRes = await owner.call('PUT', '/api/attendance/selection', {
    vertical: 'agenda',
    updated_at: null,
    service_ids: [owner.serviceId],
    allow_catalog_actions: false,
  });
  assert.equal(selRes.status, 200, await selRes.clone().text());

  const onboarding = (await (await owner.call('GET', '/api/onboarding')).json()) as {
    access: {
      channels: {
        whatsapp: {
          can_simulate: boolean;
          ready: boolean;
          issues?: Array<{ code: string; blocks: string[] }>;
        };
      };
    };
  };
  // Produto secundário vazio não bloqueia serviço; sem conexão simula mas não ativa
  assert.equal(onboarding.access.channels.whatsapp.can_simulate, true);
  assert.equal(onboarding.access.channels.whatsapp.ready, false);
  const connIssue = onboarding.access.channels.whatsapp.issues?.find(
    (i) => i.code === 'connection',
  );
  assert.deepEqual(connIssue?.blocks, ['activate']);
  const descIssue = onboarding.access.channels.whatsapp.issues?.find(
    (i) => i.code === 'description',
  );
  assert.deepEqual(descIssue?.blocks, []);

  // Conecta WhatsApp, pede revisão, altera negócio e verifica que confirmação com revisão anterior falha (409)
  const accountId = connectWhatsAppFixture(db.sqlite, owner.id, {
    phone: '5511999992040',
    token: 'enc',
    health: 'connected',
    diagnosedAt: new Date().toISOString(),
  });
  const reviewRes = await owner.call(
    'GET',
    `/api/workspace/operational?channelAccountId=${accountId}`,
  );
  assert.equal(reviewRes.status, 200, await reviewRes.clone().text());
  const { review } = (await reviewRes.json()) as { review: { id: string } };
  assert.ok(review.id);

  // Altera o endereço após a revisão
  const changed = await owner.call('PATCH', '/api/business/config', {
    address: 'Rua das Flores, 200',
  });
  assert.equal(changed.status, 200);

  // Tentativa de ativar com a revisão antiga falha com 409
  const staleActivate = await owner.call('POST', '/api/workspace/operational', {
    channelAccountId: accountId,
    enabled: true,
    expectedConnectionVersion: 0,
    expectedAiVersion: 0,
    reviewId: review.id,
  });
  assert.equal(staleActivate.status, 409);
});

test('Precisa de você fica só com quem cuida do negócio', async (t) => {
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
  aiAnswered(db, owner.id, 'conv-m');
  const tenant = (await getTenantById(env.DB, owner.id))!;
  const member = await loadWorkspaceHome(env, tenant, 1, false);
  assert.deepEqual(member.needs, []);
  assert.equal(member.day?.kind, 'agenda');
  const manager = await loadWorkspaceHome(env, tenant, 1, true);
  assert.ok(manager.needs.some((need) => need.id === 'owner_question'));
});

test('caso grave vem primeiro e não se repete nas conversas que esperam', async (t) => {
  const { db, env, owner } = await tenantAccessFixture(t);
  const accountId = connectWhatsAppFixture(db.sqlite, owner.id, {
    phone: '5511999990003',
    token: 'enc',
  });
  for (const id of ['grave', 'comum'])
    db.sqlite.exec(`INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,ai_paused,handoff_at,last_inbound_at)
      VALUES('${id}','${owner.id}','whatsapp',${accountId},'55118888${id}',1,datetime('now'),datetime('now'))`);
  await insertGraveCase(env.DB, owner.id, 'grave', 'Dor forte e sangramento');
  aiAnswered(db, owner.id, 'comum');
  const { needs } = await home(owner.call);
  assert.deepEqual(
    needs.map((need) => [need.id, need.count, need.about, need.conversation?.id]),
    [
      ['ai_paused', 1, undefined, undefined],
      ['grave_case', 1, 'Dor forte e sangramento', 'grave'],
      ['waiting_conversations', 1, undefined, 'comum'],
    ],
  );
});

test('bloquear todo mundo cria um bloqueio para cada pessoa', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  const response = await owner.call('POST', '/api/agenda/blocks', {
    everyone: true,
    startsAt: '2026-12-24T00:00',
    endsAt: '2026-12-25T00:00',
  });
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
