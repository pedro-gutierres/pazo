import { handoffRule, seedRule } from '../helpers/rule-fixtures';
import test from 'node:test';
import assert from 'node:assert/strict';
import { patchTenantConfig, isCrucialConfigComplete } from '../../src/account';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { getAccountChannelSettings, patchAccountChannelSettings } from '../../src/channels';
import {
  loadConsultiveRuleForProfile,
  upsertConsultiveProfileRuleStatement,
} from '../../src/rules';
import { buildSystemPromptParts } from '../../src/attendance/prompt';
import worker from '../../src/index';
import { createSessionToken } from '../../src/account/auth';
import type { Env } from '../../src/shared/types';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { testDb } from '../helpers/fixtures';

function setup() {
  const db = testDb();
  return db;
}

test('business and channel saves preserve each other and the prompt uses funnel behavior', async () => {
  const db = setup();
  const initial = {
    business_name: 'Uma clínica',
    hours: 'Segunda 09h',
  };
  await db
    .prepare(
      "INSERT INTO tenants(id,name,business_profile,preset_id) VALUES(?1,?2,?3,'consultive_leads')",
    )
    .bind('a', 'Uma clínica', JSON.stringify(initial))
    .run();
  seedCatalogFixture(db.sqlite, 'a', [{ id: 'consulta', name: 'Consulta', duration: '30 min' }]);
  const accountId = connectWhatsAppFixture(db.sqlite, 'a', { phone: 'phone-a' });
  const ruleId = await seedRule(db as any, 'a', {
    ...handoffRule,
    behavior: { tone: 'tecnico', voice_replies: true },
  });
  await upsertConsultiveProfileRuleStatement(db as any, {
    tenantId: 'a',
    attendanceId: 'default',
    ruleId,
    allowCatalogActions: false,
    expectedProfileRevision: 1,
  }).run();
  await patchAccountChannelSettings(db as any, {
    tenantId: 'a',
    channel: 'whatsapp',
    channelAccountId: accountId,
    typingIndicator: true,
    expectedRevision: null,
  });
  const afterBusiness = await patchTenantConfig(db as any, 'a', {
    service_location_details: 'No endereço do negócio.',
    address: 'Rua Nova',
    business_name: 'Novo nome',
  });
  const settings = await getAccountChannelSettings(db as any, 'a', 'whatsapp', accountId);
  const loadedTenant = (await getTenantById(db as any, 'a'))!;
  assert.equal(settings?.typing_indicator, true);
  assert.equal(afterBusiness.address, 'Rua Nova');
  assert.equal(afterBusiness.business_name, 'Novo nome');
  assert.equal(
    (await db.prepare('SELECT name FROM tenants WHERE id=?1').bind('a').first<any>()).name,
    'Uma clínica',
  );
  assert.equal(isCrucialConfigComplete(afterBusiness, undefined, loadedTenant.catalog), true);
  const rule = await loadConsultiveRuleForProfile(db as any, 'a', 'default');
  const prompt = buildSystemPromptParts(
    afterBusiness,
    {
      nowBrasiliaStr: 'agora',
      catalog: loadedTenant.catalog,
      rule,
    },
    'whatsapp',
  ).staticPrompt;
  assert.ok(
    prompt.indexOf('INFORMAÇÕES E POLÍTICAS DO NEGÓCIO') <
      prompt.indexOf('O QUE FAZER NESTA CONVERSA'),
  );
  assert.ok(prompt.includes('Rua Nova'));
  assert.ok(prompt.includes('técnico e seguro'));
  assert.equal(rule?.behavior?.voice_replies, true);
});

