import { confirmSelection } from '../helpers/confirm-selection';
import assert from 'node:assert/strict';
import { createTestBusinessFor, testDefaultPreset } from '../helpers/workspace-create';
import type { VerticalId } from '../../src/shared/vertical-contract';
import path from 'node:path';
import test from 'node:test';
import { createRegistrationVerification } from '../../src/account/registration-verification';
import { encryptTenantTokenForEnv } from '../../src/account/auth';
import {
  finishClaudeExecution,
  reserveClaudeExecution,
} from '../../src/attendance/engine/circuit-repo';
import { containsPrice } from '../../src/attendance/reply/reply-guards';
import { chatFormatting } from '../../src/attendance/engine/text';
import { returningCustomerProfile } from '../../src/attendance/engine/conversation-context-repo';
import { adaptiveReplyDelay } from '../../src/channels/core/debounce';
import { replyHistory } from '../../src/channels/core/reply-context';
import { flushOperationalAlerts } from '../../src/channels';
import { buildSystemPromptParts } from '../../src/attendance/prompt';
import { executeCatalogLookup } from '../../src/attendance/engine/tools';
import { splitReplyText } from '../../src/attendance/reply/reply-parts';
import type { RuleDefinition } from '../../src/rules/contract';
import worker from '../../src/index';
import type { BotConfig, CatalogItem, Env, QueueJob } from '../../src/shared/types';
import { wavFixture } from '../helpers/audio-fixtures';
import { seedCatalogFixture, seedChannelSettingsFixture } from '../helpers/catalog-fixtures';
import { MockD1Database } from '../helpers/d1-mock';
import {
  claudeText,
  claudeToolUse,
  lastToolResult,
  withQualificationEvidence,
} from '../helpers/rule-fixtures';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

const immediate = { response_delay_seconds: 0 };

function setup() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const env: Env = {
    DB: db as unknown as D1Database,
    INBOX: { send: async () => {} } as unknown as Queue,
    META_APP_SECRETS: 'secret',
    WA_VERIFY_TOKEN: 'verify',
    ANTHROPIC_API_KEY: 'mock-key',
    AUTH_SECRET: 'test-auth-secret-fidelity',
    TOKEN_ENCRYPTION_KEY: 'test-token-key-fidelity',
    GRAPH_VERSION: 'v26.0',
    CLAUDE_MODEL: 'mock-model',
    CLAUDE_EFFORT: 'low',
  };
  return { db, env };
}

async function api(env: Env, url: string, cookie = '', body?: unknown, method?: string) {
  return worker.fetch(
    new Request('https://pazo.test' + url, {
      method: method || (body ? 'POST' : 'GET'),
      headers: { 'X-Requested-With': 'Pazo', cookie, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    env,
  );
}

async function createWorkspace(
  env: Env,
  db: MockD1Database,
  options: {
    modules?: Record<string, boolean>;
    vertical?: 'agenda' | 'store';
    botConfig: BotConfig & { catalog_items?: CatalogItem[] };
    professionals?: {
      name: string;
      workingDays?: number[];
      startHour?: string;
      endHour?: string;
      scope?: { mode: 'all' | 'only'; ids?: string[] };
    }[];
  },
) {
  const email = `${crypto.randomUUID()}@fidelity.test`;
  const code = await createRegistrationVerification(env.DB, email, env.AUTH_SECRET!);
  const verify = await api(env, '/api/auth/register/verify', '', { email, code });
  assert.equal(verify.status, 200);
  const { verificationToken } = (await verify.json()) as {
    verificationToken: string;
  };
  const register = await api(env, '/api/auth/register', '', {
    email,
    password: 'Password123!',
    confirmPassword: 'Password123!',
    verificationToken,
  });
  assert.equal(register.status, 201);
  const accountCookie = register.headers.get('set-cookie')!.split(';')[0];
  const { userSlug } = (await register.json()) as { userSlug: string };

  const workspace = await createTestBusinessFor(
    env,
    accountCookie,
    options.botConfig.business_name || 'Negócio Fidelidade',
    options.vertical,
    options.modules ?? { agenda: true, crm: true, tracking: true },
  );

  const entered = await api(env, `/${userSlug}/${workspace.slug}`, accountCookie);
  assert.equal(entered.status, 200);
  const cookie = entered.headers.get('set-cookie')!.split(';')[0];

  const professionalIds: number[] = [];
  const pros = options.professionals ?? [{ name: 'Dra. Ana', workingDays: [0, 1, 2, 3, 4, 5, 6] }];
  await db.prepare('DELETE FROM business_people WHERE tenant_id = ?1').bind(workspace.id).run();
  for (const pro of pros) {
    const inserted = await db
      .prepare(`INSERT INTO business_people (tenant_id, name, active) VALUES (?1, ?2, 1)`)
      .bind(workspace.id, pro.name)
      .run();
    const personId = Number(inserted.meta.last_row_id);
    await db
      .prepare(
        `INSERT INTO agenda_schedules (person_id, tenant_id, working_days, start_hour, end_hour, break_start, break_end, catalog_scope_json, color)
       VALUES (?1, ?2, ?3, ?4, ?5, NULL, NULL, ?6, '#10b981')`,
      )
      .bind(
        personId,
        workspace.id,
        JSON.stringify(pro.workingDays ?? [0, 1, 2, 3, 4, 5, 6]),
        pro.startHour ?? '08:00',
        pro.endHour ?? '18:00',
        pro.scope ? JSON.stringify(pro.scope) : null,
      )
      .run();
    professionalIds.push(personId);
  }

  const now = new Date().toISOString();
  const encryptedToken = await encryptTenantTokenForEnv('mock-token', env);
  const { catalog_items: catalogItems, ...profileConfig } = options.botConfig;
  await db
    .prepare('UPDATE tenants SET business_profile = ?2 WHERE id = ?1')
    .bind(workspace.id, JSON.stringify(profileConfig))
    .run();
  await db
    .prepare(
      `INSERT INTO agenda_config (tenant_id, schedule_mode, agenda_ready_at)
       VALUES (?1, 'pazo', ?2)
       ON CONFLICT(tenant_id) DO UPDATE SET schedule_mode='pazo', agenda_ready_at=excluded.agenda_ready_at`,
    )
    .bind(workspace.id, now)
    .run();
  seedCatalogFixture(db.sqlite, workspace.id, catalogItems ?? baseCatalog());
  connectWhatsAppFixture(db.sqlite, workspace.id, {
    phone: 'phone-' + workspace.id,
    token: encryptedToken,
    diagnosedAt: now,
    aiEnabled: true,
  });

  return { id: workspace.id, slug: workspace.slug, cookie, professionalIds };
}

async function createRule(env: Env, cookie: string, name: string, definition: RuleDefinition) {
  const behavior = { ...immediate, ...definition.behavior };
  const { steps } = definition;
  if ('qualification_questions' in steps) {
    const response = await api(env, '/api/rules', cookie, { name, steps, behavior });
    const payload = (await response.json()) as any;
    assert.equal(response.status, 201, JSON.stringify(payload));
    return payload.rule as { id: string; steps: any; behavior: any };
  }

  const endpoint = '/api/attendance/selection';
  const { selection: previous } = (await (await api(env, endpoint, cookie)).json()) as any;
  const offers =
    'products' in steps
      ? { vertical: 'store', products: steps.products }
      : {
          vertical: 'agenda',
          service_ids: 'service_ids' in steps ? steps.service_ids : ['avaliacao'],
          delay_tolerance: 'delay_tolerance' in steps ? steps.delay_tolerance : undefined,
        };
  const selected = await confirmSelection((impactId) =>
    api(
      env,
      endpoint,
      cookie,
      {
        ...offers,
        impactId,
        updated_at: previous?.updated_at ?? null,
        allow_catalog_actions: false,
      },
      'PUT',
    ),
  );
  assert.equal(selected.status, 200, await selected.clone().text());
  const common = '/api/attendance/settings';
  const { settings } = (await (await api(env, common, cookie)).json()) as any;
  const saved = await api(
    env,
    common,
    cookie,
    {
      updated_at: settings.updated_at ?? null,
      behavior,
      faq_items: steps.faq_items ?? [],
      objections: 'objections' in steps ? (steps.objections ?? []) : [],
      escalation: 'escalation_rule' in steps ? steps.escalation_rule : undefined,
    },
    'PUT',
  );
  assert.equal(saved.status, 200, await saved.clone().text());
  return { id: 'attendance:business', steps, behavior };
}

function switchAttendanceType(db: MockD1Database, tenantId: string, vertical: string) {
  db.sqlite
    .prepare('UPDATE tenants SET preset_id=? WHERE id=?')
    .run(testDefaultPreset(vertical as VerticalId), tenantId);
}

async function setChannelFunnel(
  db: MockD1Database,
  tenantId: string,
  channel: 'whatsapp' | 'instagram',
  patch: { rule_id: string; allow_catalog_actions?: boolean },
) {
  if (patch.rule_id !== 'attendance:business') {
    seedChannelSettingsFixture(db.sqlite, tenantId, channel, patch);
    return;
  }
  const allow = Number(patch.allow_catalog_actions === true);
  db.sqlite
    .prepare('UPDATE agenda_attendance SET allow_catalog_actions=? WHERE tenant_id=?')
    .run(allow, tenantId);
  db.sqlite
    .prepare('UPDATE store_attendance SET allow_catalog_actions=? WHERE tenant_id=?')
    .run(allow, tenantId);
  db.sqlite
    .prepare('UPDATE channel_accounts SET ai_enabled=1 WHERE tenant_id=? AND channel=?')
    .run(tenantId, channel);
}

async function runInbound(
  env: Env,
  tenantId: string,
  text: string,
  from = '5511999990001',
  waMessageId = crypto.randomUUID(),
) {
  const job: QueueJob = {
    channel: 'whatsapp',
    phoneNumberId: 'phone-' + tenantId,
    from,
    waMessageId,
    type: 'text',
    text,
  };
  await worker.queue(
    {
      messages: [
        {
          body: job,
          attempts: 1,
          ack() {},
          retry() {
            throw new Error('Unexpected queue retry');
          },
        },
      ],
    } as unknown as MessageBatch<QueueJob>,
    env,
  );
}

async function runSimulation(
  env: Env,
  cookie: string,
  ruleId: string,
  message: string,
  channel: 'whatsapp' | 'instagram' = 'whatsapp',
) {
  const res = await api(env, '/api/attendance/simulation', cookie, {
    requestId: crypto.randomUUID(),
    ruleId,
    channel,
    message,
  });
  const body = (await res.json()) as any;
  assert.equal(res.status, 200, JSON.stringify(body));
  return body as { reply: string; action?: string };
}

type ClaudeMockHandler = (body: any, callIndex: number) => Record<string, unknown>;

function mockExternal(handler: ClaudeMockHandler) {
  const original = globalThis.fetch;
  const aiCalls: any[] = [];
  const whatsappMessages: string[] = [];
  let aiIndex = 0;

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (url.includes('anthropic')) {
      aiCalls.push(body);
      return Response.json(handler(body, ++aiIndex));
    }
    if (url.endsWith('/messages')) {
      if (body?.type === 'text' && body?.text?.body) {
        whatsappMessages.push(body.text.body);
      }
      return Response.json({ messages: [{ id: 'wamid-out-' + crypto.randomUUID() }] });
    }
    throw new Error('Unexpected fetch in fidelity test: ' + url);
  };

  return {
    aiCalls,
    whatsappMessages,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

function baseCatalog(): CatalogItem[] {
  return [
    {
      id: 'avaliacao',
      kind: 'service',
      modality: 'presencial',
      name: 'Avaliação Inicial',
      duration: '30 min',
      pricing: 'paid',
      price: '100',
      currency: 'BRL',
      checked: true,
      note: 'Avaliação completa de diagnóstico.',
    },
    {
      id: 'limpeza',
      kind: 'service',
      modality: 'presencial',
      name: 'Limpeza Profunda',
      duration: '45 min',
      pricing: 'paid',
      price: '150',
      currency: 'BRL',
      checked: true,
      note: 'Procedimento completo de limpeza.',
      deposit_percent: 30,
      payment_methods: ['Pix'],
      payment_instructions: 'Sinal de 30% via Pix antes do atendimento.',
    },
    {
      id: 'cortesia',
      kind: 'service',
      modality: 'ambos',
      name: 'Consulta de Cortesia',
      duration: '20 min',
      pricing: 'free',
      checked: true,
      note: 'Primeiro bate-papo sem custo.',
    },
    {
      id: 'kit',
      kind: 'physical',
      pricing: 'paid',
      name: 'Kit Cuidados',
      price: '50',
      currency: 'BRL',
      checked: true,
      note: 'Kit diário com escova e creme especial.',
      fulfillment: 'Retirada na recepção ou envio pelos Correios.',
      checkout_url: 'https://example.test/kit',
    },
    {
      id: 'guia',
      kind: 'digital',
      pricing: 'paid',
      name: 'Guia Digital',
      price: '29',
      currency: 'BRL',
      checked: true,
      note: 'Guia prático em PDF.',
      fulfillment: 'Enviado por e-mail imediatamente.',
      no_checkout_url: true,
      payment_instructions: 'Pague via Pix na chave financeiro@negocio.test e envie o comprovante.',
    },
    {
      id: 'reuniao',
      kind: 'service',
      name: 'Reunião de Diagnóstico',
      duration: '30 min',
      pricing: 'free',
      checked: true,
      modality: 'online',
      note: 'Conversa online para entender seu projeto.',
    },
  ];
}

test('Partes respeitam o limite por canal e conservam parâmetros de URLs', () => {
  const url = 'https://example.test/checkout?ref=abc%2Fdef&key=123';
  for (const instagram of [false, true]) {
    const maximum = instagram ? 1000 : 4000;
    const size = (part: string) => (instagram ? Buffer.byteLength(part) : part.length);
    const emoji = '🙂';
    const prefix = emoji.repeat(Math.floor((maximum - 10) / size(emoji)));
    const parts = splitReplyText(`${prefix} ${url} Obrigado.`, instagram);
    assert.ok(parts.length > 1);
    assert.ok(parts.every((part) => size(part) <= maximum));
    assert.ok(parts.some((part) => part.includes(url)));
    assert.equal(parts.join(' ').match(/https:\/\//g)?.length, 1);
  }
  const oversized = `https://example.test/checkout?ref=${'a'.repeat(1000)}`;
  const instagram = splitReplyText(`Pague por aqui: ${oversized}`, true);
  assert.match(instagram.join(' '), /Peça outro link/);
  assert.doesNotMatch(instagram.join(' '), /https:\/\//);
  assert.ok(splitReplyText(oversized, false)[0].includes(oversized));

  const prefix = 'https://example.test/';
  const exactFit = prefix + 'a'.repeat(1000 - prefix.length - 2) + '\u0600';
  assert.deepEqual(splitReplyText(exactFit + '<fim>', true), [exactFit, '<fim>']);
});

test('Checkout autorizado depois de cinco mil caracteres ainda é enviado inteiro em texto', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Atelier Aurora',
      hours: 'Segunda a sexta, 09h às 18h',
      catalog_items: baseCatalog(),
    },
  });
  switchAttendanceType(db, ws.id, 'store');
  const rule = await createRule(env, ws.cookie, 'Venda do kit', {
    steps: { products: [{ id: 'kit' }] },
    behavior: { ...immediate, voice_replies: true },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id });
  const link = 'https://example.test/kit';
  const network = mockExternal(() => claudeText('Informações sobre o kit. '.repeat(201) + link));
  try {
    await runInbound(env, ws.id, 'Quero comprar o kit.');
    assert.ok(network.whatsappMessages.length > 1);
    assert.ok(network.whatsappMessages.every((part) => part.length <= 4000));
    assert.match(network.whatsappMessages.at(-1)!, /https:\/\/example\.test\/kit$/);
  } finally {
    network.restore();
  }
});

test('1. Saudação simples ("Oi, tudo bem?") passa direto pelo motor no tom da regra sem trava robótica', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Atelier Aurora',
      hours: 'Segunda a sexta, 09h às 18h',
      catalog_items: baseCatalog(),
    },
  });

  const funnel = await createRule(env, ws.cookie, 'Agendamento Sofisticado', {
    steps: { service_ids: ['avaliacao'] },
    behavior: { tone: 'sofisticado', response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: funnel.id });

  const prodMock = mockExternal((body) => {
    const prompt = body.system.map((b: any) => b.text).join('\n');
    assert.match(prompt, /Tom: sofisticado e caloroso/);
    assert.match(prompt, /simples "oi" ou "bom dia"/);
    return claudeText(
      'Olá! Que prazer falar com você. Como posso auxiliar no seu agendamento na Atelier Aurora?',
    );
  });
  try {
    await runInbound(env, ws.id, 'Oi, tudo bem?');
    assert.equal(prodMock.aiCalls.length, 1, 'Não deve existir chamada prévia de classificador');
    assert.equal(prodMock.whatsappMessages.length, 1);
    assert.match(prodMock.whatsappMessages[0], /Atelier Aurora/);
    assert.doesNotMatch(prodMock.whatsappMessages[0], /pedido ou.*contratar|já está em andamento/i);
  } finally {
    prodMock.restore();
  }

  const simMock = mockExternal((body) => {
    const prompt = body.system.map((b: any) => b.text).join('\n');
    assert.match(prompt, /Tom: sofisticado e caloroso/);
    return claudeText('Olá! Que prazer falar com você. Em que posso ajudar hoje?');
  });
  try {
    const sim = await runSimulation(env, ws.cookie, funnel.id, 'Oi, tudo bem?');
    assert.equal(simMock.aiCalls.length, 1);
    assert.match(sim.reply, /prazer falar com você/);
    assert.doesNotMatch(sim.reply, /pedido ou.*contratar|já está em andamento/i);
  } finally {
    simMock.restore();
  }
});

