import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import path from 'node:path';
import { createSessionToken } from '../../src/account/auth';
import worker from '../../src/index';
import { presetForNiche } from '../../src/shared/business-presets';
import type { Env } from '../../src/shared/types';
import { seedCatalogFixture } from './catalog-fixtures';
import { seedPersonWithSchedule } from './people-fixtures';
import { MockD1Database } from './d1-mock';

export async function assertNotFoundWithoutChanges(
  db: MockD1Database,
  request: () => Promise<Response>,
  label: string,
) {
  // O total do SQLite inclui escritas feitas por gatilhos e em outras tabelas.
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  const before = changes.get()?.total;
  const response = await request();
  assert.equal(response.status, 404, label);
  assert.equal(changes.get()?.total, before, label);
}

export async function tenantAccessFixture(
  t: TestContext,
  vertical: 'agenda' | 'consultive' | 'store' = 'agenda',
) {
  // A Agenda dos testes vende serviço e produto: usa o modelo com as duas páginas de oferta.
  const presetId =
    vertical === 'agenda' ? 'agenda_services_products' : presetForNiche(vertical, null);
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(path.resolve('migrations'));
  const env = {
    DB: db as unknown as D1Database,
    AUTH_SECRET: 'auth-for-tenant-access-tests-32-chars',
  } as Env;

  async function createBusiness(id: string) {
    const email = `${id}@pazo.example`;
    const serviceId = `servico-${id}`;
    const config = {
      team_structure: 'team',
    };
    db.sqlite
      .prepare('INSERT INTO tenants(id,name,business_profile,preset_id) VALUES(?,?,?,?)')
      .run(id, id, JSON.stringify(config), presetId);
    db.sqlite
      .prepare(`INSERT INTO business_addons(tenant_id,addon) VALUES(?,'crm'),(?,'tracking')`)
      .run(id, id);
    seedCatalogFixture(db.sqlite, id, [
      {
        id: serviceId,
        kind: 'service',
        name: 'Sessão',
        modality: 'online',
        pricing: 'free',
        duration: '30 min',
      },
    ]);
    const userId = Number(
      db.sqlite
        .prepare(
          "INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES(?,?,'hash',?,'user')",
        )
        .run(id, email, id).lastInsertRowid,
    );
    db.sqlite.prepare('UPDATE tenants SET owner_user_id=? WHERE id=?').run(userId, id);
    const professionalId = seedPersonWithSchedule(db.sqlite, id, { name: id });
    const token = await createSessionToken(
      { userId, tenantId: id, email, name: id, role: 'user' },
      env.AUTH_SECRET,
    );
    const call = (method: string, route: string, body?: object) =>
      worker.fetch(
        new Request('https://pazo.test' + route, {
          method,
          body: body === undefined ? undefined : JSON.stringify(body),
          headers: {
            'X-Requested-With': 'Pazo',
            cookie: 'auth_session=' + token,
            'Content-Type': 'application/json',
            'X-Workspace-Id': id,
          },
        }),
        env,
      );
    return { id, serviceId, professionalId, call };
  }

  const owner = await createBusiness('negocio-a');
  const other = await createBusiness('negocio-b');
  const rejectForeignId = (method: string, route: string, body?: object) =>
    assertNotFoundWithoutChanges(db, () => other.call(method, route, body), `${method} ${route}`);
  return { db, env, owner, other, rejectForeignId };
}