test('separate authenticated save routes preserve business and WhatsApp values', async () => {
  const db = setup();
  const initial = {
    business_name: 'Teste',
    hours: 'Segunda 09h',
  };
  await db
    .prepare(
      "INSERT INTO tenants(id,name,business_profile,preset_id) VALUES(?1,?2,?3,'consultive_leads')",
    )
    .bind('tenant', 'Teste', JSON.stringify(initial))
    .run();
  seedCatalogFixture(db.sqlite, 'tenant', [
    { id: 'consulta', name: 'Consulta', duration: '30 min' },
  ]);
  const waAccountId = connectWhatsAppFixture(db.sqlite, 'tenant', { phone: 'phone-tenant' });
  const inserted = await db
    .prepare(
      "INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES('tenant','admin@test.com','hash','Admin','user')",
    )
    .run();
  const userId = inserted.meta.last_row_id;
  await db.prepare("UPDATE tenants SET owner_user_id=?1 WHERE id='tenant'").bind(userId).run();
  const env = {
    DB: db as any,
    AUTH_SECRET: 'test-secret-long-enough',
    INBOX: { send: async () => {} },
    META_APP_SECRETS: 'secret',
  } as Env;
  const session = await createSessionToken(
    { userId, tenantId: 'tenant', email: 'admin@test.com', name: 'Admin', role: 'user' },
    env.AUTH_SECRET,
  );
  const cookie = 'auth_session=' + session;
  const request = (path: string, method: string, body?: unknown) =>
    worker.fetch(
      new Request('https://pazo.test' + path, {
        method,
        headers: { 'X-Requested-With': 'Pazo', cookie, 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      env,
    );
  const ruleId = await seedRule(db as any, 'tenant', handoffRule);
  const profileRule = await request('/api/attendance/profiles/default/rule', 'PUT', {
    ruleId,
    allowCatalogActions: false,
    expectedRevision: 1,
  });
  assert.equal(profileRule.status, 200);
  const channel = await request('/api/channels/whatsapp/config', 'PATCH', {
    channelAccountId: waAccountId,
    expectedRevision: null,
    typing_indicator: true,
  });
  assert.equal(channel.status, 200);
  const business = await request('/api/business/config', 'PATCH', {
    address: 'Rua Um',
    business_name: 'Teste Novo',
  });
  assert.equal(business.status, 200);
  const config = ((await (await request('/api/business/config', 'GET')).json()) as any).config;
  const whatsapp = (
    (await (
      await request(`/api/channels/whatsapp/config?channelAccountId=${waAccountId}`, 'GET')
    ).json()) as any
  ).config;
  assert.equal(config.address, 'Rua Um');
  assert.deepEqual(whatsapp, {
    channelAccountId: waAccountId,
    typing_indicator: true,
    revision: 1,
  });
  assert.equal('channels' in config, false);
  assert.equal('catalog_items' in config, false);
  assert.equal(config.business_name, 'Teste Novo');
  assert.equal(
    (await db.prepare("SELECT name FROM tenants WHERE id='tenant'").first<any>()).name,
    'Teste',
  );
  assert.equal(
    (
      await request('/api/channels/whatsapp/config', 'PATCH', {
        clinical_rules: 'Canal contraditório',
      })
    ).status,
    400,
  );
  assert.equal((await request('/api/business/config', 'PATCH', { tone: 'tecnico' })).status, 400);
});

test('3-screen independent configuration generates accurate prompt', async () => {
  const db = setup();
  const initialConfig = {
    business_name: 'Negócio 3 Telas',
    hours: 'Segunda a Sexta, das 09h às 18h',
  };
  await db
    .prepare('INSERT INTO tenants(id, name, business_profile) VALUES(?1, ?2, ?3)')
    .bind('t-3telas', 'Negócio 3 Telas', JSON.stringify(initialConfig))
    .run();
  seedCatalogFixture(db.sqlite, 't-3telas', [
    {
      id: 'consultoria-premium',
      name: 'Consultoria Premium',
      checked: true,
      duration: '60 min',
      price: '500',
      category: 'Estratégia',
    },
  ]);
  connectWhatsAppFixture(db.sqlite, 't-3telas', { phone: 'phone-3t' });

  // 1. Tela 1 (Dados do Negócio): atualiza dados factuais sem alterar catálogo, playbook nem canal
  const afterTela1 = await patchTenantConfig(db as any, 't-3telas', {
    service_location_details: 'No endereço do negócio.',
    address: 'Av. Paulista, 1000',
    parking: 'Serviço de Valet / Manobrista',
  });
  const loaded = (await getTenantById(db as any, 't-3telas'))!;
  assert.equal(afterTela1.address, 'Av. Paulista, 1000');
  assert.equal(loaded.catalog[0]?.category, 'Estratégia');

  const funnel = {
    ...handoffRule,
    behavior: {
      tone: 'acolhedor' as const,
      response_delay_seconds: 15,
      custom_instructions: 'Sempre mencione o café na recepção.',
    },
    steps: {
      ...handoffRule.steps,
      qualification_questions: ['Qual é o seu objetivo principal?'],
      objections: [{ trigger: 'Achei caro', response: 'Parcelamos em até 12x sem juros.' }],
      faq_items: [{ question: 'Tem estacionamento?', answer: 'Sim, no subsolo com manobrista.' }],
    },
  };
  const promptParts = buildSystemPromptParts(
    afterTela1,
    {
      nowBrasiliaStr: '2026-11-20 10:00',
      catalog: loaded.catalog,
      rule: funnel,
    },
    'whatsapp',
  );
  const fullPrompt = promptParts.staticPrompt;
  assert.ok(fullPrompt.includes('Av. Paulista, 1000'));
  assert.ok(fullPrompt.includes('Consultoria Premium'));
  assert.ok(fullPrompt.includes('PERGUNTAS DE QUALIFICAÇÃO'));
  assert.ok(fullPrompt.includes('Qual é o seu objetivo principal?'));
  assert.ok(fullPrompt.includes('OBJEÇÕES'));
  assert.ok(fullPrompt.includes('Parcelamos em até 12x sem juros.'));
  assert.ok(fullPrompt.includes('BASE DE CONHECIMENTO'));
  assert.ok(fullPrompt.includes('Sim, no subsolo com manobrista.'));
  assert.ok(fullPrompt.includes('responda com a resposta cadastrada'));
  assert.ok(fullPrompt.includes('vem antes de qualquer encaminhamento'));
  assert.ok(fullPrompt.includes('chame perguntar_ao_dono'));
  assert.ok(
    fullPrompt.includes('Falta de informação nunca é motivo para chamar transferir_para_equipe'),
  );
  assert.ok(fullPrompt.includes('Sempre mencione o café na recepção.'));
});
