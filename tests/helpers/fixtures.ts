// Cenário básico dos testes de servidor: banco com o schema atual, negócio, pessoa e canal.
// Os assuntos têm a própria fábrica: catalog-fixtures, people-fixtures, whatsapp-fixtures,
// rule-fixtures, session-fixtures (login), account-fixtures (conta criada pela API) e stripe-fixtures.
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { TestContext } from 'node:test';
import type { PresetId } from '../../src/shared/business-presets';
import type { GrowthAddonId } from '../../src/shared/vertical-contract';
import { MockD1Database } from './d1-mock';

/** Banco em memória com o schema atual. Com o contexto do teste, fecha sozinho no fim. */
export function testDb(t?: Pick<TestContext, 'after'>): MockD1Database {
  const db = new MockD1Database();
  t?.after(() => db.sqlite.close());
  db.applyMigrations(path.resolve('migrations'));
  return db;
}

export interface UserFixture {
  email: string;
  name?: string;
  slug?: string;
  passwordHash?: string;
  plan?: 'free' | 'pro' | 'ultra';
  subscriptionEndsAt?: string;
}

/** Grava uma pessoa com acesso ao negócio e devolve o id dela. */
export function seedUser(sqlite: DatabaseSync, tenantId: string, user: UserFixture): number {
  return Number(
    sqlite
      .prepare(`INSERT INTO users(tenant_id,email,password_hash,name,role,slug,plan_tier,
        subscription_ends_at) VALUES(?,?,?,?,'user',?,?,?)`)
      .run(
        tenantId,
        user.email,
        user.passwordHash ?? 'hash',
        user.name ?? 'Dono',
        user.slug ?? null,
        user.plan ?? 'free',
        user.subscriptionEndsAt ?? null,
      ).lastInsertRowid,
  );
}

export interface BusinessFixture {
  id: string;
  /** Endereço do negócio; sem ele, vale o id. */
  slug?: string;
  name?: string;
  preset?: PresetId;
  niche?: string;
  profile?: Record<string, unknown>;
  addons?: readonly GrowthAddonId[];
  owner?: UserFixture;
}

/** Grava o negócio, as ferramentas ligadas e o dono. */
export function seedBusiness(sqlite: DatabaseSync, business: BusinessFixture): number {
  const { id, name = 'Negócio' } = business;
  sqlite
    .prepare(`INSERT INTO tenants(id,slug,name,business_profile,preset_id,niche_template)
      VALUES(?,?,?,?,?,?)`)
    .run(
      id,
      business.slug ?? id,
      name,
      JSON.stringify(business.profile ?? { business_name: name }),
      business.preset ?? 'agenda_services',
      business.niche ?? null,
    );
  for (const addon of business.addons ?? [])
    sqlite.prepare('INSERT INTO business_addons(tenant_id,addon) VALUES(?,?)').run(id, addon);
  const ownerId = seedUser(sqlite, id, business.owner ?? { email: `dono@${id}.test` });
  sqlite.prepare('UPDATE tenants SET owner_user_id=? WHERE id=?').run(ownerId, id);
  return ownerId;
}

export interface InstagramFixture {
  externalId: string;
  username: string;
  displayName?: string;
  token?: string | null;
  aiEnabled?: boolean;
  /** Atendimento a vincular; sem ele, a conta fica sem vínculo. */
  bindProfile?: string;
}

/** Conecta uma conta do Instagram ao negócio de teste e devolve o id da conexão. */
export function connectInstagramFixture(
  sqlite: DatabaseSync,
  tenantId: string,
  fixture: InstagramFixture,
): number {
  const accountId = Number(
    sqlite
      .prepare(`INSERT INTO channel_accounts(tenant_id,channel,external_account_id,username,
        display_name,access_token_enc,status,connected_at,connection_version,ai_enabled,ai_version)
        VALUES(?,'instagram',?,?,?,?,'connected',?,1,?,1)`)
      .run(
        tenantId,
        fixture.externalId,
        fixture.username,
        fixture.displayName ?? fixture.username,
        fixture.token ?? null,
        new Date(Date.now() - 60_000).toISOString(),
        fixture.aiEnabled ? 1 : 0,
      ).lastInsertRowid,
  );
  if (fixture.bindProfile)
    sqlite
      .prepare(
        'INSERT INTO attendance_bindings(tenant_id,channel_account_id,attendance_id) VALUES(?,?,?)',
      )
      .run(tenantId, accountId, fixture.bindProfile);
  return accountId;
}
