import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { ensureConversation, setChannelAiPaused } from '../../src/channels';
import { resumeUnansweredHandoffs } from '../../src/channels/core/ai-auto-resume';
import { MockD1Database } from '../helpers/d1-mock';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

test('A IA volta 12 h depois de uma transferência sem resposta da equipe, e só nesse caso', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite.prepare(`INSERT INTO tenants(id,name) VALUES('t','Studio')`).run();
  connectWhatsAppFixture(db.sqlite, 't', { phone: '100200300' });
  const d1 = db as unknown as D1Database;
  const now = Date.parse('2026-12-03T20:00:00Z');
  const handoffAt = '2026-12-03T07:00:00.000Z';
  let n = 0;
  const conversation = async (resumeAt: string | null) => {
    const id = (await ensureConversation(d1, 't', 'whatsapp', '100200300', `55119000${++n}`)).id;
    db.sqlite
      .prepare(`UPDATE conversations SET ai_paused=1,handoff_reason='Quer falar com alguém',
        handoff_at=?,ai_resume_at=? WHERE id=?`)
      .run(handoffAt, resumeAt, id);
    return id;
  };
  const outbound = (id: string, status: string, origin = 'live') =>
    db.sqlite
      .prepare(`INSERT INTO messages(tenant_id,channel,conversation_id,direction,body,status,message_origin,created_at)
        VALUES('t','whatsapp',?,'out','Oi','${status}','${origin}','2026-12-03 10:00:00')`)
      .run(id);
  const state = (id: string) => ({
    ...(db.sqlite
      .prepare(
        'SELECT ai_paused,handoff_reason,ai_resume_at,ai_auto_resumed_at FROM conversations WHERE id=?',
      )
      .get(id) as object),
  });

  const unanswered = await conversation('2026-12-03T19:00:00.000Z');
  const notYet = await conversation('2026-12-03T21:00:00.000Z');
  const panelReply = await conversation('2026-12-03T19:00:00.000Z');
  outbound(panelReply, 'human');
  const appReply = await conversation('2026-12-03T19:00:00.000Z');
  outbound(appReply, 'sent', 'business_app');
  const aiOnly = await conversation('2026-12-03T19:00:00.000Z');
  outbound(aiOnly, 'sent');
  const technical = await conversation(null);

  assert.deepEqual(await resumeUnansweredHandoffs(d1, now), { resumed: 2 });
  for (const id of [unanswered, aiOnly])
    assert.deepEqual(state(id), {
      ai_paused: 0,
      handoff_reason: null,
      ai_resume_at: null,
      ai_auto_resumed_at: '2026-12-03T20:00:00.000Z',
    });
  for (const id of [panelReply, appReply])
    assert.deepEqual(state(id), {
      ai_paused: 1,
      handoff_reason: 'Quer falar com alguém',
      ai_resume_at: null,
      ai_auto_resumed_at: null,
    });
  assert.equal((state(notYet) as { ai_paused: number }).ai_paused, 1);
  assert.equal((state(technical) as { ai_paused: number }).ai_paused, 1);

  await setChannelAiPaused(d1, 't', 'whatsapp', unanswered, true);
  assert.deepEqual(state(unanswered), {
    ai_paused: 1,
    handoff_reason: null,
    ai_resume_at: null,
    ai_auto_resumed_at: null,
  });
});