test('Atendimento comum é lido na produção e no simulador junto com a oferta da Agenda', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Atelier Aurora',
      hours: 'Segunda a sexta, 09h às 18h',
      catalog_items: baseCatalog(),
    },
  });
  const rule = await createRule(env, ws.cookie, 'Agendamento', {
    steps: { service_ids: ['avaliacao'] },
    behavior: { tone: 'sofisticado' },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id });
  const url = '/api/attendance/settings';
  const { settings: initial } = (await (await api(env, url, ws.cookie)).json()) as any;
  const body = {
    updated_at: initial.updated_at,
    behavior: { tone: 'acolhedor', response_delay_seconds: 0 },
    faq_items: [{ question: 'Tem estacionamento?', answer: 'Há duas vagas na frente.' }],
    objections: [{ trigger: 'Não consigo chegar no horário', response: 'Posso ver outro dia.' }],
    escalation: 'Passe para a equipe se o cliente tiver perdido um objeto.',
  };
  const invalid = await api(env, url, ws.cookie, { ...body, updated_at: 'inválido' }, 'PUT');
  assert.equal(invalid.status, 400);
  const saved = await api(env, url, ws.cookie, body, 'PUT');
  assert.equal(saved.status, 200);
  const { settings } = (await saved.json()) as {
    settings: { updated_at: string };
  };
  assert.ok(settings.updated_at);
  const stale = await api(env, url, ws.cookie, { ...body, faq_items: [] }, 'PUT');
  assert.equal(stale.status, 409);
  const loaded = await api(env, url, ws.cookie);
  assert.deepEqual(await loaded.json(), { settings });

  const network = mockExternal((request) => {
    const prompt = request.system.map((item: { text: string }) => item.text).join('\n');
    assert.match(prompt, /Tom: acolhedor e gentil/);
    assert.match(prompt, /Há duas vagas na frente/);
    assert.match(prompt, /Posso ver outro dia/);
    assert.match(prompt, /perdido um objeto/);
    assert.match(prompt, /Agendar horário/);
    assert.ok(request.tools.some((tool: { name: string }) => tool.name === 'agendar_horario'));
    return claudeText('Há duas vagas na frente.');
  });
  try {
    await runInbound(env, ws.id, 'Tem estacionamento?');
    assert.equal(network.whatsappMessages.length, 1);
    const simulation = await runSimulation(env, ws.cookie, rule.id, 'Tem estacionamento?');
    assert.equal(simulation.reply, 'Há duas vagas na frente.');
    assert.equal(network.aiCalls.length, 2);
  } finally {
    network.restore();
  }
});

for (const vertical of ['agenda', 'store'] as const) {
  test(`Ofertas da ${vertical} valem nos dois canais e no simulador sem vínculo por canal`, async () => {
    const { db, env } = setup();
    const ws = await createWorkspace(env, db, {
      vertical,
      modules: { agenda: vertical === 'agenda' },
      botConfig: { business_name: 'Negócio', hours: 'Todos os dias', catalog_items: baseCatalog() },
    });
    const endpoint = '/api/attendance/selection';
    const input = {
      vertical,
      updated_at: null,
      allow_catalog_actions: false,
      ...(vertical === 'agenda' ? { service_ids: ['limpeza'] } : { products: [{ id: 'kit' }] }),
    };
    const saved = await confirmSelection((impactId) =>
      api(env, endpoint, ws.cookie, { ...input, impactId }, 'PUT'),
    );
    assert.equal(saved.status, 200, await saved.clone().text());
    const { selection } = (await saved.json()) as {
      selection: { updated_at: string };
    };
    assert.equal((await api(env, endpoint, ws.cookie, input, 'PUT')).status, 409);
    assert.deepEqual(await (await api(env, endpoint, ws.cookie)).json(), { selection });
    const { access } = (await (await api(env, '/api/onboarding', ws.cookie)).json()) as any;
    assert.equal(access.channels.whatsapp.rule.id, 'attendance:business');
    assert.deepEqual(access.channels.whatsapp.rule, access.channels.instagram.rule);
    assert.equal(access.channels.whatsapp.enabled, false);
    const connection = access.channels.whatsapp.connection;
    assert.ok(connection?.channelAccountId);
    const review = await api(
      env,
      '/api/workspace/operational?channelAccountId=' + connection.channelAccountId,
      ws.cookie,
    );
    assert.equal(review.status, 200, await review.clone().text());
    const {
      review: { id },
    } = (await review.json()) as any;
    const enabled = await api(env, '/api/workspace/operational', ws.cookie, {
      channelAccountId: connection.channelAccountId,
      expectedAiVersion: connection.aiVersion,
      expectedConnectionVersion: connection.connectionVersion,
      enabled: true,
      reviewId: id,
    });
    assert.equal(enabled.status, 200, await enabled.clone().text());
    const settings = await api(
      env,
      '/api/attendance/settings',
      ws.cookie,
      {
        updated_at: null,
        behavior: { response_delay_seconds: 0 },
        faq_items: [],
        objections: [],
      },
      'PUT',
    );
    assert.equal(settings.status, 200);

    const run = (simulate: boolean) =>
      mockExternal((body, call) => {
        if (call === 1) {
          const prompt = body.system.map((item: { text: string }) => item.text).join('\n');
          assert.match(prompt, vertical === 'agenda' ? /Limpeza Profunda/ : /Kit Cuidados/);
          assert.match(
            prompt,
            vertical === 'agenda'
              ? /Conduza o cliente até escolher um serviço/
              : /Apresente os produtos como parte do time de atendimento/,
          );
          const toolNames = body.tools.map((tool: { name: string }) => tool.name);
          assert.ok(
            toolNames.includes(vertical === 'agenda' ? 'agendar_horario' : 'obter_link_compra'),
          );
          assert.ok(
            !toolNames.includes(vertical === 'agenda' ? 'obter_link_compra' : 'agendar_horario'),
          );
          return vertical === 'agenda'
            ? claudeToolUse('agendar_horario', {
                service_id: 'limpeza',
                customer_name: 'Beatriz',
                scheduled_at: simulate ? '2030-04-11 10:00' : '2030-04-10 10:00',
              })
            : claudeToolUse('obter_link_compra', { product_id: 'kit' });
        }
        assert.equal(lastToolResult(body)?.ok, true);
        return claudeText(vertical === 'agenda' ? 'Horário confirmado.' : 'Aqui está seu link.');
      });
    const message =
      vertical === 'agenda'
        ? 'Aceito o sinal via Pix. Sou Beatriz e quero agendar a limpeza às 10h.'
        : 'Quero comprar o Kit Cuidados.';
    const production = run(false);
    try {
      await runInbound(env, ws.id, message);
      assert.equal(production.whatsappMessages.length, 1);
      assert.ok(production.aiCalls.length > 0);
    } finally {
      production.restore();
    }
    const simulation = run(true);
    try {
      const result = await runSimulation(env, ws.cookie, 'attendance:business', message);
      assert.ok(result.reply);
      assert.ok(simulation.aiCalls.length > 0);
      assert.equal(
        db.sqlite.prepare('SELECT count(*) AS total FROM appointments WHERE tenant_id=?').get(ws.id)
          ?.total,
        vertical === 'agenda' ? 1 : 0,
      );
    } finally {
      simulation.restore();
    }
  });
}

test('Consultivo combina preferências comuns e qualificação na produção e no simulador', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    vertical: 'consultive',
    modules: { agenda: false, crm: true },
    botConfig: { business_name: 'Consultoria', business_description: 'Consultoria para equipes.' },
  });
  const rulesPath = '/api/rules';
  const invalid = await api(env, rulesPath, ws.cookie, {
    name: 'Somente dúvidas',
    steps: { faq_items: [{ question: 'Quando abre?', answer: 'Às 9h.' }] },
  });
  assert.equal(invalid.status, 400);
  const rule = await createRule(env, ws.cookie, 'Primeira conversa', {
    steps: { qualification_questions: ['Como sua equipe trabalha hoje?'], attendance_mode: 'chat' },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id });
  const saved = await api(
    env,
    '/api/attendance/settings',
    ws.cookie,
    {
      updated_at: null,
      behavior: { response_delay_seconds: 0 },
      faq_items: [{ question: 'Atende equipes distantes?', answer: 'Atendemos em todo o Brasil.' }],
      objections: [],
    },
    'PUT',
  );
  assert.equal(saved.status, 200);

  const message = 'Vocês atendem equipes de outros estados?';
  const network = mockExternal((body) => {
    const prompt = body.system.map((item: { text: string }) => item.text).join('\n');
    assert.match(prompt, /Atendemos em todo o Brasil/);
    assert.match(prompt, /Como sua equipe trabalha hoje/);
    assert.match(prompt, /Qualifique o .* com as perguntas definidas/);
    assert.ok(
      body.tools.some(({ name }: { name: string }) => name === 'registrar_evidencia_qualificacao'),
    );
    return claudeText('Atendemos em todo o Brasil.');
  });
  try {
    await runInbound(env, ws.id, message);
    assert.equal(network.whatsappMessages.length, 1);
    const result = await runSimulation(env, ws.cookie, rule.id, message);
    assert.equal(result.reply, 'Como sua equipe trabalha hoje?');
    assert.equal(network.aiCalls.length, 2);
  } finally {
    network.restore();
  }
});

