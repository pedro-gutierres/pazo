import { createAppointment } from '../../src/agenda/appointments-repo';
import assert from 'node:assert/strict';
import test from 'node:test';
import { encryptTenantTokenForEnv } from '../../src/account/auth';
import { confirmUpcomingAppointmentForContact } from '../../src/agenda/appointment-updates-repo';
import { runDayBeforeConfirmations } from '../../src/agenda/confirmations';
import { recordReturnConsent, runDueReturns, runReturnCheckins } from '../../src/agenda/returns';
import { isReturnsHour } from '../../src/app/runtime/scheduler';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { loadWorkspaceHome } from '../../src/app/workspace/workspace-home';
import { buildSystemPromptParts } from '../../src/attendance/prompt';
import { buildAttendanceTools } from '../../src/attendance/engine/tools';
import { PAZO_TEMPLATES } from '../../src/channels';
import { openReturnCheckin } from '../../src/agenda/returns-repo';
import type { Env } from '../../src/shared/types';
import { businessAttendanceId } from '../../src/shared/vertical-contract';
import type { MockD1Database } from '../helpers/d1-mock';
import { aiAnswered } from '../helpers/usage-fixtures';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { seedBusiness, testDb } from '../helpers/fixtures';
import { ensureConversation } from '../helpers/conversation-fixtures';

// Retorno por serviço: "como foi?" no dia seguinte (modelo), consentimento na conversa e o aviso
// de retorno no prazo. Tudo fora da janela de 24h vai por modelo.

const TENANT = 'sorriso';
const DAY = 24 * 60 * 60 * 1000;
// 12/12/2026, 10h30 em Brasília.
const NOW = new Date('2026-12-12T13:30:00Z');
const always = async () => true;

