import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { encryptTenantTokenForEnv } from '../../src/account/auth';
import { confirmUpcomingAppointmentForContact } from '../../src/agenda/appointment-updates-repo';
import { runDayBeforeConfirmations } from '../../src/agenda/confirmations';
import { recordReturnConsent, runDueReturns, runReturnCheckins } from '../../src/agenda/returns';
import type { Env } from '../../src/shared/types';
import { seedBusiness, testDb } from '../helpers/fixtures';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { ensureConversation } from '../helpers/conversation-fixtures';

// Troca de WhatsApp: o que já estava marcado pelo número antigo segue pelo novo, se ele for o único.

const TENANT = 'sorriso';
const OLD = '551199004455';
const NEW = '551199007788';
const PHONE = '5511988887777';
const NOW = new Date('2026-12-12T13:30:00Z');
const DUE = new Date('2027-06-09T13:30:00Z');
const always = async () => true;
const tomorrow = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(
    new Date(Date.now() + 24 * 60 * 60 * 1000),
  );

/** Negócio com o número antigo conectado, uma conversa nele e o registro do que sai pela Meta. */
async function clinic(t: TestContext) {
  const db = testDb(t);
  const env = {
    DB: db as unknown as D1Database,
    AUTH_SECRET: 'auth-for-number-tests-32-characters',
    TOKEN_ENCRYPTION_KEY: 'token-key-for-number-tests-32-ch',
    GRAPH_VERSION: 'v26.0',
  } as Env;
  const sql = db.sqlite;
  seedBusiness(sql, { id: TENANT, name: 'Sorriso Claro' });
  const connect = async (phone: string, waba: string) =>
    connectWhatsAppFixture(sql, TENANT, {
      phone,
      waba,
      diagnosedAt: new Date().toISOString(),
      token: await encryptTenantTokenForEnv(`token-${phone}`, env),
    });
  const oldAccount = await connect(OLD, 'waba-old');
  const professional = Number(
    sql.prepare("INSERT INTO business_people(tenant_id,name) VALUES(?,'Dra. Ana')").run(TENANT)
      .lastInsertRowid,
  );
  sql.exec(`INSERT INTO catalog_items(id,tenant_id,vertical,kind,name,available,price_cents,currency,price_type)
      VALUES('limpeza','${TENANT}','agenda','service','Limpeza',1,15000,'BRL','fixed');
    INSERT INTO agenda_service_details(tenant_id,item_id,duration,return_after_days)
      VALUES('${TENANT}','limpeza','45 min',180);`);
  const conv = await ensureConversation(env.DB, TENANT, 'whatsapp', OLD, PHONE, 'Marina');
  const appointment = (scheduledAt: string, status: string, origin: 'conversa' | 'manual') =>
    Number(
      sql
        .prepare(`INSERT INTO appointments(tenant_id,contact_phone,contact_name,contact_id,service_name,
          service_id,scheduled_at,ends_at,status,professional_id,origin_channel,origin_conversation_id,
          manual_channel_account_id) VALUES(?,?,'Marina',?,'Limpeza','limpeza',?,?,?,?,'whatsapp',?,?)`)
        .run(
          TENANT,
          PHONE,
          conv.contact_id,
          scheduledAt,
          scheduledAt.slice(0, 14) + '30',
          status,
          professional,
          origin === 'conversa' ? conv.id : null,
          origin === 'manual' ? oldAccount : null,
        ).lastInsertRowid,
    );
  const sent: Array<{ from: string; to: string }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.pathname.endsWith('/message_templates'))
      return Response.json({
        data: [{ name: url.searchParams.get('name'), status: 'APPROVED', language: 'pt_BR' }],
      });
    const body = JSON.parse(String(init?.body ?? '{}'));
    sent.push({ from: url.pathname.split('/').at(-2)!, to: body.to ?? body.recipient });
    return Response.json({ messages: [{ id: `wamid.${crypto.randomUUID()}` }] });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const disconnect = (id: number) =>
    sql.prepare("UPDATE channel_accounts SET status='disconnected' WHERE id=?").run(id);
  const status = (id: number) =>
    sql.prepare('SELECT status FROM appointments WHERE id=?').get(id)?.status;
  const returnStatus = (id: number) =>
    sql.prepare('SELECT status FROM agenda_returns WHERE appointment_id=?').get(id)?.status;
  return {
    env,
    sql,
    conv,
    connect,
    disconnect,
    oldAccount,
    appointment,
    sent,
    status,
    returnStatus,
  };
}

