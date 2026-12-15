import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { tenantConfig } from '../../src/account';
import { registeredAttendance } from '../../src/app/attendance/attendance-registration';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { commercialAccess } from '../../src/app/workspace/workspace-readiness';
import { loadBusinessAttendance } from '../../src/attendance';
import { MockD1Database } from '../helpers/d1-mock';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

function salonWithProducts() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite
    .prepare(
      `INSERT INTO tenants(id,name,preset_id,niche_template,business_profile)
       VALUES('salao-1','Salão Sol','agenda_services_products','salon',?)`,
    )
    .run(
      JSON.stringify({
        business_name: 'Salão Sol',
        business_description: 'Salão de beleza que também vende cosméticos',
        address: 'Av. Beira Mar, 100',
        hours_mode: 'always',
      }),
    );
  const personId = Number(
    db.sqlite
      .prepare(`INSERT INTO business_people(tenant_id,name,active) VALUES('salao-1','Maria',1)`)
      .run().lastInsertRowid,
  );
  db.sqlite
    .prepare(
      `INSERT INTO agenda_schedules(person_id,tenant_id,working_days,start_hour,end_hour)
       VALUES(?,'salao-1','[1,2,3,4,5]','09:00','18:00')`,
    )
    .run(personId);
  db.sqlite
    .prepare(
      `INSERT INTO agenda_config(tenant_id,schedule_mode,agenda_ready_at) VALUES('salao-1','pazo',datetime('now'))`,
    )
    .run();
  db.sqlite
    .prepare(
      `INSERT INTO catalog_items(id,tenant_id,vertical,kind,name,available,price_cents,currency,price_type)
       VALUES('srv-1','salao-1','agenda','service','Escova',1,8000,'BRL','fixed')`,
    )
    .run();
  db.sqlite
    .prepare(
      `INSERT INTO agenda_service_details(tenant_id,item_id,duration,modality)
       VALUES('salao-1','srv-1','60 min','presencial')`,
    )
    .run();
  db.sqlite
    .prepare(
      `INSERT INTO agenda_attendance(tenant_id,service_ids_json,allow_catalog_actions)
       VALUES('salao-1','["srv-1"]',0)`,
    )
    .run();
  connectWhatsAppFixture(db.sqlite, 'salao-1', { phone: '5511966665555' });
  db.sqlite
    .prepare(
      `UPDATE channel_accounts SET access_token_enc='tok',diagnosed_at=datetime('now'),health_status='connected' WHERE tenant_id='salao-1'`,
    )
    .run();
  return db;
}

test('Agenda com produtos: a loja do modelo entra junto e não bloqueia a Agenda', async () => {
  const db = salonWithProducts();
  const d1 = db as unknown as D1Database;

  // Sem produto cadastrado: a Agenda principal continua pronta.
  const before = (await getTenantById(d1, 'salao-1'))!;
  const rule = await loadBusinessAttendance(d1, before);
  const access = commercialAccess(before, Date.now(), 'whatsapp', null, rule);
  assert.deepEqual(access.blockers, []);
  assert.equal(access.ready, true);
  assert.deepEqual(
    access.secondary_readiness.map(({ addon, ready }) => ({ addon, ready })),
    [{ addon: 'store', ready: false }],
  );

  db.sqlite
    .prepare(
      `INSERT INTO catalog_items(id,tenant_id,vertical,kind,name,available,price_cents,currency,price_type)
       VALUES('prd-1','salao-1','store','physical','Shampoo',1,4500,'BRL','fixed')`,
    )
    .run();
  const after = (await getTenantById(d1, 'salao-1'))!;
  const ready = commercialAccess(after, Date.now(), 'whatsapp', null, rule);
  assert.equal(ready.secondary_readiness[0]?.ready, true);

  const registered = registeredAttendance(after, rule, tenantConfig(after), false)!;
  assert.deepEqual([...registered.activeVerticals].sort(), ['agenda', 'store']);
  assert.ok(registered.toolNames.includes('consultar_horarios'));
  assert.ok(registered.toolNames.includes('obter_link_compra'));
  assert.equal(registered.addonInstructions?.length, 1);
});

test('Agenda só de serviços não soma a loja', async () => {
  const db = salonWithProducts();
  db.sqlite.prepare(`UPDATE tenants SET preset_id='agenda_services' WHERE id='salao-1'`).run();
  const d1 = db as unknown as D1Database;
  const tenant = (await getTenantById(d1, 'salao-1'))!;
  const rule = await loadBusinessAttendance(d1, tenant);
  assert.deepEqual(
    commercialAccess(tenant, Date.now(), 'whatsapp', null, rule).secondary_readiness,
    [],
  );
  const registered = registeredAttendance(tenant, rule, tenantConfig(tenant), false)!;
  assert.deepEqual([...registered.activeVerticals], ['agenda']);
  assert.equal(registered.addonInstructions, undefined);
});