async function clinic() {
  const db = testDb();
  const env = {
    DB: db as unknown as D1Database,
    AUTH_SECRET: 'auth-for-return-tests-32-characters',
    TOKEN_ENCRYPTION_KEY: 'token-key-for-return-tests-32-ch',
    GRAPH_VERSION: 'v26.0',
  } as Env;
  seedBusiness(db.sqlite, {
    id: TENANT,
    name: 'Sorriso Claro',
    preset: 'agenda_services',
    niche: 'dentist',
    owner: { email: 'ana@sorriso.test', name: 'Ana' },
  });
  connectWhatsAppFixture(db.sqlite, TENANT, {
    phone: '551199004455',
    waba: 'waba-1',
    diagnosedAt: new Date().toISOString(),
    token: await encryptTenantTokenForEnv('dev-token', env),
  });
  const professional = Number(
    db.sqlite
      .prepare(`INSERT INTO business_people(tenant_id,name) VALUES(?,'Dra. Ana')`)
      .run(TENANT).lastInsertRowid,
  );
  db.sqlite.exec(`
    INSERT INTO catalog_items(id,tenant_id,vertical,kind,name,available,price_cents,currency,price_type)
      VALUES('limpeza','${TENANT}','agenda','service','Limpeza',1,15000,'BRL','fixed'),
            ('clareamento','${TENANT}','agenda','service','Clareamento',1,50000,'BRL','fixed');
    INSERT INTO agenda_service_details(tenant_id,item_id,duration,return_after_days)
      VALUES('${TENANT}','limpeza','45 min',180),('${TENANT}','clareamento','1h',NULL);
  `);
  const conv = await ensureConversation(
    env.DB,
    TENANT,
    'whatsapp',
    '551199004455',
    '5511988887777',
    'Marina',
  );
  const appointment = (
    service: 'limpeza' | 'clareamento',
    scheduledAt: string,
    status: string,
    channel = 'whatsapp',
  ) =>
    Number(
      db.sqlite
        .prepare(
          `INSERT INTO appointments(tenant_id,contact_phone,contact_name,service_name,service_id,
             scheduled_at,status,professional_id,ends_at,origin_conversation_id,origin_channel)
           VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          TENANT,
          '5511988887777',
          'Marina',
          service === 'limpeza' ? 'Limpeza' : 'Clareamento',
          service,
          scheduledAt,
          status,
          professional,
          scheduledAt.slice(0, 14) + '30',
          channel === 'whatsapp' ? conv.id : null,
          channel,
        ).lastInsertRowid,
    );
  return { db, env, conv, appointment, professional };
}

/** Graph da Meta: modelos aprovados e mensagens enviadas. */
function graph(approved = true) {
  const sent: Array<{ type: string; template?: { name: string }; text?: { body: string } }> = [];
  const created: string[] = [];
  const senders: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.pathname.endsWith('/message_templates')) {
      if (init?.method === 'POST') {
        created.push(JSON.parse(String(init.body)).name);
        return Response.json({ id: 'tpl-1' });
      }
      const name = url.searchParams.get('name');
      return Response.json({
        data: approved ? [{ name, status: 'APPROVED', language: 'pt_BR' }] : [],
      });
    }
    senders.push(url.pathname.split('/').at(-2)!);
    sent.push(JSON.parse(String(init?.body ?? '{}')));
    return Response.json({ messages: [{ id: `wamid.${crypto.randomUUID()}` }] });
  }) as typeof fetch;
  return { sent, senders, created, restore: () => (globalThis.fetch = original) };
}

function returnRow(db: MockD1Database, appointmentId: number) {
  return db.sqlite
    .prepare('SELECT status, due_on FROM agenda_returns WHERE appointment_id=?')
    .get(appointmentId) as { status: string; due_on: string } | undefined;
}

test('manda como foi um dia depois do atendimento concluído', async () => {
  const { db, env, appointment } = await clinic();
  const id = appointment('limpeza', '2026-12-11 09:00', 'completed');
  const network = graph();
  try {
    assert.deepEqual(await runReturnCheckins(env, NOW, always), { sent: 1, skipped: 0 });
  } finally {
    network.restore();
  }
  assert.equal(network.sent.length, 1);
  assert.equal(network.sent[0]!.type, 'template');
  assert.equal(network.sent[0]!.template?.name, 'pazo_pos_atendimento');
  assert.equal(returnRow(db, id)?.status, 'checkin_sent');
  // Rodar de novo não repete.
  const again = graph();
  try {
    await runReturnCheckins(env, NOW, always);
  } finally {
    again.restore();
  }
  assert.equal(again.sent.length, 0);
});

test('modelo ainda não aprovado: pede a criação e tenta na próxima rodada', async () => {
  const { db, env, appointment } = await clinic();
  const id = appointment('limpeza', '2026-12-11 09:00', 'completed');
  const network = graph(false);
  try {
    assert.deepEqual(await runReturnCheckins(env, NOW, always), { sent: 0, skipped: 1 });
  } finally {
    network.restore();
  }
  assert.deepEqual(network.created, ['pazo_pos_atendimento']);
  assert.equal(returnRow(db, id), undefined);
});

test('não manda para serviço sem prazo', async () => {
  const { db, env, appointment } = await clinic();
  const id = appointment('clareamento', '2026-12-11 09:00', 'completed');
  const network = graph();
  try {
    await runReturnCheckins(env, NOW, always);
  } finally {
    network.restore();
  }
  assert.equal(network.sent.length, 0);
  assert.equal(returnRow(db, id), undefined);
});

test('não manda para quem veio pelo Instagram', async () => {
  const { db, env, appointment } = await clinic();
  const id = appointment('limpeza', '2026-12-11 09:00', 'completed', 'instagram');
  const network = graph();
  try {
    await runReturnCheckins(env, NOW, always);
  } finally {
    network.restore();
  }
  assert.equal(network.sent.length, 0);
  assert.equal(returnRow(db, id)?.status, 'canceled');
});

test('falta cancela o retorno', async () => {
  const { db, env, appointment } = await clinic();
  const id = appointment('limpeza', '2026-12-11 09:00', 'no_show');
  const network = graph();
  try {
    await runReturnCheckins(env, NOW, always);
  } finally {
    network.restore();
  }
  assert.equal(network.sent.length, 0);
  assert.equal(returnRow(db, id)?.status, 'canceled');
});

test('consentimento grava consented com due_on = concluído + N dias', async () => {
  const { db, env, conv, appointment } = await clinic();
  const id = appointment('limpeza', '2026-12-11 09:00', 'completed');
  const network = graph();
  try {
    await runReturnCheckins(env, NOW, always);
  } finally {
    network.restore();
  }
  await recordReturnConsent(env.DB, TENANT, conv.id, true);
  assert.deepEqual({ ...returnRow(db, id) }, { status: 'consented', due_on: '2027-06-09' });
});

test('no prazo, manda pazo_retorno', async () => {
  const { db, env, conv, appointment } = await clinic();
  const id = appointment('limpeza', '2026-12-11 09:00', 'completed');
  const setup = graph();
  try {
    await runReturnCheckins(env, NOW, always);
  } finally {
    setup.restore();
  }
  await recordReturnConsent(env.DB, TENANT, conv.id, true);
  const later = new Date(Date.parse('2027-06-09T13:30:00Z'));
  const network = graph();
  try {
    assert.deepEqual(await runDueReturns(env, later, always), { sent: 1, canceled: 0 });
  } finally {
    network.restore();
  }
  assert.equal(network.sent[0]!.template?.name, 'pazo_retorno');
  assert.equal(returnRow(db, id)?.status, 'reminded');
  // Antes do prazo, nada sai.
  assert.ok(later.getTime() - NOW.getTime() > 170 * DAY);
});

test('quem já marcou o mesmo serviço não recebe', async () => {
  const { db, env, conv, appointment } = await clinic();
  const id = appointment('limpeza', '2026-12-11 09:00', 'completed');
  const setup = graph();
  try {
    await runReturnCheckins(env, NOW, always);
  } finally {
    setup.restore();
  }
  await recordReturnConsent(env.DB, TENANT, conv.id, true);
  appointment('limpeza', '2027-06-20 09:00', 'scheduled');
  const network = graph();
  try {
    assert.deepEqual(await runDueReturns(env, new Date('2027-06-09T13:30:00Z'), always), {
      sent: 0,
      canceled: 1,
    });
  } finally {
    network.restore();
  }
  assert.equal(network.sent.length, 0);
  assert.equal(returnRow(db, id)?.status, 'canceled');
});

test('confirmação de véspera usa modelo', async () => {
  const { env, appointment } = await clinic();
  const tomorrow = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(
    new Date(Date.now() + DAY),
  );
  appointment('limpeza', `${tomorrow} 14:00`, 'scheduled');
  const network = graph();
  try {
    const result = await runDayBeforeConfirmations(env, always, TENANT);
    assert.equal(result.sent, 1);
  } finally {
    network.restore();
  }
  assert.equal(network.sent[0]!.type, 'template');
  assert.equal(network.sent[0]!.template?.name, 'pazo_confirmacao_vespera');
});

test('reclamação na resposta não registra retorno', () => {
  const { staticPrompt } = buildSystemPromptParts(
    { business_name: 'Sorriso Claro' },
    { returnCheckin: { serviceName: 'Limpeza', days: 180 } },
    'whatsapp',
  );
  assert.match(staticPrompt, /Perguntamos ao cliente como foi Limpeza/);
  assert.doesNotMatch(staticPrompt, /Ontem/);
  assert.doesNotMatch(PAZO_TEMPLATES.pazo_pos_atendimento.body, /ontem/);
  assert.match(staticPrompt, /Se for reclamação, passe para a equipe/);
  const tools = (returnCheckin: boolean) =>
    buildAttendanceTools({
      catalog: [],
      rule: null,
      modules: { agenda: true, crm: false, followup: false, tracking: false, health: true },
      allowCatalogActions: false,
      canBookCatalog: false,
      returnCheckin,
    }).map((tool) => tool.name);
  assert.ok(tools(true).includes('registrar_retorno'));
  assert.ok(!tools(false).includes('registrar_retorno'));
});

test('retornos rodam uma vez por dia, às 10h de Brasília', () => {
  assert.equal(isReturnsHour(Date.parse('2026-12-12T13:00:00Z')), true);
  assert.equal(isReturnsHour(Date.parse('2026-12-12T14:00:00Z')), false);
  assert.equal(isReturnsHour(Date.parse('2026-12-12T10:00:00Z')), false);
});

test('Início conta quem marcou depois do aviso de retorno', async () => {
  const { db, env, conv, appointment } = await clinic();
  const first = appointment('limpeza', '2026-12-11 09:00', 'completed');
  db.sqlite
    .prepare(
      `INSERT INTO agenda_returns(tenant_id,appointment_id,conversation_id,service_id,service_name,
         due_on,status,reminded_at) VALUES(?,?,?,'limpeza','Limpeza','2026-12-12','reminded',
         datetime('now','-1 day'))`,
    )
    .run(TENANT, first, conv.id);
  aiAnswered(db, TENANT, conv.id);
  const booked = async () =>
    (await loadWorkspaceHome(env, (await getTenantById(env.DB, TENANT))!, 1, true)).charts.find(
      (chart) => chart.id === 'returns_booked',
    )?.total;
  assert.equal(await booked(), undefined);
  appointment('limpeza', '2026-12-20 09:00', 'scheduled');
  assert.equal(await booked(), 1);
});

test('lote cheio não deixa ninguém para trás', async () => {
  const { env, appointment } = await clinic();
  appointment('limpeza', '2026-12-11 09:00', 'completed');
  appointment('limpeza', '2026-12-11 10:00', 'completed');
  appointment('limpeza', '2026-12-11 11:00', 'completed');
  const network = graph();
  try {
    assert.deepEqual(await runReturnCheckins(env, NOW, always, 1), { sent: 3, skipped: 0 });
  } finally {
    network.restore();
  }
});

test('quem pediu para não receber mensagens não ganha o como foi', async () => {
  const { db, env, conv, appointment } = await clinic();
  db.sqlite.prepare('UPDATE conversations SET followup_opt_out=1 WHERE id=?').run(conv.id);
  const id = appointment('limpeza', '2026-12-11 09:00', 'completed');
  const network = graph();
  try {
    await runReturnCheckins(env, NOW, always);
  } finally {
    network.restore();
  }
  assert.equal(network.sent.length, 0);
  assert.equal(returnRow(db, id)?.status, 'canceled');
});

test('check-in manual respeita a conversa do mesmo contato e número', async (t) => {
  const { db, env, conv, appointment } = await clinic();
  const sql = db.sqlite;
  t.after(() => sql.close());
  const id = appointment('limpeza', '2026-12-11 09:00', 'completed');
  sql
    .prepare(`UPDATE appointments SET origin_conversation_id=NULL,manual_channel_account_id=
    (SELECT channel_account_id FROM conversations WHERE id=?) WHERE id=?`)
    .run(conv.id, id);
  sql.prepare('UPDATE conversations SET followup_opt_out=1 WHERE id=?').run(conv.id);
  const network = graph();
  t.after(network.restore);
  assert.equal((await runReturnCheckins(env, NOW, always)).sent, 0);
  assert.equal(network.sent.length, 0);
  assert.equal(returnRow(db, id)?.status, 'canceled');
});

test('revogação do consentimento do retorno manual bloqueia o lembrete mesmo após a listagem', async (t) => {
  for (const timing of ['antes da listagem', 'durante o envio']) {
    await t.test(timing, async (scenario) => {
      const { db, env, conv, appointment } = await clinic();
      const sql = db.sqlite;
      scenario.after(() => sql.close());
      const id = appointment('limpeza', '2026-12-11 09:00', 'completed');
      sql
        .prepare(`UPDATE appointments SET origin_conversation_id=NULL,contact_phone='+55 (11) 98888-7777',
        (manual_channel_account_id,contact_id)=(SELECT channel_account_id,contact_id FROM conversations WHERE id=?)
        WHERE id=?`)
        .run(conv.id, id);
      const network = graph();
      scenario.after(network.restore);
      assert.equal((await runReturnCheckins(env, NOW, always)).sent, 1);
      await recordReturnConsent(env.DB, TENANT, conv.id, true);
      assert.equal(returnRow(db, id)?.status, 'consented');

      const revokeConsent = () => {
        sql.prepare('UPDATE conversations SET followup_opt_out=1 WHERE id=?').run(conv.id);
      };
      if (timing === 'antes da listagem') revokeConsent();
      const due = new Date('2027-06-09T13:30:00Z');
      const result = await runDueReturns(env, due, async () => {
        revokeConsent();
        return true;
      });
      assert.equal(result.sent, 0);
      if (timing === 'antes da listagem') assert.equal(result.canceled, 1);
      else assert.equal((await runDueReturns(env, due, always)).canceled, 1);
      assert.equal(network.sent.length, 1);
      assert.equal(returnRow(db, id)?.status, 'canceled');
    });
  }
});

test('como foi sem resposta em 3 dias expira e sai do atendimento', async () => {
  const { db, env, conv, appointment } = await clinic();
  const id = appointment('limpeza', '2026-12-01 09:00', 'completed');
  db.sqlite
    .prepare(
      `INSERT INTO agenda_returns(tenant_id,appointment_id,conversation_id,service_id,service_name,
         due_on,status,checkin_sent_at) VALUES(?,?,?,'limpeza','Limpeza','2027-05-30','checkin_sent',?)`,
    )
    .run(TENANT, id, conv.id, '2026-12-02T13:30:00.000Z');
  const network = graph();
  try {
    await runReturnCheckins(env, NOW, always);
  } finally {
    network.restore();
  }
  assert.equal(returnRow(db, id)?.status, 'canceled');
  assert.equal(await openReturnCheckin(env.DB, TENANT, conv.id), null);
});

test('retorno aceito que não sai em 14 dias expira e não trava a fila', async () => {
  const { db, env, conv, appointment } = await clinic();
  const id = appointment('limpeza', '2026-06-01 09:00', 'completed');
  db.sqlite
    .prepare(
      `INSERT INTO agenda_returns(tenant_id,appointment_id,conversation_id,service_id,service_name,
         due_on,status) VALUES(?,?,?,'limpeza','Limpeza','2026-11-01','consented')`,
    )
    .run(TENANT, id, conv.id);
  const network = graph(false);
  try {
    await runDueReturns(env, NOW, always);
  } finally {
    network.restore();
  }
  assert.equal(returnRow(db, id)?.status, 'canceled');
});

test('modelo recusado pela Meta fica registrado no log', async () => {
  const { env, appointment } = await clinic();
  appointment('limpeza', '2026-12-11 09:00', 'completed');
  const original = globalThis.fetch;
  const warnings: string[] = [];
  const warn = console.warn;
  console.warn = (line: string) => void warnings.push(String(line));
  globalThis.fetch = (async () =>
    Response.json({
      data: [{ name: 'pazo_pos_atendimento', status: 'REJECTED', language: 'pt_BR' }],
    })) as typeof fetch;
  try {
    await runReturnCheckins(env, NOW, always);
  } finally {
    globalThis.fetch = original;
    console.warn = warn;
  }
  assert.ok(warnings.some((line) => line.includes('PAZO_TEMPLATE_NOT_APPROVED')));
});

test('Confirmação concorrente usa a origem ou o número manual e ignora reserva ambígua', async (t) => {
  const { env, db, appointment } = await clinic();
  const sql = db.sqlite;
  t.after(() => sql.close());
  const second = connectWhatsAppFixture(sql, TENANT, {
    phone: '1102',
    waba: 'waba-2',
    token: await encryptTenantTokenForEnv('dev-token-2', env),
  });
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(
    new Date(Date.now() + DAY),
  );
  appointment('limpeza', day + ' 10:00', 'scheduled');
  const manual = appointment('limpeza', day + ' 11:00', 'scheduled');
  const ambiguous = appointment('limpeza', day + ' 12:00', 'scheduled');
  sql
    .prepare(
      'UPDATE appointments SET origin_conversation_id=NULL,manual_channel_account_id=? WHERE id=?',
    )
    .run(second, manual);
  sql.prepare('UPDATE appointments SET origin_conversation_id=NULL WHERE id=?').run(ambiguous);
  const network = graph();
  t.after(network.restore);
  await Promise.all([
    runDayBeforeConfirmations(env, always),
    runDayBeforeConfirmations(env, always, TENANT),
  ]);
  assert.deepEqual(network.senders.sort(), ['1102', '551199004455']);
  assert.equal(
    sql.prepare('SELECT confirmation_claim FROM appointments WHERE id=?').get(ambiguous)
      ?.confirmation_claim,
    null,
  );
  sql.prepare("UPDATE channel_accounts SET status='disconnected' WHERE id=?").run(second);
  sql.prepare('UPDATE appointments SET confirmation_claim=NULL WHERE id=?').run(manual);
  sql.prepare("UPDATE appointments SET status='canceled' WHERE id=?").run(ambiguous);
  await runDayBeforeConfirmations(env, always, TENANT);
  assert.equal(network.sent.length, 3);
  assert.equal(network.senders.at(-1), '551199004455', 'O único número que ficou assume.');
});

test('Retorno concorrente usa a conversa original e aguarda consentimento', async (t) => {
  const { env, db, appointment, conv } = await clinic();
  t.after(() => db.sqlite.close());
  connectWhatsAppFixture(db.sqlite, TENANT, {
    phone: '1102',
    waba: 'waba-1',
    token: await encryptTenantTokenForEnv('other', env),
  });
  appointment('limpeza', '2026-12-11 09:00', 'completed');
  const network = graph();
  t.after(network.restore);
  await Promise.all([runReturnCheckins(env, NOW, always), runReturnCheckins(env, NOW, always)]);
  const due = new Date('2027-06-09T13:30:00Z');
  await runDueReturns(env, NOW, always);
  assert.deepEqual(network.senders, ['551199004455']);
  await recordReturnConsent(env.DB, TENANT, conv.id, true);
  await Promise.all([runDueReturns(env, due, always), runDueReturns(env, due, always)]);
  assert.deepEqual(network.senders, ['551199004455', '551199004455']);
  assert.deepEqual(
    network.sent.map((row) => row.template?.name),
    ['pazo_pos_atendimento', 'pazo_retorno'],
  );
});

test('agenda manual só vincula o número escolhido ou o único conectado com telefone', async (t) => {
  const { db, env, conv, professional } = await clinic();
  const sql = db.sqlite;
  t.after(() => sql.close());
  sql
    .prepare(
      "INSERT INTO agenda_schedules(person_id,tenant_id,working_days) VALUES(?,?,'[0,1,2,3,4,5,6]')",
    )
    .run(professional, TENANT);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(
    new Date(Date.now() + DAY),
  );
  const book = async (hour: string, phone: string | null, account?: number) => {
    const result = await createAppointment(
      env.DB,
      TENANT,
      phone,
      'Ana',
      'Limpeza',
      day + ' ' + hour + ':00',
      'scheduled',
      '',
      '30 min',
      professional,
      null,
      null,
      undefined,
      undefined,
      undefined,
      account,
    );
    assert.ok(result.id, result.message);
    return sql
      .prepare(
        'SELECT id,origin_channel,manual_channel_account_id,origin_conversation_id FROM appointments WHERE id=?',
      )
      .get(result.id)!;
  };
  const linked = await book('08', '5511988887777');
  assert.equal(linked.origin_channel, 'whatsapp');
  assert.equal(linked.origin_conversation_id, conv.id);
  const automatic = await book('09', '5511988887778');
  assert.equal(automatic.origin_channel, 'whatsapp');
  assert.ok(automatic.manual_channel_account_id);
  const second = connectWhatsAppFixture(sql, TENANT, {
    phone: '1102',
    waba: 'waba-2',
    token: await encryptTenantTokenForEnv('dev-token-2', env),
  });
  assert.equal((await book('11', '5511988887780')).origin_channel, null);
  const explicit = await book('10', '+55 (11) 98888-7779', second);
  assert.equal(explicit.origin_channel, 'whatsapp');
  assert.equal(explicit.manual_channel_account_id, second);
  const instagram = Number(
    sql
      .prepare(
        "INSERT INTO channel_accounts(tenant_id,channel,external_account_id) VALUES(?,'instagram','ig-appointment')",
      )
      .run(TENANT).lastInsertRowid,
  );
  const fromInstagram = await book('13', '5511988887777', instagram);
  assert.equal(fromInstagram.origin_channel, 'instagram');
  assert.equal(fromInstagram.manual_channel_account_id, instagram);
  assert.equal(fromInstagram.origin_conversation_id, null);
  const network = graph();
  t.after(network.restore);
  await runDayBeforeConfirmations(env, always, TENANT);
  assert.deepEqual(network.senders.sort(), ['1102', '551199004455', '551199004455']);
  sql.exec(
    "UPDATE appointments SET service_id='limpeza',status='completed',ends_at='2026-12-11 '||substr(ends_at,12),scheduled_at='2026-12-11 '||substr(scheduled_at,12)",
  );
  assert.equal((await runReturnCheckins(env, NOW, always)).sent, 3);
  const returnConversation = sql
    .prepare(`SELECT c.id FROM agenda_returns r JOIN conversations c ON c.id=r.conversation_id
      WHERE r.appointment_id=? AND c.channel_account_id=? AND c.external_contact_id='5511988887779'`)
    .get(Number(explicit.id), second)?.id;
  assert.equal(typeof returnConversation, 'string');
  await recordReturnConsent(env.DB, TENANT, String(returnConversation), true);
  const reminded = await runDueReturns(env, new Date('2027-06-09T13:30:00Z'), always);
  assert.equal(reminded.sent, 1);
  assert.equal(network.senders.at(-1), '1102');
  assert.equal(network.sent.at(-1)?.template?.name, 'pazo_retorno');
  assert.deepEqual(
    sql
      .prepare(
        "SELECT conversation_id FROM messages WHERE channel_account_id=? AND direction='out'",
      )
      .all(second)
      .map((row) => row.conversation_id),
    [returnConversation, returnConversation, returnConversation],
  );
  sql.exec("UPDATE channel_accounts SET status='disconnected'");
  assert.equal((await book('14', '5511988887776')).origin_channel, null);
  sql.prepare("UPDATE channel_accounts SET status='connected' WHERE id=?").run(second);
  const noPhone = await book('15', null);
  assert.equal(noPhone.origin_channel, null);
  assert.equal(noPhone.manual_channel_account_id, null);
  assert.throws(
    () =>
      sql
        .prepare('UPDATE appointments SET manual_channel_account_id=? WHERE id=?')
        .run(second, noPhone.id),
    /CHECK/,
  );
});

test('agenda manual sem número definido usa o único WhatsApp conectado na hora do envio', async (t) => {
  const { db, env, conv, appointment } = await clinic();
  const sql = db.sqlite;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(
    new Date(Date.now() + DAY),
  );
  const unlinked = (scheduledAt: string, status: string) => {
    const id = appointment('limpeza', scheduledAt, status);
    sql
      .prepare('UPDATE appointments SET origin_conversation_id=NULL,origin_channel=NULL WHERE id=?')
      .run(id);
    return id;
  };
  const tomorrow = unlinked(day + ' 10:00', 'scheduled');
  const done = unlinked('2026-12-11 09:00', 'completed');
  const noPhone = unlinked(day + ' 12:00', 'scheduled');
  sql.prepare('UPDATE appointments SET contact_phone=NULL WHERE id=?').run(noPhone);
  const network = graph();
  t.after(network.restore);

  // Com dois números, o Pazo não adivinha por qual falar.
  const second = connectWhatsAppFixture(sql, TENANT, {
    phone: '1102',
    waba: 'waba-2',
    token: await encryptTenantTokenForEnv('dev-token-2', env),
  });
  assert.equal((await runDayBeforeConfirmations(env, always, TENANT)).sent, 0);

  sql.prepare("UPDATE channel_accounts SET status='disconnected' WHERE id=?").run(second);
  assert.equal((await runDayBeforeConfirmations(env, always, TENANT)).sent, 1);
  assert.equal((await runReturnCheckins(env, NOW, always)).sent, 1);
  assert.deepEqual(network.senders, ['551199004455', '551199004455']);
  assert.equal(returnRow(db, done)?.status, 'checkin_sent');
  await runDayBeforeConfirmations(env, always, TENANT);
  assert.equal(network.sent.length, 2, 'A confirmação não se repete.');

  // O "SIM" do cliente encontra o horário que recebeu a pergunta.
  assert.equal(
    await confirmUpcomingAppointmentForContact(env.DB, TENANT, '5511988887777', '551199004455'),
    true,
  );
  const status = (id: number) =>
    sql.prepare('SELECT status FROM appointments WHERE id=?').get(id)?.status;
  assert.equal(status(tomorrow), 'confirmed');
  assert.equal(status(noPhone), 'scheduled');
  await recordReturnConsent(env.DB, TENANT, conv.id, true);
  assert.equal(returnRow(db, done)?.status, 'consented');
});

test('confirmação da IA só aceita a reserva manual vinculada à conta da conversa', async (t) => {
  const { db, env, conv, professional } = await clinic();
  const sql = db.sqlite;
  t.after(() => sql.close());
  const sender = Number(
    sql.prepare('SELECT channel_account_id FROM conversations WHERE id=?').get(conv.id)
      ?.channel_account_id,
  );
  const other = connectWhatsAppFixture(sql, TENANT, { phone: '1102', waba: 'waba-2' });
  sql.prepare('UPDATE channel_accounts SET ai_enabled=1 WHERE id=?').run(sender);
  sql
    .prepare("INSERT INTO agenda_config(tenant_id,agenda_ready_at) VALUES(?,datetime('now'))")
    .run(TENANT);
  sql
    .prepare(
      "INSERT OR IGNORE INTO attendance_profiles(tenant_id,id,name) VALUES(?,'default','Agenda')",
    )
    .run(TENANT);
  sql
    .prepare(
      "INSERT OR REPLACE INTO attendance_bindings(tenant_id,channel_account_id,attendance_id) VALUES(?,?,'default')",
    )
    .run(TENANT, sender);
  sql
    .prepare("INSERT OR REPLACE INTO agenda_attendance(tenant_id,updated_at) VALUES(?,'revision')")
    .run(TENANT);
  sql
    .prepare(
      'UPDATE conversations SET ai_paused=0,last_inbound_msg_id=123,reply_scheduled_for=1 WHERE id=?',
    )
    .run(conv.id);
  sql
    .prepare(`INSERT INTO channel_reply_runs(conversation_id,trigger_message_id,lease_token,reply_epoch,updated_at)
    SELECT id,123,'active',reply_epoch,0 FROM conversations WHERE id=?`)
    .run(conv.id);
  const add =
    sql.prepare(`INSERT INTO appointments(tenant_id,contact_phone,contact_name,professional_id,
    scheduled_at,ends_at,origin_channel,manual_channel_account_id)
    VALUES(?, '5511988887777','Marina',?,date('now','-3 hours','+1 day')||?,date('now','-3 hours','+1 day')||?, ?,?)`);
  add.run(TENANT, professional, ' 08:00', ' 08:30', null, null);
  add.run(TENANT, professional, ' 09:00', ' 09:30', 'whatsapp', other);
  const matching = add.run(
    TENANT,
    professional,
    ' 10:00',
    ' 10:30',
    'whatsapp',
    sender,
  ).lastInsertRowid;
  assert.equal(
    await confirmUpcomingAppointmentForContact(env.DB, TENANT, '5511988887777', '551199004455', {
      key: 'confirm-manual',
      conversationId: conv.id,
      triggerMessageId: 123,
      lease: 'active',
      channel: 'whatsapp',
      ruleId: businessAttendanceId,
      ruleVersion: 'revision',
    }),
    true,
  );
  assert.deepEqual(
    sql
      .prepare("SELECT id FROM appointments WHERE status='confirmed'")
      .all()
      .map((row) => Number(row.id)),
    [Number(matching)],
  );
  assert.equal(
    await confirmUpcomingAppointmentForContact(env.DB, TENANT, '5511988887777', '551199004455'),
    false,
  );
});
