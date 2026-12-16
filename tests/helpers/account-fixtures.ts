import { createTestBusinessFor } from './workspace-create';
import type { VerticalId } from '../../src/shared/vertical-contract';
import assert from 'node:assert/strict';
import path from 'node:path';
import worker from '../../src/index';
import { MockD1Database } from './d1-mock';
import { encryptTenantToken } from '../../src/account/auth';
import type { Env } from '../../src/shared/types';
import { createRegistrationVerification } from '../../src/account/registration-verification';
import { handoffRule, seedRule } from './rule-fixtures';
import {
  seedCatalogFixture,
  seedChannelSettingsFixture,
  type CatalogItemFixture,
} from './catalog-fixtures';
import { connectWhatsAppFixture } from './whatsapp-fixtures';

export const businessConfig = {
  business_name: 'Negócio real',
  hours: 'Segunda a sexta, 08h às 18h',
};

export const catalog: CatalogItemFixture[] = [
  {
    id: 'avaliacao',
    kind: 'service',
    page: 'services',
    modality: 'presencial',
    name: 'Avaliação',
    duration: '30 min',
    pricing: 'paid',
    price: '100',
    currency: 'BRL',
    checked: true,
    note: 'Avaliação inicial do atendimento.',
  },
];

// O catálogo é gravado só por /api/catalog; aqui os testes o colocam direto no banco.
export const seedCatalog = (
  db: D1Database,
  tenantId: string,
  items: readonly CatalogItemFixture[] = catalog,
) => {
  seedCatalogFixture((db as unknown as MockD1Database).sqlite, tenantId, items);
};

export const immediate = { response_delay_seconds: 0 };

export function setup() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const env: Env = {
    DB: db as any,
    INBOX: { send: async () => {} } as any,
    META_APP_SECRETS: 'secret',
    WA_VERIFY_TOKEN: 'verify',
    ANTHROPIC_API_KEY: 'mock',
    AUTH_SECRET: 'test-auth-secret',
    TOKEN_ENCRYPTION_KEY: 'test-token-encryption-key-ops',
    GRAPH_VERSION: 'v26.0',
    CLAUDE_MODEL: 'mock',
    CLAUDE_EFFORT: 'low',
  };
  return { db, env };
}

