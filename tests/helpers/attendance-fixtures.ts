import { confirmSelection } from './confirm-selection';
import assert from 'node:assert/strict';
import { createTestBusinessFor, testDefaultPreset } from './workspace-create';
import type { VerticalId } from '../../src/shared/vertical-contract';
import { encryptTenantTokenForEnv } from '../../src/account/auth';
import type { RuleDefinition } from '../../src/rules/contract';
import worker from '../../src/index';
import type { BotConfig, CatalogItem, Env, QueueJob } from '../../src/shared/types';
import { seedCatalogFixture, seedChannelSettingsFixture } from './catalog-fixtures';
import type { MockD1Database } from './d1-mock';
import { connectWhatsAppFixture } from './whatsapp-fixtures';
import { api, immediate, registerAccount } from './account-fixtures';

export async function createWorkspace(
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
  const { cookie: accountCookie, userSlug } = await registerAccount(env);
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

export async function createRule(
  env: Env,
  cookie: string,
  name: string,
  definition: RuleDefinition,
) {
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

export function switchAttendanceType(db: MockD1Database, tenantId: string, vertical: string) {
  db.sqlite
    .prepare('UPDATE tenants SET preset_id=? WHERE id=?')
    .run(testDefaultPreset(vertical as VerticalId), tenantId);
}

export async function setChannelFunnel(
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

export async function runInbound(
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

export async function runSimulation(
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

export type ClaudeMockHandler = (body: any, callIndex: number) => Record<string, unknown>;

export function mockExternal(handler: ClaudeMockHandler) {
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

export function baseCatalog(): CatalogItem[] {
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