test('Agenda usa a seleção compartilhada e recusa os contratos de regra por canal', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    vertical: 'agenda',
    botConfig: { business_name: 'Clínica', hours: 'Todos os dias', catalog_items: baseCatalog() },
  });
  assert.equal((await api(env, '/api/rules', ws.cookie)).status, 409);
  assert.equal(
    (await api(env, '/api/channels/whatsapp/config', ws.cookie, { rule_id: 'legacy' }, 'PATCH'))
      .status,
    400,
  );
  const endpoint = '/api/attendance/selection';
  const selection = {
    vertical: 'agenda',
    updated_at: null,
    service_ids: ['limpeza'],
    allow_catalog_actions: false,
  };
  assert.equal(
    (await api(env, endpoint, ws.cookie, { ...selection, source: { channel: 'whatsapp' } }, 'PUT'))
      .status,
    400,
  );
  assert.equal(
    (
      await confirmSelection((impactId) =>
        api(env, endpoint, ws.cookie, { ...selection, impactId }, 'PUT'),
      )
    ).status,
    200,
  );
  assert.equal((await api(env, endpoint, ws.cookie, selection, 'PUT')).status, 409);
  const { access } = (await (await api(env, '/api/onboarding', ws.cookie)).json()) as any;
  assert.equal(access.channels.whatsapp.rule.id, 'attendance:business');
  assert.deepEqual(access.channels.whatsapp.rule, access.channels.instagram.rule);
});

test('Resposta vazia pede reformulação e só anuncia transferência quando a ferramenta a registra', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Atelier Aurora',
      hours: 'Segunda a sexta, 09h às 18h',
      catalog_items: baseCatalog(),
    },
  });
  const funnel = await createRule(env, ws.cookie, 'Agendamento', {
    steps: { service_ids: ['avaliacao'] },
    behavior: immediate,
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: funnel.id });

  const network = mockExternal((_body, call) => {
    if (call === 1) return claudeText('<<<ação interna>>>');
    if (call === 2) return claudeText('Posso ajudar com os horários.');
    if (call === 3) {
      return claudeToolUse('transferir_para_equipe', {
        reason: 'Precisa de suporte',
        support: true,
      });
    }
    return claudeText('');
  });
  try {
    await runInbound(env, ws.id, 'Quero informações');
    await runInbound(env, ws.id, 'Quais são os horários?');
    await runInbound(env, ws.id, 'Preciso de suporte', '5511999990002');
    assert.deepEqual(network.whatsappMessages, [
      'Não consegui processar sua mensagem agora. Pode reformular?',
      'Posso ajudar com os horários.',
      'Vou encaminhar sua mensagem para a equipe, que responde assim que possível.',
    ]);
    const states = db.sqlite
      .prepare(
        `SELECT ai_paused,handoff_reason,
          round((julianday(ai_resume_at)-julianday(handoff_at))*24,2) AS resume_hours
        FROM conversations ORDER BY external_contact_id`,
      )
      .all()
      .map((row) => ({ ...row }));
    assert.deepEqual(states, [
      { ai_paused: 0, handoff_reason: null, resume_hours: null },
      { ai_paused: 1, handoff_reason: 'Precisa de suporte', resume_hours: 12 },
    ]);
  } finally {
    network.restore();
  }
});

test('2. Funil schedule_service misto (pago + gratuito) respeita prioridade, preço/cortesia e pagamento antecipado', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Clínica Mista',
      hours: 'Segunda a sexta, 08h às 18h',
      catalog_items: baseCatalog(),
    },
  });

  const funnel = await createRule(env, ws.cookie, 'Serviços Pagos e Gratuitos', {
    steps: { service_ids: ['limpeza', 'cortesia'] },
    behavior: { price_strategy: 'direto', response_delay_seconds: 0 },
  });
  assert.deepEqual(funnel.steps.service_ids, ['limpeza', 'cortesia']);
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: funnel.id });

  const prodMock = mockExternal((body, call) => {
    const prompt = body.system.map((b: any) => b.text).join('\n');
    assert.match(prompt, /OFERTAS PRIORITÁRIAS DESTA REGRA/);
    assert.match(
      prompt,
      /Limpeza Profunda[^\n]*R\$ 150,00[^\n]*Sinal de 30% do preço para reservar/,
    );
    assert.match(prompt, /Consulta de Cortesia[^\n]*Gratuito/);
    assert.ok(
      prompt.indexOf('- Limpeza Profunda') < prompt.indexOf('- Consulta de Cortesia'),
      'Ordem de preferência da regra deve ser preservada no prompt',
    );
    assert.match(prompt, /confirme que o contato as aceita antes de agendar/);
    assert.match(
      prompt,
      /Priorize oferecer os serviços na ordem de preferência configurada na regra/,
    );

    if (call === 1) {
      return claudeToolUse('agendar_horario', {
        customer_name: 'Beatriz',
        service_id: 'limpeza',
        scheduled_at: '2030-04-10 10:00',
      });
    }
    assert.equal(lastToolResult(body)?.ok, true);
    return claudeText(
      'Limpeza Profunda agendada para 10/04 às 10:00! Lembre do sinal de 30% via Pix.',
    );
  });
  try {
    await runInbound(
      env,
      ws.id,
      'Aceito o sinal via Pix, pode agendar Limpeza Profunda em 10/04/2030 às 10h, sou Beatriz',
    );
    const saved = await db
      .prepare(
        'SELECT contact_name, service_name, duration, scheduled_at FROM appointments WHERE tenant_id = ?1',
      )
      .bind(ws.id)
      .first<any>();
    assert.deepEqual(
      { ...saved },
      {
        contact_name: 'Beatriz',
        service_name: 'Limpeza Profunda',
        duration: '45 min',
        scheduled_at: '2030-04-10 10:00',
      },
    );
  } finally {
    prodMock.restore();
  }

  const simMock = mockExternal((body, call) => {
    if (call === 1) {
      return claudeToolUse('agendar_horario', {
        customer_name: 'Lucas',
        service_id: 'cortesia',
        scheduled_at: '2030-04-11 15:00',
      });
    }
    assert.equal(lastToolResult(body)?.ok, true);
    return claudeText('Consulta de Cortesia reservada como exemplo para 11/04 às 15:00.');
  });
  try {
    const sim = await runSimulation(
      env,
      ws.cookie,
      funnel.id,
      'Quero a Consulta de Cortesia dia 11/04 às 15h',
    );
    assert.equal(sim.action, 'schedule');
    assert.equal(
      await db
        .prepare('SELECT count(*) AS n FROM appointments WHERE tenant_id = ?1')
        .bind(ws.id)
        .first('n'),
      1,
    );
  } finally {
    simMock.restore();
  }
});

test('3. allow_catalog_actions = false permite consultar o catálogo inteiro, mas bloqueia venda e agendamento fora da regra', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Estúdio Foco',
      hours: 'Segunda a sexta, 08h às 18h',
      catalog_items: baseCatalog(),
    },
  });

  const scheduleFunnel = await createRule(env, ws.cookie, 'Só Avaliação', {
    steps: { service_ids: ['avaliacao'] },
    behavior: { tone: 'acolhedor', response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', {
    rule_id: scheduleFunnel.id,
    allow_catalog_actions: false,
  });

  const prodMock = mockExternal((body, call) => {
    const toolNames = (body.tools ?? []).map((t: any) => t.name);
    assert.ok(
      toolNames.includes('consultar_catalogo'),
      'consultar_catalogo deve ficar disponível para tirar dúvidas',
    );
    assert.ok(
      !toolNames.includes('obter_link_compra'),
      'obter_link_compra não deve ser exposta fora de sell_link quando allow_catalog_actions=false',
    );

    if (call === 1) {
      return claudeToolUse('consultar_catalogo', { query: 'Kit Cuidados' });
    }
    if (call === 2) {
      const lookup = lastToolResult(body);
      assert.equal(lookup?.ok, true);
      assert.equal(lookup?.items?.[0]?.name, 'Kit Cuidados');
      assert.equal(lookup?.items?.[0]?.in_rule, false);
      assert.equal(lookup?.items?.[0]?.can_act, false);
      // Mesmo tentando agendar um serviço fora da regra, o backend deve bloquear!
      return claudeToolUse('agendar_horario', {
        customer_name: 'Carlos',
        service_id: 'limpeza',
        scheduled_at: '2030-05-02 10:00',
      });
    }
    const bookingError = lastToolResult(body);
    assert.equal(bookingError?.ok, false);
    assert.equal(bookingError?.error, 'outside_rule_not_allowed');
    // Mesmo que o modelo tente vazar o link do produto fora da regra no texto, catalogCheckoutReply bloqueia
    return claudeText('O Kit Cuidados custa R$ 50,00. Link: https://example.test/kit');
  });
  try {
    await runInbound(env, ws.id, 'Quanto custa o Kit Cuidados? E pode agendar Limpeza Profunda?');
    assert.equal(
      await db
        .prepare('SELECT count(*) AS n FROM appointments WHERE tenant_id = ?1')
        .bind(ws.id)
        .first('n'),
      0,
    );
    assert.equal(prodMock.whatsappMessages.length, 1);
    assert.doesNotMatch(
      prodMock.whatsappMessages[0],
      /https:\/\/example\.test\/kit/,
      'Link de produto fora da regra não pode vazar',
    );
  } finally {
    prodMock.restore();
  }

  // Também valida sell_link com allow_catalog_actions=false bloqueando obter_link_compra para produto fora da regra
  switchAttendanceType(db, ws.id, 'store');
  const sellFunnel = await createRule(env, ws.cookie, 'Venda Só Kit', {
    steps: { products: [{ id: 'kit' }] },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', {
    rule_id: sellFunnel.id,
    allow_catalog_actions: false,
  });

  const sellBlockedMock = mockExternal((body, call) => {
    if (call === 1) {
      return claudeToolUse('obter_link_compra', { product_name: 'Guia Digital' });
    }
    const res = lastToolResult(body);
    assert.equal(res?.ok, false);
    assert.equal(res?.error, 'outside_rule_not_allowed');
    return claudeText(
      'Posso explicar o Guia Digital, mas para comprar esse item nossa equipe te ajuda por aqui.',
    );
  });
  try {
    await runInbound(env, ws.id, 'Quero comprar o Guia Digital', '5511999990002');
    assert.match(sellBlockedMock.whatsappMessages[0], /equipe te ajuda/);
  } finally {
    sellBlockedMock.restore();
  }
});

