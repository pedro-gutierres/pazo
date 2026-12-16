import assert from 'node:assert/strict';
import test from 'node:test';
import { updateAppointmentDetails, updateAppointmentStatus } from '../../src/agenda';
import { finishReply } from '../../src/channels';
import { extractJobs } from '../../src/channels';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';
import { seedPersonWithSchedule } from '../helpers/people-fixtures';
import { roleSession } from '../helpers/session-fixtures';
import { addHook, inbound, phone, phoneId, rules, setup } from '../helpers/tracking-fixtures';

test('extracts referral fields and timestamp while preserving the click exactly', () => {
  const referral = {
    ctwa_clid: ' ClicK-_0 ',
    source_id: '1234',
    source_type: 'ad',
    headline: 'Campanha',
    source_url: 'https://fb.me/ad',
    body: 'Oferta',
    media_type: 'image',
  };
  const [job] = extractJobs({
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: phoneId },
              messages: [
                {
                  id: 'wamid',
                  from: phone,
                  type: 'text',
                  text: { body: 'Oi' },
                  timestamp: '1800000000',
                  referral,
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.deepEqual(job.referral, referral);
  assert.equal(job.timestamp, 1800000000);
});

test('captures only the first text, suppresses leads from existing and cleared chats, and deduplicates referrals', async () => {
  const { db, env } = setup();
  db.sqlite.exec(`INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id)
    SELECT 'old','a','whatsapp',account_id,'${phone}' FROM whatsapp_accounts WHERE tenant_id='a'`);
  addHook(db);
  db.sqlite
    .prepare("UPDATE workspace_tracking_configs SET text_rules_json=? WHERE tenant_id='a'")
    .run(JSON.stringify(rules));
  await inbound(env, 'old-new', { text: 'Código 42' });
  assert.equal(
    db.sqlite.prepare("SELECT attribution_source FROM conversations WHERE id='old'").get()
      ?.attribution_source,
    null,
  );
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM integration_deliveries').get()?.n, 0);
  const existingReferral = { ctwa_clid: 'ctwa-original', source_id: '111', headline: 'Original' };
  await Promise.all([
    inbound(env, 'old-ref', { referral: existingReferral }),
    inbound(env, 'old-ref', { referral: existingReferral }),
  ]);
  await inbound(env, 'old-ref-duplicate-click', { referral: existingReferral });
  await inbound(env, 'old-ref-without-click', { referral: { source_id: '222' } });
  assert.equal(
    db.sqlite
      .prepare("SELECT count(*) AS n FROM conversation_attributions WHERE conversation_id='old'")
      .get()?.n,
    2,
  );
  const attribution = db.sqlite
    .prepare("SELECT ctwa_clid,ad_source_id,ad_headline FROM conversations WHERE id='old'")
    .get();
  assert.deepEqual(
    { ...attribution },
    { ctwa_clid: 'ctwa-original', ad_source_id: '111', ad_headline: 'Original' },
  );

  const other = { from: '5511999887777' };
  const id = await inbound(env, 'audio', { ...other, type: 'audio', text: null });
  assert.equal(
    db.sqlite.prepare('SELECT attribution_source FROM conversations WHERE id=?').get(id)
      ?.attribution_source,
    'organic',
  );
  await inbound(env, 'first-text', { ...other, text: 'Aqui vai o código 42' });
  const rule = db.sqlite
    .prepare(
      'SELECT source_label,campaign_label FROM conversation_attributions WHERE conversation_id=?',
    )
    .get(id);
  assert.deepEqual({ ...rule }, { source_label: 'Pesquisa', campaign_label: 'Busca de maio' });
  await inbound(env, 'next-text', { ...other, text: 'Código 42 novamente' });
  assert.equal(
    db.sqlite
      .prepare('SELECT count(*) AS n FROM conversation_attributions WHERE conversation_id=?')
      .get(id)?.n,
    1,
  );
  assert.equal(
    db.sqlite
      .prepare("SELECT count(*) AS n FROM integration_deliveries WHERE event_name='lead.created'")
      .get()?.n,
    2,
  );

  db.sqlite.exec(`DELETE FROM business_addons WHERE tenant_id='a' AND addon='tracking'`);
  const disabled = { from: '5511999887778' };
  const disabledId = await inbound(env, 'disabled', { ...disabled, text: 'código 42' });
  db.sqlite.exec(`INSERT OR IGNORE INTO business_addons(tenant_id,addon) VALUES('a','tracking')`);
  await inbound(env, 'after-enable', { ...disabled, text: 'código 42' });
  assert.equal(
    db.sqlite.prepare('SELECT attribution_source FROM conversations WHERE id=?').get(disabledId)
      ?.attribution_source,
    null,
  );
  assert.equal(
    db.sqlite
      .prepare('SELECT count(*) AS n FROM integration_deliveries WHERE conversation_id=?')
      .get(disabledId)?.n,
    0,
  );
});

test('records only a successful handoff and the first appointment confirmation', async () => {
  const { db, env } = setup();
  addHook(db);
  const owner = await roleSession(db, env, 'owner');
  const id = await inbound(env, 'handoff');
  const triggerMessageId = Number(db.sqlite.prepare('SELECT id FROM messages').get()?.id);
  const job = {
    channel: 'whatsapp' as const,
    kind: 'reply' as const,
    conversationId: id,
    tenantId: 'a',
    phoneNumberId: phoneId,
    from: phone,
    triggerMessageId,
  };
  db.sqlite
    .prepare(`INSERT INTO channel_reply_runs(conversation_id,trigger_message_id,reply_epoch,lease_token,lease_until,updated_at)
    VALUES(?,?,0,'one',?,?)`)
    .run(id, triggerMessageId, Date.now() + 60_000, Date.now());
  const run = {
    reply_epoch: 0,
    lease_token: 'wrong',
    delivery_json: null,
    confirmed_parts: 0,
    sending_part: null,
  };
  await finishReply(env.DB, job, run, { throughTrigger: true, handoff: 'Transferir' });
  assert.equal(
    db.sqlite
      .prepare("SELECT count(*) AS n FROM integration_deliveries WHERE event_name='ai.handoff'")
      .get()?.n,
    0,
  );
  await finishReply(
    env.DB,
    job,
    { ...run, lease_token: 'one' },
    { throughTrigger: true, handoff: 'Transferir' },
  );
  assert.equal(
    db.sqlite
      .prepare("SELECT count(*) AS n FROM integration_deliveries WHERE event_name='ai.handoff'")
      .get()?.n,
    1,
  );

  const professional = {
    lastInsertRowid: seedPersonWithSchedule(db.sqlite, 'a', {
      name: 'Equipe',
      workingDays: '[0,1,2,3,4,5,6]',
      startHour: '08:00',
      endHour: '18:00',
    }),
  };
  seedCatalogFixture(db.sqlite, 'a', [
    {
      id: 'consulta',
      kind: 'service',
      modality: 'presencial',
      name: 'Consulta',
      duration: '30 min',
    },
  ]);
  const booked = await owner('/api/appointments', 'POST', {
    conversationId: id,
    contactName: 'Contato',
    serviceId: 'consulta',
    scheduledAt: '2031-01-06 09:00',
    status: 'scheduled',
    professionalId: Number(professional.lastInsertRowid),
  });
  assert.equal(booked.status, 200);
  const { id: appointmentId } = (await booked.json()) as any;
  assert.equal(
    db.sqlite
      .prepare('SELECT origin_conversation_id FROM appointments WHERE id=?')
      .get(appointmentId)?.origin_conversation_id,
    id,
  );
  await Promise.all([
    updateAppointmentStatus(env.DB, 'a', appointmentId, 'confirmed', 'ai'),
    updateAppointmentDetails(env.DB, 'a', appointmentId, {
      status: 'confirmed',
      notes: 'Salva após confirmar',
    }),
  ]);
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT count(*) AS n FROM integration_deliveries WHERE event_name='appointment.created'",
      )
      .get()?.n,
    1,
  );
  assert.equal(
    db.sqlite
      .prepare(
        "SELECT count(*) AS n FROM integration_deliveries WHERE event_name='appointment.confirmed'",
      )
      .get()?.n,
    1,
  );
  const appointment = db.sqlite
    .prepare('SELECT confirmed_by,notes FROM appointments WHERE id=?')
    .get(appointmentId);
  assert.deepEqual({ ...appointment }, { confirmed_by: 'ai', notes: 'Salva após confirmar' });
});
