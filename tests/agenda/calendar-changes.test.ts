import assert from 'node:assert/strict';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { MockD1Database } from '../helpers/d1-mock';
import { seedPersonWithSchedule } from '../helpers/people-fixtures';

// O gatilho da agenda anota cada agendamento que muda, só nos negócios ligados ao Google.
function setup(t: TestContext, connection: 'none' | 'connected' | 'disconnected') {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite.prepare(`INSERT INTO tenants(id,name) VALUES('t','Studio')`).run();
  const person = seedPersonWithSchedule(db.sqlite, 't', { name: 'Bruno' });
  if (connection !== 'none')
    db.sqlite
      .prepare(
        `INSERT INTO integration_connections(tenant_id,provider,person_id,external_account_id,status,
          created_at,updated_at) VALUES('t','google_calendar',?,'bruno@gmail.com',?,1,1)`,
      )
      .run(person, connection);
  const insert = () =>
    Number(
      db.sqlite
        .prepare(
          `INSERT INTO appointments(tenant_id,contact_name,service_name,scheduled_at,ends_at,duration,
            professional_id,professional_name) VALUES('t','Ana','Corte','2030-01-07 09:00',
            '2030-01-07 09:30','30 min',?,'Bruno')`,
        )
        .run(person).lastInsertRowid,
    );
  const changes = () =>
    db.sqlite
      .prepare('SELECT tenant_id,appointment_id FROM agenda_calendar_changes ORDER BY id')
      .all()
      .map((row) => ({ ...row })) as Array<{ tenant_id: string; appointment_id: number }>;
  const clear = () => db.sqlite.prepare('DELETE FROM agenda_calendar_changes').run();
  return { db, insert, changes, clear };
}

test('sem ligação com o Google, nada é anotado', (t) => {
  const { insert, changes } = setup(t, 'none');
  insert();
  assert.deepEqual(changes(), []);
});

test('ligação desligada não anota', (t) => {
  const { insert, changes } = setup(t, 'disconnected');
  insert();
  assert.deepEqual(changes(), []);
});

test('com ligação, criar, mudar o que aparece no Google e apagar anotam', (t) => {
  const { db, insert, changes, clear } = setup(t, 'connected');
  const id = insert();
  assert.deepEqual(changes(), [{ tenant_id: 't', appointment_id: id }]);
  for (const sql of [
    `UPDATE appointments SET scheduled_at='2030-01-07 10:00',ends_at='2030-01-07 10:30' WHERE id=?`,
    `UPDATE appointments SET status='canceled' WHERE id=?`,
    `UPDATE appointments SET service_name='Barba' WHERE id=?`,
    `UPDATE appointments SET contact_name='Ana Paula' WHERE id=?`,
    `UPDATE appointments SET duration='45 min' WHERE id=?`,
    `DELETE FROM appointments WHERE id=?`,
  ]) {
    clear();
    db.sqlite.prepare(sql).run(id);
    assert.deepEqual(changes(), [{ tenant_id: 't', appointment_id: id }], sql);
  }
});

test('mudança que não aparece no Google não anota', (t) => {
  const { db, insert, changes, clear } = setup(t, 'connected');
  const id = insert();
  clear();
  db.sqlite
    .prepare(`UPDATE appointments SET confirmed_at='2030-01-06 10:00',notes='oi' WHERE id=?`)
    .run(id);
  assert.deepEqual(changes(), []);
});