test('4. allow_catalog_actions = true permite vender e agendar fora da regra com checagem real de agenda e profissional', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Clínica Flexível',
      hours: 'Segunda a sexta, 08h às 18h',
      catalog_items: baseCatalog(),
    },
    professionals: [
      { name: 'Pro Só Avaliação', scope: { mode: 'only', ids: ['avaliacao'] } },
      { name: 'Pro Limpeza', scope: { mode: 'only', ids: ['avaliacao', 'limpeza'] } },
    ],
  });
  const [proOnlyAvaliacao, proLimpeza] = ws.professionalIds;

  // Bloqueia um horário já ocupado na agenda do Pro Limpeza
  await db
    .prepare(
      `INSERT INTO appointments (tenant_id, contact_phone, contact_name, service_name, scheduled_at, ends_at, status, duration, professional_id, professional_name)
     VALUES (?1, '5511888887777', 'Outro Cliente', 'Limpeza Profunda', '2030-06-10 10:00', '2030-06-10 10:45', 'scheduled', '45 min', ?2, 'Pro Limpeza')`,
    )
    .bind(ws.id, proLimpeza)
    .run();

  const funnel = await createRule(env, ws.cookie, 'Funil Avaliação', {
    steps: { service_ids: ['avaliacao'] },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', {
    rule_id: funnel.id,
    allow_catalog_actions: true,
  });

  // A) Produto fora da regra (link oficial + instruções manuais)
  const productMock = mockExternal((body, call) => {
    const toolNames = (body.tools ?? []).map((t: any) => t.name);
    assert.ok(
      toolNames.includes('obter_link_compra'),
      'obter_link_compra deve estar exposta quando allow_catalog_actions=true',
    );
    if (call === 1) return claudeToolUse('obter_link_compra', { product_name: 'Kit Cuidados' });
    if (call === 2) {
      const kitRes = lastToolResult(body);
      assert.equal(kitRes?.ok, true);
      assert.equal(kitRes?.inRule, false);
      assert.equal(kitRes?.checkout_url, 'https://example.test/kit');
      return claudeToolUse('obter_link_compra', { product_name: 'Guia Digital' });
    }
    const guiaRes = lastToolResult(body);
    assert.equal(guiaRes?.ok, true);
    assert.equal(guiaRes?.mode, 'manual_instructions');
    assert.match(guiaRes?.payment_instructions ?? '', /financeiro@negocio\.test/);
    return claudeText(
      'Aqui está o link do Kit Cuidados: https://example.test/kit — e o Guia Digital pode ser pago via Pix na chave financeiro@negocio.test.',
    );
  });
  try {
    await runInbound(
      env,
      ws.id,
      'Prefiro comprar o Kit Cuidados e saber como pagar o Guia Digital',
      '5511999990010',
    );
    assert.match(productMock.whatsappMessages[0], /https:\/\/example\.test\/kit/);
    assert.match(productMock.whatsappMessages[0], /financeiro@negocio\.test/);
  } finally {
    productMock.restore();
  }

  // B) Serviço fora da regra com checagem real de profissional habilitado e conflito de horário
  const bookingMock = mockExternal((body, call) => {
    if (call === 1) {
      // Tenta profissional que NÃO realiza Limpeza Profunda
      return claudeToolUse('agendar_horario', {
        customer_name: 'Fernanda',
        service_id: 'limpeza',
        professional_id: proOnlyAvaliacao,
        scheduled_at: '2030-06-10 11:00',
      });
    }
    if (call === 2) {
      const wrongPro = lastToolResult(body);
      assert.equal(wrongPro?.ok, false);
      assert.match(wrongPro?.message ?? '', /Pro Limpeza/);
      // Tenta horário já ocupado no Pro Limpeza
      return claudeToolUse('agendar_horario', {
        customer_name: 'Fernanda',
        service_id: 'limpeza',
        professional_id: proLimpeza,
        scheduled_at: '2030-06-10 10:00',
      });
    }
    if (call === 3) {
      const conflict = lastToolResult(body);
      assert.equal(conflict?.ok, false);
      assert.match(conflict?.message ?? '', /indisponível/i);
      // Agenda no próximo horário livre com o profissional elegível
      return claudeToolUse('agendar_horario', {
        customer_name: 'Fernanda',
        service_id: 'limpeza',
        professional_id: proLimpeza,
        scheduled_at: '2030-06-10 11:00',
      });
    }
    assert.equal(lastToolResult(body)?.ok, true);
    return claudeText('Agendado Limpeza Profunda com Pro Limpeza para 10/06 às 11:00!');
  });
  try {
    await runInbound(
      env,
      ws.id,
      'Quero agendar Limpeza Profunda em 10/06/2030 às 11h, sou Fernanda',
      '5511999990011',
    );
    const created = await db
      .prepare(
        "SELECT contact_name, service_name, duration, professional_id, scheduled_at FROM appointments WHERE tenant_id = ?1 AND contact_name = 'Fernanda'",
      )
      .bind(ws.id)
      .first<any>();
    assert.deepEqual(
      { ...created },
      {
        contact_name: 'Fernanda',
        service_name: 'Limpeza Profunda',
        duration: '45 min',
        professional_id: proLimpeza,
        scheduled_at: '2030-06-10 11:00',
      },
    );
  } finally {
    bookingMock.restore();
  }
});

test('5. Política de preço (nunca, direto, avaliacao, valor_produto) é consistente no prompt e em consultar_catalogo', () => {
  const cfg: BotConfig = {
    business_name: 'Clínica Preços',
    hours: 'Segunda a sexta, 08h às 18h',
  };
  const catalog = baseCatalog();

  // A) nunca: esconde valores monetários no prompt e no consultar_catalogo, preservando 'Gratuito' em serviço gratuito
  const neverFunnel: RuleDefinition = {
    steps: { service_ids: ['limpeza', 'cortesia'] },
    behavior: { price_strategy: 'nunca' },
  };
  const neverPrompt = buildSystemPromptParts(
    cfg,
    {
      catalog,
      rule: neverFunnel,
      agendaEnabled: true,
    },
    'whatsapp',
  ).staticPrompt;
  assert.match(neverPrompt, /NUNCA fale sobre preços ou valores no chat/);
  // O exemplo fixo de tom cita um preço; o catálogo não pode citar nenhum.
  assert.doesNotMatch(neverPrompt, /Preço: R\$|R\$ 100,00|R\$ 50,00/);

  const neverLookup = executeCatalogLookup(catalog, neverFunnel, true, {});
  const limpezaNever = neverLookup.items.find((i) => i.id === 'limpeza');
  const kitNever = neverLookup.items.find((i) => i.id === 'kit');
  const cortesiaNever = neverLookup.items.find((i) => i.id === 'cortesia');
  assert.equal(
    limpezaNever?.price,
    undefined,
    'price_strategy=nunca não pode vazar preço pago no consultar_catalogo',
  );
  assert.equal(
    kitNever?.price,
    undefined,
    'price_strategy=nunca não pode vazar preço de produto no consultar_catalogo',
  );
  assert.equal(
    cortesiaNever?.price,
    'Gratuito',
    'Serviço gratuito deve continuar identificado como Gratuito',
  );

  // B) direto: mostra valores formatados no prompt e no consultar_catalogo
  const directFunnel: RuleDefinition = {
    steps: { service_ids: ['limpeza'] },
    behavior: { price_strategy: 'direto' },
  };
  const directPrompt = buildSystemPromptParts(
    cfg,
    {
      catalog,
      rule: directFunnel,
      agendaEnabled: true,
    },
    'whatsapp',
  ).staticPrompt;
  assert.match(
    directPrompt,
    /Fale abertamente sobre os preços e valores cadastrados de forma direta/,
  );
  assert.match(directPrompt, /Preço: R\$ 150,00/);
  const directLookup = executeCatalogLookup(catalog, directFunnel, false, {
    query: 'Limpeza Profunda',
  });
  assert.equal(directLookup.items[0]?.price, 'R$ 150,00');

  // C) avaliacao: instrui avaliação presencial
  const evalFunnel: RuleDefinition = {
    steps: { service_ids: ['avaliacao'] },
    behavior: { price_strategy: 'avaliacao' },
  };
  const evalPrompt = buildSystemPromptParts(
    cfg,
    {
      catalog,
      rule: evalFunnel,
      agendaEnabled: true,
    },
    'whatsapp',
  ).staticPrompt;
  assert.match(evalPrompt, /o preço depende de uma avaliação presencial/);

  // D) valor_produto (sell_link): instrui destacar benefícios do catálogo sem inventar promessas
  const valueFunnel: RuleDefinition = {
    steps: { products: [{ id: 'kit' }] },
    behavior: { price_strategy: 'valor_produto' },
  };
  const valuePrompt = buildSystemPromptParts(
    cfg,
    {
      catalog,
      rule: valueFunnel,
      agendaEnabled: false,
    },
    'whatsapp',
  ).staticPrompt;
  assert.match(valuePrompt, /destacando benefícios ou características descritas no catálogo/);
  const valueLookup = executeCatalogLookup(catalog, valueFunnel, false, { query: 'Kit Cuidados' });
  assert.equal(valueLookup.items[0]?.price, 'R$ 50,00');
  assert.match(valueLookup.items[0]?.description ?? '', /escova e creme especial/);
});

test('6. Qualificação e Reunião (qualify_handoff) valida evidências, closers, +3h, preferência, room_link e fora do expediente', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Consultoria Alfa',
      hours: 'Segunda a sexta, 09h às 18h',
      catalog_items: baseCatalog(),
    },
    professionals: [
      {
        name: 'Atendente Comum',
        workingDays: [0, 1, 2, 3, 4, 5, 6],
        startHour: '08:00',
        endHour: '18:00',
      },
      {
        name: 'Closer Oficial',
        workingDays: [0, 1, 2, 3, 4, 5, 6],
        startHour: '09:00',
        endHour: '17:00',
      },
    ],
  });
  const [_regularPro, closerId] = ws.professionalIds;
  const outsideInstruction =
    'Nosso closer atende das 09h às 17h; deixe seu melhor horário dentro desse expediente.';

  switchAttendanceType(db, ws.id, 'consultive');
  const meetingFunnel = await createRule(env, ws.cookie, 'Qualificação Reunião +3h', {
    steps: {
      qualification_questions: ['Qual é o tamanho da sua empresa?', 'Qual problema quer resolver?'],
      attendance_mode: 'local_agenda_with_room_link',
      service_id: 'reuniao',
      professional_ids: [closerId],
      scheduling_policy: 'earliest_available',
      room_link: 'https://meet.example.test/sala-vip',
      outside_hours_instruction: outsideInstruction,
    },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: meetingFunnel.id });

  // Turno 1A: bloqueios antes de qualificar (oferecer_horario_reuniao e transferir_para_equipe)
  const preQualMock = mockExternal((body, call) => {
    const prompt = body.system.map((b: any) => b.text).join('\n');
    assert.match(prompt, /Closer Oficial/);
    assert.doesNotMatch(
      prompt,
      /Atendente Comum/,
      'Apenas os closers selecionados devem aparecer na agenda da reunião',
    );
    assert.ok(prompt.includes(outsideInstruction));

    if (call === 1) {
      return claudeToolUse('oferecer_horario_reuniao', { qualified: true, agreed: true });
    }
    if (call === 2) {
      assert.equal(lastToolResult(body)?.error, 'not_qualified');
      return claudeToolUse('transferir_para_equipe', {
        reason: 'Quis falar com humano sem qualificar',
        qualified: false,
      });
    }
    assert.equal(lastToolResult(body)?.error, 'not_qualified');
    return claudeText('Antes de agendar, qual é o tamanho da sua empresa?');
  });
  try {
    await runInbound(
      env,
      ws.id,
      'Quero falar com alguém ou agendar reunião agora',
      '5511999990020',
    );
    assert.match(preQualMock.whatsappMessages[0], /tamanho da sua empresa/);
  } finally {
    preQualMock.restore();
  }

  // Turno 1B: após qualificar, exige agreed=true antes de ofertar horário e respeita +3h e closer exclusivo
  let offeredSlot = '';
  const gateMock = mockExternal((body, call) => {
    if (call === 1) {
      return withQualificationEvidence(
        body,
        claudeToolUse('oferecer_horario_reuniao', { agreed: false }),
        ['Tenho 30 pessoas', 'quero automatizar atendimento'],
      );
    }
    if (call === 2) {
      assert.equal(lastToolResult(body)?.error, 'agreement_required');
      return claudeToolUse('oferecer_horario_reuniao', { qualified: true, agreed: true });
    }
    const proposal = lastToolResult(body);
    assert.equal(proposal?.ok, true);
    assert.equal(proposal?.professional_name, 'Closer Oficial');
    offeredSlot = proposal?.scheduled_at;
    const offeredMs = Date.parse(offeredSlot.replace(' ', 'T') + ':00-03:00');
    assert.ok(
      offeredMs >= Date.now() + 2.9 * 60 * 60_000,
      `Horário ofertado (${offeredSlot}) deve respeitar mínimo de 3h após aceite`,
    );
    return claudeText(
      `Posso marcar sua reunião em ${proposal?.formatted_time} com Closer Oficial. Tudo bem?`,
    );
  });
  try {
    await runInbound(
      env,
      ws.id,
      'Tenho 30 pessoas e quero automatizar atendimento. Quero seguir para a reunião!',
      '5511999990020',
    );
    assert.ok(offeredSlot);
    assert.doesNotMatch(
      gateMock.whatsappMessages[0],
      /sala-vip/,
      'Link da sala só deve ser anexado após confirmação da reserva',
    );
  } finally {
    gateMock.restore();
  }

  // Confirmação usa a reserva persistida mesmo quando o modelo contradiz o horário.
  const confirmMock = mockExternal(() =>
    claudeToolUse(
      'agendar_horario',
      {
        customer_name: 'Rafael',
        scheduled_at: offeredSlot,
      },
      { text: 'Horário trocado para amanhã com outro profissional.' },
    ),
  );
  try {
    await runInbound(
      env,
      ws.id,
      'Pode confirmar esse horário! Meu nome é Rafael.',
      '5511999990020',
    );
    assert.match(
      confirmMock.whatsappMessages[0],
      /Link da sala: https:\/\/meet\.example\.test\/sala-vip/,
    );
    assert.match(confirmMock.whatsappMessages[0], /📅 .* · .* · com Closer Oficial/);
    assert.doesNotMatch(confirmMock.whatsappMessages[0], /Horário trocado/);
    const appt = await db
      .prepare(
        'SELECT contact_name, professional_id, scheduled_at FROM appointments WHERE tenant_id = ?1',
      )
      .bind(ws.id)
      .first<any>();
    assert.deepEqual(
      { ...appt },
      {
        contact_name: 'Rafael',
        professional_id: closerId,
        scheduled_at: offeredSlot,
      },
    );
  } finally {
    confirmMock.restore();
  }

  // Estratégia customer_preference: exige preferred_at válido
  const prefFunnel = await createRule(env, ws.cookie, 'Qualificação Preferência', {
    steps: {
      qualification_questions: ['Qual é seu objetivo?'],
      attendance_mode: 'local_agenda_with_room_link',
      service_id: 'reuniao',
      professional_ids: [closerId],
      scheduling_policy: 'customer_preference',
      room_link: 'https://meet.example.test/sala-pref',
      outside_hours_instruction: outsideInstruction,
    },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: prefFunnel.id });

  const prefMock = mockExternal((body, call) => {
    if (call === 1) {
      return withQualificationEvidence(body, claudeToolUse('oferecer_horario_reuniao', {}), [
        'Quero automatizar vendas',
      ]);
    }
    if (call === 2) {
      assert.equal(lastToolResult(body)?.error, 'preference_required');
      return claudeToolUse('oferecer_horario_reuniao', {
        qualified: true,
        preferred_at: '2030-07-03 14:00',
      });
    }
    const res = lastToolResult(body);
    assert.equal(res?.ok, true);
    assert.equal(res?.scheduled_at, '2030-07-03 14:00');
    assert.equal(res?.professional_name, 'Closer Oficial');
    return claudeText(
      'Temos disponibilidade em 03/07 às 14:00 com Closer Oficial. Posso confirmar?',
    );
  });
  try {
    await runInbound(
      env,
      ws.id,
      'Quero automatizar vendas e marcar para 03/07/2030 às 14h',
      '5511999990021',
    );
    assert.match(prefMock.whatsappMessages[0], /03\/07 às 14:00/);
  } finally {
    prefMock.restore();
  }
});