export async function api(env: Env, url: string, cookie = '', body?: unknown, method?: string) {
  return worker.fetch(
    new Request('https://pazo.test' + url, {
      method: method || (body ? 'POST' : 'GET'),
      headers: { 'X-Requested-With': 'Pazo', cookie, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    env,
  );
}

export const activationPath = '/api/workspace/operational';

export async function operate(env: Env, cookie: string, enabled = true, channel = 'whatsapp') {
  const onboarding = await api(env, '/api/onboarding', cookie);
  if (!onboarding.ok) return onboarding;
  const { access } = (await onboarding.json()) as any;
  const conn = access?.channels?.[channel]?.connection;
  if (!conn) {
    return api(env, activationPath + '?channelAccountId=999999', cookie);
  }
  if (!enabled) {
    return api(env, activationPath, cookie, {
      channelAccountId: conn.channelAccountId,
      enabled: false,
      expectedConnectionVersion: conn.connectionVersion,
      expectedAiVersion: conn.aiVersion,
    });
  }
  const review = await api(
    env,
    activationPath + '?channelAccountId=' + conn.channelAccountId,
    cookie,
  );
  if (!review.ok) return review;
  const {
    review: { id },
  } = (await review.json()) as { review: { id: string } };
  return api(env, activationPath, cookie, {
    channelAccountId: conn.channelAccountId,
    enabled: true,
    expectedConnectionVersion: conn.connectionVersion,
    expectedAiVersion: conn.aiVersion,
    reviewId: id,
  });
}

export async function registerAccount(env: Env, email = crypto.randomUUID() + '@test.com') {
  const code = await createRegistrationVerification(env.DB, email, env.AUTH_SECRET!);
  const verify = await api(env, '/api/auth/register/verify', '', { email, code });
  assert.equal(verify.status, 200);
  const verificationToken = ((await verify.json()) as any).verificationToken;
  const response = await api(env, '/api/auth/register', '', {
    email,
    password: 'segredo123',
    confirmPassword: 'segredo123',
    verificationToken,
  });
  assert.equal(response.status, 201);
  const body: any = await response.json();
  const cookie = response.headers.get('set-cookie')!.split(';')[0];
  const userId = (await env.DB.prepare('SELECT id FROM users WHERE email=?1')
    .bind(email)
    .first<number>('id'))!;
  return { cookie, userId, userSlug: body.userSlug as string };
}

export async function account(env: Env, overrides: Record<string, unknown> = {}) {
  const email = String(overrides.email || crypto.randomUUID() + '@test.com').toLowerCase();
  const { cookie: accountCookie, userId, userSlug } = await registerAccount(env, email);
  const workspace = await createTestBusinessFor(
    env,
    accountCookie,
    String(overrides.businessName || 'Negócio real'),
    overrides.vertical as VerticalId | undefined,
    (overrides.modules ?? {}) as Record<string, boolean>,
  );
  const enter = await api(env, `/${userSlug}/${workspace.slug}`, accountCookie);
  assert.equal(enter.status, 200);
  const cookie = enter.headers.get('set-cookie')!.split(';')[0];
  // Dados operacionais usados pelos testes de fila, Agenda e faturamento.
  await env.DB.prepare('UPDATE users SET name=?2 WHERE email=?1')
    .bind(email, String(overrides.adminName || 'Responsável'))
    .run();
  await env.DB.prepare('DELETE FROM business_people WHERE tenant_id=?1').bind(workspace.id).run();
  const insertedPro = await env.DB.prepare(
    "INSERT INTO business_people (tenant_id,name,active) VALUES (?1,'Profissional',1)",
  )
    .bind(workspace.id)
    .run();
  await env.DB.prepare(
    "INSERT INTO agenda_schedules (person_id,tenant_id,working_days,start_hour,end_hour,break_start,break_end,color) VALUES (?1,?2,'[1,2,3,4,5]','08:00','18:00','12:00','13:00','#10b981')",
  )
    .bind(insertedPro.meta.last_row_id, workspace.id)
    .run();
  const rule = await seedOperationalAttendance(env.DB as unknown as MockD1Database, workspace.id);
  await env.DB.prepare('UPDATE tenants SET business_profile=?2 WHERE id=?1')
    .bind(workspace.id, JSON.stringify(businessConfig))
    .run();
  await env.DB.prepare(
    `INSERT INTO agenda_config (tenant_id, agenda_ready_at)
     VALUES (?1, ?2)
     ON CONFLICT(tenant_id) DO UPDATE SET agenda_ready_at=excluded.agenda_ready_at`,
  )
    .bind(workspace.id, new Date().toISOString())
    .run();
  seedCatalog(env.DB, workspace.id, catalog);
  if (overrides.usesExternalSchedule)
    await env.DB.prepare(
      `INSERT INTO agenda_config (tenant_id, schedule_mode, agenda_ready_at)
       VALUES (?1, 'external_manual', NULL)
       ON CONFLICT(tenant_id) DO UPDATE SET schedule_mode='external_manual', agenda_ready_at=NULL`,
    )
      .bind(workspace.id)
      .run();
  return { id: workspace.id, cookie, slug: workspace.slug, userId, rule };
}

export async function seedOperationalAttendance(db: MockD1Database, tenantId: string) {
  const { vertical } = db.sqlite.prepare('SELECT vertical FROM tenants WHERE id=?').get(tenantId)!;
  if (vertical === 'consultive') {
    const rule = await seedRule(db as unknown as D1Database, tenantId, {
      ...handoffRule,
      behavior: immediate,
    });
    seedChannelSettingsFixture(db.sqlite, tenantId, 'whatsapp', { rule_id: rule });
    return rule;
  }
  if (vertical === 'agenda') {
    db.sqlite
      .prepare(`INSERT INTO agenda_attendance(tenant_id,service_ids_json,updated_at)
       VALUES (?, '["avaliacao"]', ?) ON CONFLICT(tenant_id,attendance_id) DO UPDATE SET
       service_ids_json=excluded.service_ids_json, updated_at=excluded.updated_at`)
      .run(tenantId, new Date().toISOString());
  }
  db.sqlite
    .prepare(`INSERT INTO attendance_settings(tenant_id,behavior_json) VALUES (?,?)
      ON CONFLICT(tenant_id) DO UPDATE SET behavior_json=excluded.behavior_json`)
    .run(tenantId, JSON.stringify(immediate));
  return 'attendance:business';
}

export async function ready(db: MockD1Database, id: string, enabled = true) {
  const now = new Date().toISOString();
  await db
    .prepare(
      "UPDATE agenda_schedules SET working_days='[0,1,2,3,4,5,6]',break_start=NULL,break_end=NULL WHERE tenant_id=?1",
    )
    .bind(id)
    .run();
  const mockTokenEnc = await encryptTenantToken('mock', 'test-token-encryption-key-ops');
  await db
    .prepare('UPDATE tenants SET business_profile=?2 WHERE id=?1')
    .bind(id, JSON.stringify(businessConfig))
    .run();
  await db
    .prepare(
      `INSERT INTO agenda_config (tenant_id, schedule_mode, agenda_ready_at)
       VALUES (?1, 'pazo', ?2)
       ON CONFLICT(tenant_id) DO UPDATE SET schedule_mode='pazo', agenda_ready_at=excluded.agenda_ready_at`,
    )
    .bind(id, now)
    .run();
  seedCatalogFixture(db.sqlite, id, catalog);
  await seedOperationalAttendance(db, id);
  connectWhatsAppFixture(db.sqlite, id, {
    phone: 'phone-' + id,
    token: mockTokenEnc,
    diagnosedAt: now,
    aiEnabled: enabled,
  });
}
