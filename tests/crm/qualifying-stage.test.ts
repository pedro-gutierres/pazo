import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { ensureConversation } from '../../src/channels';
import { MockD1Database } from '../helpers/d1-mock';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

async function setup(modules = { crm: true }) {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite
    .prepare(`INSERT INTO tenants(id,name,preset_id) VALUES('t','Studio','agenda_services')`)
    .run();
  if (modules.crm) {
    db.sqlite.prepare(`INSERT INTO business_addons(tenant_id,addon) VALUES('t','crm')`).run();
  }
  connectWhatsAppFixture(db.sqlite, 't', { phone: '100200300' });
  const d1 = db as unknown as D1Database;
  let question = 0;
  const answer = (conversationId: string) => {
    const message = db.sqlite
      .prepare(
        `INSERT INTO messages(tenant_id,channel,conversation_id,direction,body) VALUES('t','whatsapp',?,'in','Quero para este mês')`,
      )
      .run(conversationId).lastInsertRowid;
    db.sqlite
      .prepare(`INSERT INTO attendance_qualification_evidence(tenant_id,conversation_id,rule_id,rule_version,question_id,message_id,excerpt)
        VALUES('t',?,'r','1',?,?,'este mês')`)
      .run(conversationId, ++question, message);
  };
  const stage = (conversationId: string) =>
    (
      db.sqlite
        .prepare('SELECT stage_id FROM crm_effective_stages WHERE conversation_id=?')
        .get(conversationId) as { stage_id: string }
    ).stage_id;
  const slug = (slugName: string) =>
    (
      db.sqlite
        .prepare('SELECT id FROM crm_stages WHERE tenant_id=? AND slug=?')
        .get('t', slugName) as { id: string }
    ).id;
  const conversation = async (contact: string) =>
    (await ensureConversation(d1, 't', 'whatsapp', '100200300', contact)).id;
  return { db, answer, stage, slug, conversation };
}

test('Primeira resposta de qualificação leva o lead de Novo para Qualificando', async () => {
  const s = await setup();
  const id = await s.conversation('5511900000001');
  assert.equal(s.stage(id), s.slug('new'));
  s.answer(id);
  assert.equal(s.stage(id), s.slug('qualifying'));
  s.answer(id);
  assert.equal(s.stage(id), s.slug('qualifying'));
});

test('Qualificação não puxa de volta um lead que já avançou, nem age sem a etapa ou sem o Funil', async () => {
  const s = await setup();
  const ahead = await s.conversation('5511900000002');
  s.db.sqlite
    .prepare('UPDATE conversations SET crm_stage_id=? WHERE id=?')
    .run(s.slug('booked'), ahead);
  s.answer(ahead);
  assert.equal(s.stage(ahead), s.slug('booked'));

  s.db.sqlite.prepare('UPDATE crm_stages SET is_system_qualifying=0').run();
  const unmarked = await s.conversation('5511900000003');
  s.answer(unmarked);
  assert.equal(s.stage(unmarked), s.slug('new'));

  const off = await setup({ crm: false });
  const id = await off.conversation('5511900000004');
  off.answer(id);
  assert.equal(
    off.db.sqlite.prepare('SELECT crm_stage_id FROM conversations WHERE id=?').get(id)!
      .crm_stage_id,
    null,
  );
});