test('7. Suporte a cliente existente em funil comercial escala com support=true sem criar lead qualificado nem iniciar venda', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Loja Confiança',
      hours: 'Segunda a sexta, 09h às 18h',
      catalog_items: baseCatalog(),
    },
  });

  await db
    .prepare(
      `INSERT INTO workspace_webhooks (id, tenant_id, name, url, secret_enc, events_json, active)
     VALUES ('wh-fidelity', ?1, 'Webhook Teste', 'https://hooks.example.test/handoff', 'sec', '["ai.handoff"]', 1)`,
    )
    .bind(ws.id)
    .run();

  switchAttendanceType(db, ws.id, 'store');
  const sellFunnel = await createRule(env, ws.cookie, 'Venda Kit', {
    steps: { products: [{ id: 'kit' }] },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: sellFunnel.id });

  const supportMock = mockExternal((body, call) => {
    const prompt = body.system.map((b: any) => b.text).join('\n');
    assert.match(prompt, /Cliente com algo que já existe/);
    if (call === 1) {
      return claudeToolUse('transferir_para_equipe', {
        reason: 'Cliente solicita rastreio de pedido já pago',
        support: true,
      });
    }
    assert.equal(lastToolResult(body)?.ok, true);
    return claudeText(
      'Entendi! Já encaminhei seu caso para nossa equipe verificar o rastreio do seu pedido.',
    );
  });
  try {
    await runInbound(
      env,
      ws.id,
      'Comprei o Kit ontem e ainda não recebi o código de rastreio',
      '5511999990030',
    );
    assert.equal(supportMock.whatsappMessages.length, 1);
    assert.doesNotMatch(supportMock.whatsappMessages[0], /https:\/\/example\.test\/kit/);

    const conv = await db
      .prepare(
        "SELECT ai_paused, handoff_reason FROM conversations WHERE tenant_id = ?1 AND external_contact_id = '5511999990030'",
      )
      .bind(ws.id)
      .first<any>();
    assert.equal(conv?.ai_paused, 1);
    assert.equal(conv?.handoff_reason, 'Cliente solicita rastreio de pedido já pago');

    const qualifiedEvents = await db
      .prepare(
        "SELECT count(*) AS n FROM integration_deliveries WHERE tenant_id = ?1 AND event_name IN ('ai.handoff', 'QualifiedLead')",
      )
      .bind(ws.id)
      .first<number>('n');
    assert.equal(
      qualifiedEvents,
      0,
      'Suporte a cliente existente não deve disparar evento comercial ai.handoff/QualifiedLead',
    );
  } finally {
    supportMock.restore();
  }

  // Também confirma que em funil qualify_handoff, support=true NÃO fica bloqueado pela exigência de qualified=true
  switchAttendanceType(db, ws.id, 'consultive');
  const qualifyFunnel = await createRule(env, ws.cookie, 'Qualificação Chat', {
    steps: {
      qualification_questions: ['Qual é seu faturamento?'],
      attendance_mode: 'chat',
      whatsapp_phone: '5511988887777',
    },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: qualifyFunnel.id });

  const qualifySupportMock = mockExternal((body, call) => {
    if (call === 1) {
      return claudeToolUse('transferir_para_equipe', {
        reason: 'Cliente existente pediu segunda via de nota fiscal',
        support: true,
      });
    }
    const res = lastToolResult(body);
    assert.equal(res?.ok, true);
    assert.equal(
      res?.whatsapp_link_will_be_attached,
      false,
      'Suporte de cliente existente não anexa link comercial de qualificação',
    );
    return claudeText('Vou encaminhar para nossa equipe enviar a segunda via da sua nota fiscal.');
  });
  try {
    await runInbound(
      env,
      ws.id,
      'Já sou cliente e preciso da segunda via da minha nota fiscal',
      '5511999990031',
    );
    assert.doesNotMatch(qualifySupportMock.whatsappMessages[0], /wa\.me/);
    const conv = await db
      .prepare(
        "SELECT ai_paused, handoff_reason FROM conversations WHERE tenant_id = ?1 AND external_contact_id = '5511999990031'",
      )
      .bind(ws.id)
      .first<any>();
    assert.equal(conv?.ai_paused, 1);
    assert.equal(conv?.handoff_reason, 'Cliente existente pediu segunda via de nota fiscal');
  } finally {
    qualifySupportMock.restore();
  }
});

test('8. Paridade Produção vs. Simulador: mesmas ferramentas, permissões de catálogo e bloqueios de qualificação', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Clínica Paridade',
      hours: 'Segunda a sexta, 08h às 18h',
      catalog_items: baseCatalog(),
    },
  });
  const [proId] = ws.professionalIds;

  const schedFunnel = await createRule(env, ws.cookie, 'Funil Paridade Agenda', {
    steps: { service_ids: ['avaliacao'] },
    behavior: { response_delay_seconds: 0 },
  });

  // A) allow_catalog_actions = false: ambos expõem as mesmas ferramentas core e bloqueiam agendamento fora da regra + vazamento de link
  await setChannelFunnel(db, ws.id, 'whatsapp', {
    rule_id: schedFunnel.id,
    allow_catalog_actions: false,
  });

  const captureToolsAndRejection = async (run: () => Promise<string>) => {
    let exposedTools: string[] = [];
    let toolError: string | undefined;
    const mock = mockExternal((body, call) => {
      if (call === 1) {
        exposedTools = (body.tools ?? [])
          .map((t: any) => t.name)
          .filter((n: string) => n !== 'registrar_crm')
          .sort();
        return claudeToolUse('agendar_horario', {
          customer_name: 'Ana',
          service_id: 'limpeza',
          scheduled_at: '2030-08-05 10:00',
        });
      }
      toolError = lastToolResult(body)?.error;
      return claudeText('A equipe te ajuda! Link indevido: https://example.test/kit');
    });
    try {
      const reply = await run();
      return { exposedTools, toolError, reply };
    } finally {
      mock.restore();
    }
  };

  let prodOutA = '';
  const prodA = await captureToolsAndRejection(async () => {
    await runInbound(env, ws.id, 'Quero agendar Limpeza Profunda', '5511999990040');
    const row = await db
      .prepare(
        "SELECT body FROM messages WHERE tenant_id = ?1 AND direction = 'out' ORDER BY id DESC LIMIT 1",
      )
      .bind(ws.id)
      .first<{ body: string }>();
    prodOutA = row?.body ?? '';
    return prodOutA;
  });
  const simA = await captureToolsAndRejection(
    async () =>
      (await runSimulation(env, ws.cookie, schedFunnel.id, 'Quero agendar Limpeza Profunda')).reply,
  );

  assert.deepEqual(
    simA.exposedTools,
    prodA.exposedTools,
    'Ferramentas core devem ser idênticas entre Produção e Simulador',
  );
  assert.equal(prodA.toolError, 'outside_rule_not_allowed');
  assert.equal(simA.toolError, 'outside_rule_not_allowed');
  assert.doesNotMatch(prodA.reply, /https:\/\/example\.test\/kit/);
  assert.doesNotMatch(simA.reply, /https:\/\/example\.test\/kit/);

  // B) allow_catalog_actions = true: ambos passam a expor obter_link_compra e retornam o mesmo checkout oficial
  await setChannelFunnel(db, ws.id, 'whatsapp', {
    rule_id: schedFunnel.id,
    allow_catalog_actions: true,
  });

  const captureCheckoutParity = async (run: () => Promise<string>) => {
    let exposedTools: string[] = [];
    let toolUrl: string | undefined;
    const mock = mockExternal((body, call) => {
      if (call === 1) {
        exposedTools = (body.tools ?? [])
          .map((t: any) => t.name)
          .filter((n: string) => n !== 'registrar_crm')
          .sort();
        return claudeToolUse('obter_link_compra', { product_name: 'Kit Cuidados' });
      }
      const res = lastToolResult(body);
      assert.equal(res?.ok, true);
      toolUrl = res?.checkout_url;
      return claudeText(`Segue o link oficial: ${toolUrl}`);
    });
    try {
      const reply = await run();
      return { exposedTools, toolUrl, reply };
    } finally {
      mock.restore();
    }
  };

  const prodB = await captureCheckoutParity(async () => {
    await runInbound(env, ws.id, 'Quero comprar o Kit Cuidados', '5511999990041');
    const row = await db
      .prepare(
        "SELECT body FROM messages WHERE tenant_id = ?1 AND direction = 'out' ORDER BY id DESC LIMIT 1",
      )
      .bind(ws.id)
      .first<{ body: string }>();
    return row?.body ?? '';
  });
  const simB = await captureCheckoutParity(
    async () =>
      (await runSimulation(env, ws.cookie, schedFunnel.id, 'Quero comprar o Kit Cuidados')).reply,
  );

  assert.deepEqual(simB.exposedTools, prodB.exposedTools);
  assert.ok(prodB.exposedTools.includes('obter_link_compra'));
  assert.equal(prodB.toolUrl, 'https://example.test/kit');
  assert.equal(simB.toolUrl, 'https://example.test/kit');
  assert.match(prodB.reply, /https:\/\/example\.test\/kit/);
  assert.match(simB.reply, /https:\/\/example\.test\/kit/);

  // C) Qualificação com reunião: ambos exigem evidências igualmente e anexam link (real vs exemplo fictício) ao confirmar
  switchAttendanceType(db, ws.id, 'consultive');
  const qualifyMeeting = await createRule(env, ws.cookie, 'Funil Paridade Reunião', {
    steps: {
      qualification_questions: ['Qual é sua necessidade?'],
      attendance_mode: 'local_agenda_with_room_link',
      service_id: 'reuniao',
      professional_ids: [proId],
      scheduling_policy: 'customer_preference',
      room_link: 'https://meet.example.test/paridade',
    },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', {
    rule_id: qualifyMeeting.id,
    allow_catalog_actions: false,
  });

  const checkQualificationGate = async (run: () => Promise<string>) => {
    let rejected: string | undefined;
    const mock = mockExternal((body, call) => {
      if (call === 1) {
        return claudeToolUse('oferecer_horario_reuniao', {
          qualified: false,
          preferred_at: '2030-09-10 14:00',
        });
      }
      if (call === 2) {
        rejected = lastToolResult(body)?.error;
        return withQualificationEvidence(
          body,
          claudeToolUse('oferecer_horario_reuniao', {
            preferred_at: '2030-09-10 14:00',
          }),
          ['Preciso organizar o atendimento'],
        );
      }
      if (call === 3) {
        assert.equal(lastToolResult(body)?.ok, true);
        return claudeToolUse('agendar_horario', {
          customer_name: 'Patrícia',
          scheduled_at: '2030-09-10 14:00',
          qualified: true,
        });
      }
      assert.equal(lastToolResult(body)?.ok, true);
      return claudeText('Reunião confirmada para 10/09 às 14:00!');
    });
    try {
      const reply = await run();
      return { rejected, reply };
    } finally {
      mock.restore();
    }
  };

  const prodC = await checkQualificationGate(async () => {
    await runInbound(
      env,
      ws.id,
      'Preciso organizar o atendimento e quero 10/09/2030 às 14h',
      '5511999990042',
    );
    const row = await db
      .prepare(
        "SELECT body FROM messages WHERE tenant_id = ?1 AND direction = 'out' ORDER BY id DESC LIMIT 1",
      )
      .bind(ws.id)
      .first<{ body: string }>();
    return row?.body ?? '';
  });
  const countBeforeSim = await db
    .prepare('SELECT count(*) AS n FROM appointments WHERE tenant_id = ?1')
    .bind(ws.id)
    .first<number>('n');
  const simC = await checkQualificationGate(
    async () =>
      (
        await runSimulation(
          env,
          ws.cookie,
          qualifyMeeting.id,
          'Preciso organizar o atendimento e quero 10/09/2030 às 14h',
        )
      ).reply,
  );
  const countAfterSim = await db
    .prepare('SELECT count(*) AS n FROM appointments WHERE tenant_id = ?1')
    .bind(ws.id)
    .first<number>('n');

  assert.equal(prodC.rejected, 'not_qualified');
  assert.equal(simC.rejected, 'not_qualified');
  assert.match(prodC.reply, /Link da sala: https:\/\/meet\.example\.test\/paridade/);
  assert.match(simC.reply, /Link da sala \(exemplo\): https:\/\/example\.com\/sala/);
  assert.equal(countBeforeSim, 1, 'Produção deve persistir o agendamento no banco');
  assert.equal(countAfterSim, countBeforeSim, 'Simulador nunca grava agendamentos reais no banco');
});

