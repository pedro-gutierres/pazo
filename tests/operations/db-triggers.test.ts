import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { deleteWorkspaceWebhook } from '../../src/crm/tracking-settings-repo';
import { MockD1Database } from '../helpers/d1-mock';

function createDb() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite
    .prepare(
      `INSERT INTO users (id, tenant_id, email, password_hash, name, active)
       VALUES (1, 't1', 'dono@negocio.test', 'hash', 'Dono', 1)`,
    )
    .run();
  db.sqlite
    .prepare(
      `INSERT INTO tenants (id, name, owner_user_id, active)
       VALUES ('t1', 'Estúdio Aurora', 1, 1)`,
    )
    .run();
  db.sqlite
    .prepare(
      `INSERT INTO agenda_attendance (tenant_id, schedule_mode, agenda_ready_at)
       VALUES ('t1', 'pazo', '2026-01-01T00:00:00Z')`,
    )
    .run();
  db.sqlite
    .prepare(
      `INSERT INTO channel_accounts (id, tenant_id, channel, external_account_id, status, health_status)
       VALUES (1, 't1', 'whatsapp', 'phone-1', 'connected', 'connected')`,
    )
    .run();
  return db;
}

test('Gatilhos de agenda_schedules e business_people invalidam agenda_ready_at em inclusão, alteração e remoção', () => {
  const db = createDb();
  const ready = () =>
    (
      db.sqlite
        .prepare("SELECT agenda_ready_at FROM agenda_attendance WHERE tenant_id='t1'")
        .get() as {
        agenda_ready_at: string | null;
      }
    ).agenda_ready_at;

  assert.equal(ready(), '2026-01-01T00:00:00Z');
  const personId = Number(
    db.sqlite.prepare("INSERT INTO business_people (tenant_id, name) VALUES ('t1', 'Ana')").run()
      .lastInsertRowid,
  );
  db.sqlite
    .prepare("INSERT INTO agenda_schedules (person_id, tenant_id) VALUES (?, 't1')")
    .run(personId);
  assert.equal(ready(), null);

  db.sqlite.exec(
    "UPDATE agenda_attendance SET agenda_ready_at='2026-01-02T00:00:00Z' WHERE tenant_id='t1'",
  );
  db.sqlite
    .prepare("UPDATE agenda_schedules SET start_hour='09:00' WHERE person_id=?")
    .run(personId);
  assert.equal(ready(), null);

  db.sqlite.exec(
    "UPDATE agenda_attendance SET agenda_ready_at='2026-01-02T12:00:00Z' WHERE tenant_id='t1'",
  );
  db.sqlite.prepare('UPDATE business_people SET active=0 WHERE id=?').run(personId);
  assert.equal(ready(), null);

  db.sqlite.exec(
    "UPDATE agenda_attendance SET agenda_ready_at='2026-01-03T00:00:00Z' WHERE tenant_id='t1'",
  );
  db.sqlite.prepare('DELETE FROM business_people WHERE id=?').run(personId);
  assert.equal(ready(), null);
});

test('Gatilho crm_record_outbound atualiza last_outbound_at para IA e ignora envio manual human_*', () => {
  const db = createDb();
  db.sqlite
    .prepare(
      `INSERT INTO conversations (id, tenant_id, channel, channel_account_id, external_contact_id)
       VALUES ('c1', 't1', 'whatsapp', 1, '5511999990000')`,
    )
    .run();

  db.sqlite
    .prepare(
      `INSERT INTO messages (tenant_id, channel, channel_account_id, conversation_id, external_contact_id, direction, external_message_id, body, created_at)
       VALUES ('t1', 'whatsapp', 1, 'c1', '5511999990000', 'out', 'human_1', 'Oi manual', '2026-05-01 10:00:00')`,
    )
    .run();
  const afterHuman = db.sqlite
    .prepare("SELECT last_outbound_at FROM conversations WHERE id='c1'")
    .get() as { last_outbound_at: string | null };
  assert.equal(afterHuman.last_outbound_at, null);

  db.sqlite
    .prepare(
      `INSERT INTO messages (tenant_id, channel, channel_account_id, conversation_id, external_contact_id, direction, external_message_id, body, created_at)
       VALUES ('t1', 'whatsapp', 1, 'c1', '5511999990000', 'out', 'wamid.ai.1', 'Oi IA', '2026-05-01 10:05:00')`,
    )
    .run();
  const afterAi = db.sqlite
    .prepare("SELECT last_outbound_at FROM conversations WHERE id='c1'")
    .get() as { last_outbound_at: string | null };
  assert.equal(afterAi.last_outbound_at, '2026-05-01 10:05:00');
});

test('Gatilho whatsapp_health_alert enfileira alerta ao dono na transição para disconnected com erro', () => {
  const db = createDb();
  db.sqlite
    .prepare(
      `UPDATE channel_accounts SET health_status='disconnected', health_error='token_expired',
         health_updated_at='2026-05-01T12:00:00Z' WHERE id=1`,
    )
    .run();
  const alerts = db.sqlite
    .prepare(
      "SELECT recipient, workspace_name, kind FROM whatsapp_health_alerts WHERE tenant_id='t1'",
    )
    .all() as Array<{ recipient: string; workspace_name: string; kind: string }>;
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0]?.recipient, 'dono@negocio.test');
  assert.equal(alerts[0]?.workspace_name, 'Estúdio Aurora');
});

test('Excluir webhook falha entregas pendentes daquele destino com DESTINATION_REMOVED', async () => {
  const db = createDb();
  db.sqlite
    .prepare(
      `INSERT INTO workspace_webhooks (id, tenant_id, name, url, events_json, active)
       VALUES ('hook-a', 't1', 'A', 'https://a.test/hook', '["lead.created"]', 1),
              ('hook-b', 't1', 'B', 'https://b.test/hook', '["lead.created"]', 1)`,
    )
    .run();
  db.sqlite
    .prepare(
      `INSERT INTO integration_deliveries (id, tenant_id, kind, target_id, event_name, event_id, payload_json, status)
       VALUES ('del-a', 't1', 'webhook', 'hook-a', 'lead.created', 'evt-1', '{}', 'pending'),
              ('del-b', 't1', 'webhook', 'hook-b', 'lead.created', 'evt-2', '{}', 'pending')`,
    )
    .run();

  await deleteWorkspaceWebhook(db as unknown as D1Database, 't1', 'hook-a');

  const delA = db.sqlite
    .prepare(
      "SELECT status, error_code, lease_token, lease_until FROM integration_deliveries WHERE id='del-a'",
    )
    .get();
  const delB = db.sqlite
    .prepare("SELECT status, error_code FROM integration_deliveries WHERE id='del-b'")
    .get();
  assert.deepEqual(
    { ...(delA as Record<string, unknown>) },
    {
      status: 'failed',
      error_code: 'DESTINATION_REMOVED',
      lease_token: null,
      lease_until: 0,
    },
  );
  assert.deepEqual(
    { ...(delB as Record<string, unknown>) },
    { status: 'pending', error_code: null },
  );
});