for (const origin of ['conversa', 'manual'] as const)
  test(`confirmação de véspera sai pelo número novo e o SIM vale (${origin})`, async (t) => {
    const c = await clinic(t);
    const id = c.appointment(`${tomorrow()} 10:00`, 'scheduled', origin);
    // O identificador do cliente na Meta vale só para a conta antiga: no número novo, vai o telefone.
    c.sql.prepare("UPDATE contacts SET whatsapp_bsuid='BR.antigo'").run();
    c.disconnect(c.oldAccount);
    await runDayBeforeConfirmations(c.env, always, TENANT);
    assert.equal(c.sent.length, 0, 'Sem número conectado, nada sai.');

    await c.connect(NEW, 'waba-new');
    await runDayBeforeConfirmations(c.env, always, TENANT);
    await runDayBeforeConfirmations(c.env, always, TENANT);
    assert.deepEqual(c.sent, [{ from: NEW, to: PHONE }]);
    assert.equal(
      await confirmUpcomingAppointmentForContact(c.env.DB, TENANT, PHONE, NEW),
      true,
      'O SIM no número novo confirma o horário.',
    );
    assert.equal(c.status(id), 'confirmed');
    const kept = c.sql.prepare('SELECT origin_conversation_id AS c FROM appointments').get();
    assert.equal(kept?.c, origin === 'conversa' ? c.conv.id : null, 'A origem não muda.');
  });

test('com o número antigo ainda conectado, ou dois novos, nada muda de número', async (t) => {
  const c = await clinic(t);
  const id = c.appointment(`${tomorrow()} 10:00`, 'scheduled', 'conversa');
  const second = await c.connect(NEW, 'waba-new');
  assert.equal(await confirmUpcomingAppointmentForContact(c.env.DB, TENANT, PHONE, NEW), false);
  await runDayBeforeConfirmations(c.env, always, TENANT);
  assert.deepEqual(
    c.sent.map((message) => message.from),
    [OLD],
  );

  c.sql.prepare('UPDATE appointments SET confirmation_claim=NULL WHERE id=?').run(id);
  c.disconnect(c.oldAccount);
  await c.connect('551199009999', 'waba-third');
  await runDayBeforeConfirmations(c.env, always, TENANT);
  assert.equal(c.sent.length, 1, 'Com dois números novos, o Pazo não adivinha.');
  assert.equal(await confirmUpcomingAppointmentForContact(c.env.DB, TENANT, PHONE, NEW), false);
  assert.ok(second);
});

for (const origin of ['conversa', 'manual'] as const)
  test(`retorno continua pelo número novo depois do sim no antigo (${origin})`, async (t) => {
    const c = await clinic(t);
    const id = c.appointment('2026-12-11 09:00', 'completed', origin);
    await runReturnCheckins(c.env, NOW, always);
    await recordReturnConsent(c.env.DB, TENANT, c.conv.id, true);
    c.disconnect(c.oldAccount);
    await c.connect(NEW, 'waba-new');
    assert.equal((await runDueReturns(c.env, DUE, always)).sent, 1);
    assert.deepEqual(
      c.sent.map((message) => message.from),
      [OLD, NEW],
    );
    assert.equal(c.returnStatus(id), 'reminded');
  });

test('duas trocas seguidas: o retorno aceito no segundo número sai pelo terceiro', async (t) => {
  const c = await clinic(t);
  const id = c.appointment('2026-12-11 09:00', 'completed', 'conversa');
  c.disconnect(c.oldAccount);
  const second = await c.connect(NEW, 'waba-new');
  await runReturnCheckins(c.env, NOW, always);
  const asked = c.sql
    .prepare('SELECT conversation_id AS id FROM agenda_returns WHERE appointment_id=?')
    .get(id)?.id;
  await recordReturnConsent(c.env.DB, TENANT, String(asked), true);
  c.disconnect(second);
  await c.connect('551199009999', 'waba-third');
  await runDueReturns(c.env, DUE, always);
  assert.deepEqual(
    c.sent.map((message) => message.from),
    [NEW, '551199009999'],
  );
  assert.equal(c.returnStatus(id), 'reminded');
});

test('quem pediu para não receber mensagens, em qualquer um dos números, não recebe', async (t) => {
  for (const origin of ['conversa', 'manual'] as const)
    for (const where of [OLD, NEW])
      for (const stage of ['como foi', 'retorno'] as const)
        await t.test(`${origin}, ${stage}, ${where === OLD ? 'antigo' : 'novo'}`, async (s) => {
          const c = await clinic(s);
          const id = c.appointment('2026-12-11 09:00', 'completed', origin);
          if (stage === 'retorno') {
            await runReturnCheckins(c.env, NOW, always);
            await recordReturnConsent(c.env.DB, TENANT, c.conv.id, true);
          }
          c.disconnect(c.oldAccount);
          await c.connect(NEW, 'waba-new');
          const other = await ensureConversation(c.env.DB, TENANT, 'whatsapp', NEW, PHONE);
          c.sql
            .prepare('UPDATE conversations SET followup_opt_out=1 WHERE id=?')
            .run(where === OLD ? c.conv.id : other.id);
          const before = c.sent.length;
          if (stage === 'retorno') await runDueReturns(c.env, DUE, always);
          else await runReturnCheckins(c.env, NOW, always);
          assert.equal(c.sent.length, before);
          assert.equal(c.returnStatus(id), 'canceled');
        });
});