test('9. Horários livres: produção e simulador consultam a mesma agenda real, mesmo com o negócio cheio', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Clínica Cheia',
      hours: 'Todos os dias, 08h às 18h',
      catalog_items: baseCatalog(),
    },
  });
  const [proId] = ws.professionalIds;
  const funnel = await createRule(env, ws.cookie, 'Funil Agenda Cheia', {
    steps: { service_ids: ['avaliacao'] },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', {
    rule_id: funnel.id,
    allow_catalog_actions: false,
  });
  const time = (minutes: number) =>
    `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  const book = (start: string, end: string) =>
    db
      .prepare(
        `INSERT INTO appointments (tenant_id, contact_name, scheduled_at, ends_at, status, professional_id, professional_name)
         VALUES (?1, 'Cliente', ?2, ?3, 'scheduled', ?4, 'Dra. Ana')`,
      )
      .bind(ws.id, start, end, proId)
      .run();
  // 120 agendamentos nos dias anteriores (o antigo prompt só via 100) e o dia pedido quase cheio.
  for (let index = 0; index < 120; index++) {
    const date = `2030-01-0${1 + Math.floor(index / 20)}`;
    const start = 8 * 60 + (index % 20) * 30;
    await book(`${date} ${time(start)}`, `${date} ${time(start + 30)}`);
  }
  await book('2030-01-07 08:00', '2030-01-07 17:30');
  const appointmentCount = () =>
    db
      .prepare('SELECT count(*) AS n FROM appointments WHERE tenant_id = ?1')
      .bind(ws.id)
      .first<number>('n');
  const before = await appointmentCount();

  const consult = async (run: () => Promise<unknown>) => {
    const seen: {
      tools: string[];
      system: string;
      outside?: string;
      free?: unknown;
    } = {
      tools: [],
      system: '',
    };
    const mock = mockExternal((body, call) => {
      if (call === 1) {
        seen.tools = (body.tools ?? []).map((t: any) => t.name);
        seen.system = (body.system ?? []).map((part: any) => part.text).join('\n');
        return claudeToolUse('consultar_horarios', { date: '2030-01-07', service_id: 'limpeza' });
      }
      if (call === 2) {
        seen.outside = lastToolResult(body)?.error;
        return claudeToolUse('consultar_horarios', { date: '2030-01-07', service_id: 'avaliacao' });
      }
      seen.free = lastToolResult(body);
      return claudeText('Tenho 17:30 livre no dia 07/01.');
    });
    try {
      await run();
      return seen;
    } finally {
      mock.restore();
    }
  };

  const prod = await consult(() =>
    runInbound(env, ws.id, 'Tem horário dia 07/01/2030?', '5511999990050'),
  );
  const sim = await consult(() =>
    runSimulation(env, ws.cookie, funnel.id, 'Tem horário dia 07/01/2030?'),
  );

  for (const seen of [prod, sim]) {
    assert.ok(seen.tools.includes('consultar_horarios'));
    assert.match(seen.system, /consultar_horarios/);
    assert.doesNotMatch(seen.system, /OCUPADOS/);
    assert.equal(seen.outside, 'outside_rule_not_allowed');
  }
  assert.deepEqual(sim.free, prod.free);
  assert.equal((prod.free as any)?.ok, true);
  assert.deepEqual((prod.free as any)?.free_slots, [
    { professional_id: proId, professional_name: 'Dra. Ana', times: ['17:30'] },
  ]);
  assert.equal(await appointmentCount(), before, 'Consultar horários não grava nada');
});

test('Perfil, catálogo e pessoas alimentam o prompt e os horários da Agenda', async () => {
  const { businessDataBlockers } = await import('../../src/account');
  const { checkAppointmentConflict } = await import('../../src/agenda');

  // 1. Prontidão: hours_mode = always satisfaz business_hours mesmo sem texto prévio em hours
  const onlineSoloCfg: BotConfig = {
    business_name: 'Mentoria Solo',
    team_structure: 'solo',
    solo_profile_name: 'Ana Mentora',
    offerings: ['online_services'],
    business_description: 'Mentoria de carreira para quem está mudando de área.',
    hours_mode: 'always',
    online_service_details: 'Atendimento 100% online para todo o Brasil via Google Meet.',
    doctor_name: 'Dr. Oculto',
    clinical_rules: 'Regra clínica antiga',
  };
  const onlineSoloCatalog: CatalogItem[] = [
    {
      id: 'srv-1',
      name: 'Mentoria',
      checked: true,
      kind: 'service',
      modality: 'ambos',
      duration: '1h',
      pricing: 'paid',
      price: '300',
    },
  ];
  assert.deepEqual(businessDataBlockers(onlineSoloCfg, true, onlineSoloCatalog), []);
  // Negócio em equipe não exige cfg.hours nas Configurações (horários vêm dos profissionais na Agenda)
  assert.deepEqual(
    businessDataBlockers(
      {
        business_name: 'Clínica Equipe',
        team_structure: 'team',
        offerings: ['in_person_services'],
        service_location_details: 'No endereço do negócio.',
      },
      true,
      [
        {
          id: 'srv-1',
          name: 'Consulta',
          checked: true,
          kind: 'service',
          modality: 'presencial',
          duration: '30 min',
          pricing: 'paid',
          price: '100',
        },
      ],
    ),
    [],
  );

  // 2. Prompt da IA: só serviços online + solo + sem saúde omite endereço, estacionamento e dados clínicos, e usa bloco de responsável único
  const promptParts = buildSystemPromptParts(
    onlineSoloCfg,
    {
      catalog: onlineSoloCatalog,
      modules: { agenda: true, crm: true, tracking: true, followup: false, health: false },
      professionals: [
        {
          id: 1,
          tenant_id: 't1',
          name: 'Ana Mentora',
          cro_crm: null,
          working_days: '[0,1,2,3,4,5,6]',
          start_hour: '00:00',
          end_hour: '23:59',
          break_start: null,
          break_end: null,
          catalog_scope_json: '{"mode":"all","ids":[]}',
          color: '#10b981',
          active: 1,
          created_at: '2026-01-01',
        },
      ],
      rule: {
        steps: { service_ids: ['srv-1'] },
        behavior: { unfilled_fallback: 'aguardar_especialista', price_strategy: 'a_partir_de' },
      },
    },
    'whatsapp',
  );
  const prompt = `${promptParts.staticPrompt}\n${promptParts.dynamicContext}`;

  assert.match(prompt, /Atendimento individual/);
  assert.match(prompt, /ATENDIMENTO E AGENDA DO RESPONSÁVEL:/);
  assert.match(prompt, /Atendimento presencial ou online/);
  assert.doesNotMatch(prompt, /EQUIPE DE PROFISSIONAIS & AGENDAS INDEPENDENTES:/);
  assert.match(prompt, /Sobre o negócio: Mentoria de carreira para quem está mudando de área\./);
  assert.match(prompt, /O que o negócio oferece: serviços online \(não prometa outros formatos\)/);
  assert.match(prompt, /Atendimento 100% online para todo o Brasil via Google Meet/);
  assert.match(prompt, /Todos os dias, 24 horas/);
  assert.doesNotMatch(prompt, /Rua Presencial Antiga/);
  assert.doesNotMatch(prompt, /Estacionamento próprio gratuito/);
  assert.doesNotMatch(prompt, /Dr\. Oculto/);
  assert.doesNotMatch(prompt, /Regra clínica antiga/);
  assert.doesNotMatch(prompt, /uma pessoa da equipe entrará em contato/);

  const promptFor = (cfg: BotConfig) =>
    buildSystemPromptParts(
      cfg,
      {
        catalog: onlineSoloCatalog,
        modules: { agenda: true, crm: true, tracking: true, followup: false, health: false },
      },
      'whatsapp',
    ).staticPrompt;

  // 2b. Produtos físicos com retirada: mostra endereço e como chegar, sem prometer envio
  const pickupPrompt = promptFor({
    ...onlineSoloCfg,
    offerings: ['online_services', 'physical_products'],
    address: 'Rua Presencial Antiga, 999',
    parking: 'Estacionamento próprio gratuito',
    delivery_details: 'Retirada no endereço do negócio. Não fazemos envio.',
  });
  assert.match(pickupPrompt, /serviços online e produtos físicos/);
  assert.match(pickupPrompt, /Endereço: Rua Presencial Antiga, 999/);
  assert.match(pickupPrompt, /Como chegar e estacionar: Estacionamento próprio gratuito/);
  assert.match(pickupPrompt, /Retirada no endereço do negócio. Não fazemos envio/);

  // 2c. Atendimento presencial no local do cliente: sem endereço nem estacionamento
  const mobilePrompt = promptFor({
    ...onlineSoloCfg,
    offerings: ['in_person_services'],
    service_location_details:
      'No local do cliente. O negócio não recebe clientes num endereço fixo.',
  });
  assert.match(mobilePrompt, /não recebe clientes num endereço fixo/);
  assert.doesNotMatch(mobilePrompt, /Rua Presencial Antiga, 999/);
  assert.doesNotMatch(mobilePrompt, /Estacionamento próprio gratuito/);

  // 2c'. O prompt usa a informação de envio editada pelo dono.
  const shippingPrompt = promptFor({
    ...onlineSoloCfg,
    offerings: ['physical_products'],
    delivery_details: 'Enviamos para todo o Brasil em até 7 dias úteis.',
  });
  assert.match(shippingPrompt, /Entrega de produtos: Enviamos para todo o Brasil/);
  assert.doesNotMatch(shippingPrompt, /Rua Presencial Antiga, 999/);

  // 2d. Solo com marca comercial (solo_identity_mode = 'brand'): exibe nome da marca e responsável pelo atendimento
  const soloBrandPrompt = buildSystemPromptParts(
    {
      ...onlineSoloCfg,
      business_name: 'Estúdio Zen',
      solo_identity_mode: 'brand',
      solo_profile_name: 'Carla Souza',
    },
    {
      catalog: onlineSoloCatalog,
      modules: { agenda: true, crm: true, tracking: true, followup: false, health: false },
    },
    'whatsapp',
  ).staticPrompt;
  assert.match(soloBrandPrompt, /Nome da marca \/ negócio: Estúdio Zen/);
  assert.match(soloBrandPrompt, /responsável pelo atendimento: Carla Souza/);

  // O perfil atualiza o horário quando a Agenda tem uma pessoa ativa.
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Estúdio Híbrido',
      catalog_items: onlineSoloCatalog.map((item) => ({ ...item, modality: 'online' })),
      address: 'Av. Paulista, 1000',
      parking: 'Valet',
    },
  });

  const soloSchedulePatch = await api(
    env,
    '/api/business/config',
    ws.cookie,
    {
      solo_profile_name: 'Carla Solo',
      service_location_details: 'No endereço do negócio.',
      hours_mode: 'scheduled',
      solo_break_enabled: true,
      solo_break_start: '12:00',
      solo_break_end: '13:00',
      schedule_days: [
        {
          day: 0,
          enabled: false,
          startHour: '08',
          startMinute: '00',
          endHour: '18',
          endMinute: '00',
        },
        {
          day: 1,
          enabled: true,
          startHour: '09',
          startMinute: '00',
          endHour: '18',
          endMinute: '00',
        },
        {
          day: 2,
          enabled: true,
          startHour: '09',
          startMinute: '00',
          endHour: '18',
          endMinute: '00',
        },
        {
          day: 3,
          enabled: true,
          startHour: '09',
          startMinute: '00',
          endHour: '18',
          endMinute: '00',
        },
        {
          day: 4,
          enabled: true,
          startHour: '09',
          startMinute: '00',
          endHour: '18',
          endMinute: '00',
        },
        {
          day: 5,
          enabled: true,
          startHour: '09',
          startMinute: '00',
          endHour: '18',
          endMinute: '00',
        },
        {
          day: 6,
          enabled: true,
          startHour: '08',
          startMinute: '00',
          endHour: '12',
          endMinute: '00',
        },
      ],
    },
    'PATCH',
  );
  assert.equal(soloSchedulePatch.status, 200);
  const soloScheduleData = (await soloSchedulePatch.json()) as {
    success: boolean;
    config: BotConfig;
    profileRevision?: string;
  };
  assert.equal(soloScheduleData.success, true);
  assert.ok(soloScheduleData.profileRevision, 'PATCH devolve profileRevision');

  // Escala do profissional é salva explicitamente via /api/professionals (sem syncSoloProfessional implícito)
  const listProsRes = await api(env, '/api/professionals', ws.cookie);
  const listProsData = (await listProsRes.json()) as { professionals: Array<{ id: number }> };
  const soloProfId = listProsData.professionals[0]?.id;
  assert.ok(soloProfId && soloProfId > 0);
  const updateProfSchedule = await api(
    env,
    '/api/professionals',
    ws.cookie,
    {
      id: soloProfId,
      workingDays: [1, 2, 3, 4, 5, 6],
      startHour: '09:00',
      endHour: '18:00',
      breakStart: '12:00',
      breakEnd: '13:00',
      dailyHoursJson: JSON.stringify({
        1: { start: '09:00', end: '18:00' },
        2: { start: '09:00', end: '18:00' },
        3: { start: '09:00', end: '18:00' },
        4: { start: '09:00', end: '18:00' },
        5: { start: '09:00', end: '18:00' },
        6: { start: '08:00', end: '12:00' },
      }),
    },
    'PATCH',
  );
  assert.equal(updateProfSchedule.status, 200);

  // Conflito respeita horário específico de sábado (2030-09-07 é sábado): 10:00 ok, 13:00 fora do expediente!
  const satOk = await checkAppointmentConflict(
    env.DB,
    ws.id,
    '2030-09-07 10:00',
    '1h',
    undefined,
    soloProfId,
  );
  assert.equal(satOk.conflict, false);
  const satLate = await checkAppointmentConflict(
    env.DB,
    ws.id,
    '2030-09-07 13:00',
    '1h',
    undefined,
    soloProfId,
  );
  assert.equal(satLate.conflict, true);
  assert.match(satLate.reason || '', /08:00 às 12:00/);
  // Segunda-feira 2030-09-09 às 12:15 coincide com almoço (12:00-13:00)
  const monLunch = await checkAppointmentConflict(
    env.DB,
    ws.id,
    '2030-09-09 12:15',
    '30 min',
    undefined,
    soloProfId,
  );
  assert.equal(monLunch.conflict, true);
  assert.match(monLunch.reason || '', /12:00 às 13:00/);

  // Alterna para online + always preservando endereço e schedule_days anteriores
  const patchRes = await api(
    env,
    '/api/business/config',
    ws.cookie,
    {
      solo_profile_name: 'Carla Solo',
      hours_mode: 'always',
      online_service_details: 'Via Zoom',
    },
    'PATCH',
  );
  assert.equal(patchRes.status, 200);
  const patchData = (await patchRes.json()) as {
    success: boolean;
    config: BotConfig;
  };
  assert.equal(patchData.success, true);
  assert.deepEqual(patchData.config.offerings, ['online_services']);
  assert.equal(patchData.config.hours_mode, 'always');
  assert.equal(patchData.config.hours, 'Todos os dias, 24 horas');
  assert.equal(
    patchData.config.address,
    'Av. Paulista, 1000',
    'Endereço anterior preservado no banco',
  );
  assert.equal(patchData.config.schedule_days?.length, 7, 'Grade anterior preservada no banco');

  const addSecond = await api(
    env,
    '/api/professionals',
    ws.cookie,
    { name: 'Segundo Profissional', workingDays: [1, 2, 3], startHour: '08:00', endHour: '18:00' },
    'POST',
  );
  assert.equal(addSecond.status, 200);
  const nowTeam = await api(env, '/api/business/config', ws.cookie);
  assert.equal(((await nowTeam.json()) as { config: BotConfig }).config.team_structure, 'team');
  const oldField = await api(
    env,
    '/api/business/config',
    ws.cookie,
    { team_structure: 'solo' },
    'PATCH',
  );
  assert.equal(oldField.status, 400);
});

test('Preço proibido é substituído antes da entrega e o servidor codifica o contato de suporte', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Atelier Aurora',
      hours: 'Segunda a sexta, 09h às 18h',
      catalog_items: baseCatalog(),
    },
  });
  const rule = await createRule(env, ws.cookie, 'Suporte sem preço', {
    steps: { service_ids: ['avaliacao'] },
    behavior: {
      ...immediate,
      price_strategy: 'nunca',
      unfilled_fallback: 'contato_suporte',
      handoff_phone: '(11) 98765-4321',
    },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id });
  const question = 'Qual é o preço? Inclui café + avaliação & retorno?';
  const responses = mockExternal((_body, call) => {
    if (call === 1) return claudeText('Custa cento e quarenta e cinco reais.');
    if (call === 2)
      return claudeToolUse('transferir_para_equipe', { reason: question, support: true });
    return claudeText('Use https://wa.me/000?text=errado ou pague € 50.');
  });
  try {
    await runInbound(env, ws.id, question);
    await runInbound(env, ws.id, question, '5511999990002');
    assert.equal(responses.whatsappMessages.length, 2);
    for (const message of responses.whatsappMessages) {
      assert.match(message, /^Entre em contato com o suporte/);
      const link = new URL(message.split('\n\n').at(-1)!);
      assert.equal(link.href.split('?')[0], 'https://wa.me/5511987654321');
      assert.equal(link.searchParams.get('text'), question);
      assert.doesNotMatch(message, /wa\.me\/000|€|quarenta/);
    }
  } finally {
    responses.restore();
  }
  for (const text of ['BRL 0,50', '$15', '€ vinte', 'USD 3', 'vinte e três centavos', 'R$ cem'])
    assert.equal(containsPrice(text), true, text);
  for (const text of [
    '09:30 e 14h',
    '30/11/2026',
    '11 98765-4321',
    'Código 123456',
    '1 de dezembro',
  ])
    assert.equal(containsPrice(text), false, text);
});

test('Markdown vira formatação de chat: negrito simples no WhatsApp e texto puro no Instagram', () => {
  const text = '## Indicação\nO **Catuaí** e o __Geisha__ estão disponíveis.';
  assert.equal(
    chatFormatting(text, 'whatsapp'),
    'Indicação\nO *Catuaí* e o *Geisha* estão disponíveis.',
  );
  assert.equal(
    chatFormatting(text, 'instagram'),
    'Indicação\nO Catuaí e o Geisha estão disponíveis.',
  );
  assert.equal(chatFormatting('2 ** 3 e _x_', 'whatsapp'), '2 ** 3 e _x_');
});

test('Qualificação pendente mantém a pergunta natural da IA quando ela não tenta ofertar', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: { business_name: 'Atelier Aurora', hours: 'Segunda a sexta, 09h às 18h' },
  });
  switchAttendanceType(db, ws.id, 'consultive');
  const rule = await createRule(env, ws.cookie, 'Qualificação natural', {
    steps: { qualification_questions: ['Qual é sua meta?'], attendance_mode: 'chat' },
    behavior: immediate,
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id });
  const natural =
    'Funciona em encontros semanais. Pra eu entender melhor: o que você quer alcançar?';
  const network = mockExternal(() => claudeText(natural));
  try {
    await runInbound(env, ws.id, 'Como funciona?', '5511999990011');
    assert.deepEqual(network.whatsappMessages, [natural]);
  } finally {
    network.restore();
  }
  const statement = mockExternal(() => claudeText('Perfeito, já te encaminho.'));
  try {
    await runInbound(env, ws.id, 'Ok', '5511999990011');
    assert.deepEqual(statement.whatsappMessages, ['Qual é sua meta?']);
  } finally {
    statement.restore();
  }
});

test('Evidência de outro cliente e oferta comercial livre são bloqueadas no mesmo tenant', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: { business_name: 'Atelier Aurora', hours: 'Segunda a sexta, 09h às 18h' },
  });
  switchAttendanceType(db, ws.id, 'consultive');
  const rule = await createRule(env, ws.cookie, 'Qualificação por evidência', {
    steps: { qualification_questions: ['Qual é sua meta?'], attendance_mode: 'chat' },
    behavior: immediate,
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id });
  const original = mockExternal(() => claudeText('Posso enviar uma proposta comercial.'));
  await runInbound(env, ws.id, 'Quero economizar tempo', '5511999990003');
  original.restore();
  const foreign = db.sqlite.prepare("SELECT id FROM messages WHERE direction='in'").get()!;
  const network = mockExternal((body, call) => {
    if (call === 1)
      return claudeToolUse('registrar_evidencia_qualificacao', {
        question_id: 1,
        message_id: foreign.id,
        excerpt: 'Quero economizar tempo',
      });
    if (call === 2) {
      assert.equal(lastToolResult(body)?.error, 'invalid_qualification_evidence');
      return claudeToolUse('transferir_para_equipe', { reason: 'Oferta', qualified: true });
    }
    assert.equal(lastToolResult(body)?.error, 'not_qualified');
    return claudeText('Proposta aprovada. Vamos fechar?');
  });
  try {
    await runInbound(env, ws.id, 'Gostaria de uma proposta', '5511999990004');
    assert.deepEqual(network.whatsappMessages, ['Qual é sua meta?']);
    assert.equal(
      db.sqlite.prepare('SELECT count(*) AS n FROM attendance_qualification_evidence').get()?.n,
      0,
    );
  } finally {
    network.restore();
  }
});

test('Circuito isola tenants, reserva uma sonda e notifica uma vez por incidente', async (t) => {
  const { db, env } = setup();
  const one = await createWorkspace(env, db, { botConfig: { business_name: 'Um' } });
  const two = await createWorkspace(env, db, { botConfig: { business_name: 'Dois' } });
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  for (let index = 0; index < 2; index++) {
    assert.deepEqual(await reserveClaudeExecution(env.DB, one.id), { probe: null });
    await finishClaudeExecution(env.DB, one.id, null, 'failure');
  }
  await finishClaudeExecution(env.DB, one.id, null, 'success');
  for (let index = 0; index < 3; index++)
    await finishClaudeExecution(env.DB, one.id, null, 'failure');
  assert.equal(await reserveClaudeExecution(env.DB, one.id), null);
  assert.deepEqual(await reserveClaudeExecution(env.DB, two.id), { probe: null });
  env.RESEND_API_KEY = 'test-mail';
  const incident = db.sqlite
    .prepare(
      "SELECT id,recipient FROM operational_alerts WHERE tenant_id=? AND kind='attendance_claude'",
    )
    .get(one.id)!;
  const mail = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(
      new Headers(init.headers).get('idempotency-key'),
      'attendance-claude/' + incident.id,
    );
    const body = JSON.parse(String(init.body));
    assert.deepEqual(body.to, [incident.recipient]);
    assert.match(body.subject, /Atendimento automático pausado/);
    return Response.json({ id: 'alert-sent' });
  });
  await Promise.all([flushOperationalAlerts(env), flushOperationalAlerts(env)]);
  assert.equal(mail.mock.callCount(), 1);
  now += 15 * 60_000;
  const claims = await Promise.all(
    Array.from({ length: 8 }, () => reserveClaudeExecution(env.DB, one.id)),
  );
  const probes = claims.flatMap((claim) => (claim?.probe ? [claim.probe] : []));
  assert.equal(probes.length, 1);
  await finishClaudeExecution(env.DB, one.id, probes[0], 'failure');
  assert.equal(await reserveClaudeExecution(env.DB, one.id), null);
  await flushOperationalAlerts(env);
  assert.equal(mail.mock.callCount(), 1);
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT count(*) AS n FROM operational_alerts WHERE kind='attendance_claude' AND tenant_id=?",
      )
      .get(one.id)?.n,
    1,
  );
  now += 15 * 60_000;
  const expired = (await reserveClaudeExecution(env.DB, one.id))?.probe;
  assert.ok(expired);
  now += 3 * 60_000;
  const recovered = (await reserveClaudeExecution(env.DB, one.id))?.probe;
  assert.ok(recovered && recovered !== expired);
  await finishClaudeExecution(env.DB, one.id, recovered, 'success');
  assert.deepEqual(await reserveClaudeExecution(env.DB, one.id), { probe: null });
});

test('Debounce limita rajadas e o histórico preserva falantes, orçamento e mensagem corrente', async () => {
  assert.equal(adaptiveReplyDelay('Olá!', 1, 10), 0);
  assert.equal(adaptiveReplyDelay('Olá!', 2, 10), 25);
  assert.equal(adaptiveReplyDelay('', 2, 0), 30);
  assert.equal(adaptiveReplyDelay('a'.repeat(80) + '? ? ?', 2, 7), 50);
  assert.equal(adaptiveReplyDelay('a'.repeat(1000), 4, 10), 90);
  const { db, env } = setup();
  const one = await createWorkspace(env, db, { botConfig: { business_name: 'Histórico teste' } });
  const two = await createWorkspace(env, db, { botConfig: { business_name: 'Outro negócio' } });
  await runInbound(env, one.id, 'oi');
  const contact = db.sqlite.prepare('SELECT * FROM conversations WHERE tenant_id=?').get(one.id)!;
  db.sqlite.prepare('UPDATE conversations SET returning_customer=1 WHERE id=?').run(contact.id);
  db.sqlite.prepare("UPDATE contacts SET name='Marina' WHERE id=?").run(contact.contact_id);
  const statement = db.sqlite.prepare(
    "INSERT INTO messages(tenant_id,channel,conversation_id,direction,body) VALUES(?,'whatsapp',?,?,?)",
  );
  for (let index = 0; index < 20; index++)
    statement.run(
      one.id,
      contact.id,
      index % 2 ? 'out' : 'in',
      `Turno ${index} ` + 'letra '.repeat(400),
    );
  const current = 'Mensagem corrente sem cortes: ' + 'atual '.repeat(400);
  const job = {
    channel: 'whatsapp' as const,
    kind: 'reply' as const,
    tenantId: one.id,
    conversationId: String(contact.id),
    phoneNumberId: 'phone-' + one.id,
    from: String(contact.external_contact_id),
    triggerMessageId: 1000,
  };
  const history = await replyHistory(env, job, 1000, current);
  assert.equal(history.length, 12);
  assert.match(history[0].content, /Cliente: Turno 0/);
  assert.match(history[0].content, /Atendimento: Turno 9/);
  assert.ok(history.slice(0, -1).every(({ content }) => content.length <= 1500));
  assert.equal(history.at(-1)?.content, current);
  assert.equal(
    (await returningCustomerProfile(env.DB, one.id, job.conversationId))?.name,
    'Marina',
  );
  assert.equal(await returningCustomerProfile(env.DB, two.id, job.conversationId), undefined);
  assert.deepEqual(await replyHistory(env, { ...job, tenantId: two.id }, 1000, current), [
    { role: 'user', content: current },
  ]);
});

test('Rascunho é validado no simulador e seu preço e esforço prevalecem sobre a regra salva', async () => {
  const { db, env } = setup();
  env.CLAUDE_MODEL = 'claude-haiku-5-5';
  const ws = await createWorkspace(env, db, {
    vertical: 'consultive',
    botConfig: { business_name: 'Atelier Aurora', catalog_items: baseCatalog() },
  });
  const rule = await createRule(env, ws.cookie, 'Regra salva', {
    steps: { qualification_questions: ['Qual é sua meta?'], attendance_mode: 'chat' },
    behavior: { price_strategy: 'direto' },
  });
  const request = {
    ruleId: rule.id,
    channel: 'whatsapp',
    returningCustomer: true,
    message: 'Qual é o valor?',
    draftRule: {
      name: 'Rascunho',
      steps: { qualification_questions: ['Qual é sua meta?'], attendance_mode: 'chat' },
      behavior: { price_strategy: 'nunca', effort: 'medium' },
    },
  };
  const network = mockExternal((body) => {
    assert.equal(body.output_config.effort, 'medium');
    assert.match(JSON.stringify(body.system), /Marina \(perfil fictício\)/);
    return claudeText('R$ 100');
  });
  try {
    const invalid = await api(env, '/api/attendance/simulation', ws.cookie, {
      ...request,
      requestId: crypto.randomUUID(),
      draftRule: { ...request.draftRule, steps: { service_ids: ['outro-tenant'] } },
    });
    assert.equal(invalid.status, 400);
    assert.ok(((await invalid.json()) as any).fieldErrors.steps);
    const result = await api(env, '/api/attendance/simulation', ws.cookie, {
      ...request,
      requestId: crypto.randomUUID(),
    });
    assert.equal(result.status, 200);
    assert.doesNotMatch(((await result.json()) as any).reply, /R\$|100/);
    assert.equal(network.aiCalls.length, 1);
  } finally {
    network.restore();
  }
});

test('Preço é filtrado antes da síntese e a conversa mantém a voz após falha', async (t) => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Atelier Aurora',
      hours: 'Segunda a sexta, 09h às 18h',
      catalog_items: baseCatalog(),
    },
  });
  db.sqlite
    .prepare(
      "UPDATE users SET plan_tier='pro',commercial_status='active',subscription_ends_at=? WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?)",
    )
    .run(new Date(Date.now() + 86_400_000).toISOString(), ws.id);
  env.ELEVENLABS_API_KEY = 'test-key';
  env.ELEVENLABS_VOICE_ID = 'initial-voice';
  env.MEDIA_BUCKET = { put: async () => {} } as unknown as R2Bucket;
  env.AI = { run: async () => ({ text: 'Qual é o preço?' }) } as unknown as Ai;
  const rule = await createRule(env, ws.cookie, 'Voz sem preço', {
    steps: { service_ids: ['avaliacao'] },
    behavior: {
      ...immediate,
      voice_replies: true,
      price_strategy: 'nunca',
      unfilled_fallback: 'aguardar_especialista',
    },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id });
  const tts: { url: string; text: string }[] = [];
  const sent: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('anthropic')) return Response.json(claudeText('O valor é R$ 99,90.'));
    if (url.includes('elevenlabs')) {
      tts.push({ url, text: JSON.parse(String(init?.body)).text });
      return new Response('', { status: 503 });
    }
    if (url.endsWith('/incoming-audio')) {
      return Response.json({ url: 'https://lookaside.fbsbx.com/test.wav', mime_type: 'audio/wav' });
    }
    if (url.endsWith('/test.wav'))
      return new Response(wavFixture(), { headers: { 'content-type': 'audio/wav' } });
    if (url.endsWith('/messages')) {
      sent.push(JSON.parse(String(init?.body)).text.body);
      return Response.json({ messages: [{ id: crypto.randomUUID() }] });
    }
    throw new Error('Unexpected fetch: ' + url);
  });
  const from = '5511999990005';
  await worker.queue(
    {
      messages: [
        {
          body: {
            phoneNumberId: 'phone-' + ws.id,
            from,
            channel: 'whatsapp' as const,
            waMessageId: 'entrada-voz',
            type: 'audio',
            mediaId: 'incoming-audio',
          },
          attempts: 1,
          ack() {},
          retry() {
            throw new Error('unexpected retry');
          },
        },
      ],
    } as unknown as MessageBatch<QueueJob>,
    env,
  );
  env.ELEVENLABS_VOICE_ID = 'new-default-voice';
  // A dúvida de preço passou para a equipe; a equipe devolve a conversa à IA.
  db.sqlite.prepare('UPDATE conversations SET ai_paused=0 WHERE tenant_id=?').run(ws.id);
  await runInbound(env, ws.id, 'E como funciona?', from);
  await runInbound(env, ws.id, 'Primeiro pedido por texto.', '5511999990006');
  assert.equal(tts.length, 2);
  assert.equal(sent.length, 3);
  assert.ok(tts.every(({ url, text }) => url.includes('/initial-voice?') && !containsPrice(text)));
  assert.ok(sent.every((text) => !containsPrice(text)));
  assert.deepEqual(
    db.sqlite
      .prepare(
        'SELECT attendance_voice FROM conversations WHERE tenant_id=? ORDER BY external_contact_id',
      )
      .all(ws.id)
      .map((row) => row.attendance_voice),
    ['voice:initial-voice', 'text'],
  );
});

test('Falha no indicador de leitura não interfere no envio e não repete por lote', async (t) => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: { business_name: 'Atelier Aurora', hours: 'Segunda a sexta, 09h às 18h' },
  });
  const rule = await createRule(env, ws.cookie, 'Suporte', {
    steps: { faq_items: [{ question: 'Qual é o prazo?', answer: 'Dois dias.' }] },
    behavior: immediate,
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id });
  const accountId = (
    db.sqlite
      .prepare("SELECT id FROM channel_accounts WHERE tenant_id=? AND channel='whatsapp'")
      .get(ws.id) as { id: number }
  ).id;
  const enabled = await api(
    env,
    '/api/channels/whatsapp/config',
    ws.cookie,
    { channelAccountId: accountId, expectedRevision: null, typing_indicator: true },
    'PATCH',
  );
  assert.equal(enabled.status, 200);
  assert.equal(((await enabled.json()) as any).config.typing_indicator, true);
  const requests: Record<string, unknown>[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo, init?: RequestInit) => {
    if (String(input).includes('anthropic')) return Response.json(claudeText('Dois dias.'));
    const body = JSON.parse(String(init?.body));
    requests.push(body);
    return body.status === 'read'
      ? new Response('', { status: 400 })
      : Response.json({ messages: [{ id: crypto.randomUUID() }] });
  });
  await runInbound(env, ws.id, 'Qual é o prazo?', '5511999990007', 'wamid.typing');
  await runInbound(env, ws.id, 'Qual é o prazo?', '5511999990007', 'wamid.typing');
  assert.deepEqual(
    requests.filter(({ status }) => status === 'read'),
    [
      {
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: 'wamid.typing',
        typing_indicator: { type: 'text' },
      },
    ],
  );
  assert.equal(requests.filter(({ type }) => type === 'text').length, 1);
});

test('Simulador continua a qualificação somente a partir de sessão da mesma pessoa e negócio', async () => {
  const { db, env } = setup();
  const one = await createWorkspace(env, db, {
    vertical: 'consultive',
    botConfig: { business_name: 'Negócio Um' },
  });
  const two = await createWorkspace(env, db, {
    vertical: 'consultive',
    botConfig: { business_name: 'Negócio Dois' },
  });
  const draftRule = {
    name: 'Rascunho de qualificação',
    steps: { qualification_questions: ['Qual é sua meta?'], attendance_mode: 'chat' },
  };
  const network = mockExternal((body, call) => {
    const handoff = claudeToolUse(
      'transferir_para_equipe',
      { reason: 'Passar ao time' },
      {
        text: 'Vou passar ao time.',
        stopReason: 'end_turn',
      },
    );
    if (call === 1)
      return withQualificationEvidence(body, handoff, ['Quero melhorar meu atendimento']);
    if (call === 2 || call === 3) return handoff;
    assert.equal(lastToolResult(body)?.error, 'not_qualified');
    return claudeText('Vou passar ao time.');
  });
  const simulate = async (cookie: string, data: object) => {
    const response = await api(env, '/api/attendance/simulation', cookie, {
      channel: 'whatsapp',
      draftRule,
      ...data,
    });
    assert.equal(response.status, 200);
    return response.json() as Promise<{ reply: string; action?: string }>;
  };
  try {
    const previousRequestId = crypto.randomUUID();
    assert.equal(
      (
        await simulate(one.cookie, {
          requestId: previousRequestId,
          message: 'Quero melhorar meu atendimento',
        })
      ).action,
      'handoff',
    );
    assert.equal(
      (
        await simulate(one.cookie, {
          previousRequestId,
          requestId: crypto.randomUUID(),
          message: 'Sim, por favor',
        })
      ).action,
      'handoff',
    );
    const other = await simulate(two.cookie, {
      previousRequestId,
      requestId: crypto.randomUUID(),
      message: 'Sim, por favor',
      qualification: [1],
    });
    assert.equal(other.reply, 'Qual é sua meta?');
    assert.equal(other.action, undefined);
    assert.equal(
      db.sqlite.prepare('SELECT count(*) AS n FROM attendance_qualification_evidence').get()?.n,
      0,
    );
  } finally {
    network.restore();
  }
});

test('Contato diz que pagou: a IA avisa sem confirmar e a venda só entra quando o Funil confirma', async () => {
  const { db, env } = setup();
  const ws = await createWorkspace(env, db, {
    botConfig: {
      business_name: 'Loja Pagamento',
      hours: 'Segunda a sexta, 08h às 18h',
      catalog_items: baseCatalog(),
    },
  });
  switchAttendanceType(db, ws.id, 'store');
  const rule = await createRule(env, ws.cookie, 'Venda do Guia', {
    steps: { products: [{ id: 'guia' }] },
    behavior: { response_delay_seconds: 0 },
  });
  await setChannelFunnel(db, ws.id, 'whatsapp', { rule_id: rule.id, allow_catalog_actions: false });

  const mock = mockExternal((body) => {
    const names = (body.tools ?? []).map((tool: any) => tool.name);
    assert.ok(names.includes('registrar_pagamento_informado'));
    assert.match(JSON.stringify(body.system), /Nunca afirme que o pagamento foi confirmado/);
    const result = lastToolResult(body);
    if (!result)
      return claudeToolUse('registrar_pagamento_informado', { product_name: 'Guia Digital' });
    assert.equal(result.ok, true);
    assert.match(result.message, /Não diga que o pagamento foi confirmado/);
    return claudeText('Obrigado! A equipe vai conferir o pagamento e te avisa.');
  });
  try {
    await runInbound(env, ws.id, 'Paguei o guia, segue o comprovante');
    await runInbound(env, ws.id, 'Já paguei, viu?');
  } finally {
    mock.restore();
  }
  assert.match(mock.whatsappMessages[0], /equipe vai conferir/);

  const list = await api(env, '/api/payments/charges', ws.cookie);
  assert.equal(list.status, 200);
  const { claims } = (await list.json()) as { claims: any[] };
  assert.deepEqual(
    claims.map((claim) => [claim.product_name, claim.value_cents]),
    [['Guia Digital', 2900]],
    'repetir "paguei" não duplica o aviso',
  );
  const sales = () =>
    db
      .prepare('SELECT value_cents,notes FROM conversation_conversions WHERE tenant_id=?1')
      .bind(ws.id)
      .all<{ value_cents: number; notes: string }>();
  assert.deepEqual((await sales()).results, []);

  const conversation = await api(
    env,
    `/api/channels/whatsapp/conversations/${claims[0].conversation_id}/messages`,
    ws.cookie,
  );
  const detail = (await conversation.json()) as any;
  assert.deepEqual(detail.crm.reported_payments, [
    { product_name: 'Guia Digital', value_cents: 2900 },
  ]);

  const confirm = await api(env, '/api/payments/charges', ws.cookie, {
    id: claims[0].id,
    confirm: true,
    value: 29,
  });
  assert.equal(confirm.status, 200);
  assert.equal(((await confirm.json()) as any).sale, true);
  assert.deepEqual(
    (await sales()).results.map((row) => ({ ...row })),
    [{ value_cents: 2900, notes: 'Guia Digital' }],
  );
  const stage = await db
    .prepare('SELECT s.kind FROM crm_effective_stages s WHERE s.conversation_id=?1')
    .bind(claims[0].conversation_id)
    .first<{ kind: string }>();
  assert.equal(stage?.kind, 'won');

  const again = await api(env, '/api/payments/charges', ws.cookie, {
    id: claims[0].id,
    confirm: true,
  });
  assert.equal(again.status, 409);
  assert.equal((await sales()).results.length, 1);
});
