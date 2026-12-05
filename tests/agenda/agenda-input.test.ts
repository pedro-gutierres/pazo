import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createSessionToken } from '../../src/account/auth';
import worker from '../../src/index';
import { tenantAccessFixture } from '../helpers/tenant-access';

const blocks = '/api/agenda/blocks';
const agendaMode = '/api/onboarding/agenda';

async function agendaFixture(t: TestContext) {
  const { db, env, owner } = await tenantAccessFixture(t);
  const user = db.sqlite
    .prepare('SELECT id, email, name FROM users WHERE tenant_id=?')
    .get(owner.id) as { id: number; email: string; name: string };
  const token = await createSessionToken(
    { userId: user.id, tenantId: owner.id, email: user.email, name: user.name, role: 'user' },
    env.AUTH_SECRET,
  );
  const raw = (method: string, route: string, body: string) =>
    worker.fetch(
      new Request('https://pazo.test' + route, {
        method,
        body,
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: 'auth_session=' + token,
          'Content-Type': 'application/json',
          'X-Workspace-Id': owner.id,
        },
      }),
      env,
    );
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  return { db, owner, raw, totalChanges: () => changes.get()?.total };
}

test('Bloqueios e modo da agenda indicam o campo com tipo inválido sem alterar o banco', async (t) => {
  const { owner, totalChanges } = await agendaFixture(t);
  const before = totalChanges();

  for (const [method, route, body, field] of [
    ['POST', blocks, { professionalId: true, startsAt: '2030-01-07T10:00' }, 'professionalId'],
    ['POST', blocks, { professionalId: 1, startsAt: 20300107 }, 'startsAt'],
    ['POST', blocks, { professionalId: 1, endsAt: ['2030-01-07T11:00'] }, 'endsAt'],
    ['DELETE', blocks, { id: '1' }, 'id'],
    ['DELETE', blocks, { id: 1.5 }, 'id'],
    ['POST', agendaMode, { mode: 1 }, 'mode'],
    [
      'POST',
      agendaMode,
      { mode: 'dedicated', maintenanceAcknowledged: 'sim' },
      'maintenanceAcknowledged',
    ],
  ] as const) {
    const response = await owner.call(method, route, body);
    assert.equal(response.status, 400, `${method} ${route} (${field})`);
    assert.deepEqual(await response.json(), {
      error: `Confira o campo “${field}”.`,
      code: 'INVALID_BODY',
    });
    assert.equal(totalChanges(), before, `${method} ${route} (${field})`);
  }
});

test('Bloqueios e modo da agenda recusam JSON malformado, lista e corpo acima de 32 KiB', async (t) => {
  const { owner, raw, totalChanges } = await agendaFixture(t);
  const before = totalChanges();

  for (const [method, route] of [
    ['POST', blocks],
    ['DELETE', blocks],
    ['POST', agendaMode],
  ] as const) {
    const malformed = await raw(method, route, '{"id":');
    assert.equal(malformed.status, 400, `${method} ${route} malformed`);
    assert.deepEqual(await malformed.json(), {
      error: 'Envie um corpo com JSON válido.',
      code: 'INVALID_JSON',
    });

    const list = await raw(method, route, '[]');
    assert.equal(list.status, 400, `${method} ${route} list`);
    assert.deepEqual(await list.json(), {
      error: 'O corpo da requisição tem formato inválido.',
      code: 'INVALID_BODY',
    });

    const tooLarge = await owner.call(method, route, { extra: 'é'.repeat(16_384) });
    assert.equal(tooLarge.status, 413, `${method} ${route} too large`);
    assert.deepEqual(await tooLarge.json(), {
      error: 'Conteúdo maior que o limite permitido.',
      code: 'BODY_TOO_LARGE',
    });
    assert.equal(totalChanges(), before, `${method} ${route}`);
  }
});

test('Bloqueios e modo da agenda mantêm as regras e aceitam o ID do profissional como texto', async (t) => {
  const { db, owner, totalChanges } = await agendaFixture(t);

  const before = totalChanges();
  for (const [method, route, body, error] of [
    ['DELETE', blocks, {}, 'Bloqueio inválido.'],
    [
      'POST',
      blocks,
      {
        professionalId: owner.professionalId,
        startsAt: '2030-01-07T11:00',
        endsAt: '2030-01-07T10:00',
      },
      'Informe profissional, início e término válidos (horário de Brasília).',
    ],
    ['POST', agendaMode, { mode: 'outro' }, 'Escolha como a agenda será utilizada.'],
    [
      'POST',
      agendaMode,
      { mode: 'external_manual' },
      'Confirme como manterá os horários externos atualizados ou reservados.',
    ],
  ] as const) {
    const response = await owner.call(method, route, body);
    assert.equal(response.status, 400, `${method} ${route}`);
    assert.equal(((await response.json()) as { error: string }).error, error, `${method} ${route}`);
  }
  assert.equal(totalChanges(), before);

  const created = await owner.call('POST', blocks, {
    professionalId: String(owner.professionalId),
    startsAt: '2030-01-07T10:00',
    endsAt: '2030-01-07T11:00',
    extra: 'ignorado',
  });
  assert.equal(created.status, 201);
  const { id } = (await created.json()) as { id: number };
  assert.deepEqual(
    {
      ...db.sqlite
        .prepare('SELECT professional_id, starts_at, ends_at FROM appointment_blocks WHERE id=?')
        .get(id),
    },
    {
      professional_id: owner.professionalId,
      starts_at: '2030-01-07 10:00',
      ends_at: '2030-01-07 11:00',
    },
  );
  assert.equal((await owner.call('DELETE', blocks, { id })).status, 200);
});

test('Exclusão pela URL aceita o corpo vazio que o navegador envia no DELETE', async (t) => {
  const { owner, raw } = await agendaFixture(t);
  const created = await owner.call('POST', '/api/appointments', {
    contactName: 'Pessoa',
    serviceId: owner.serviceId,
    scheduledAt: '2030-01-07 09:00',
    professionalId: owner.professionalId,
  });
  assert.equal(created.status, 200);
  const { id } = (await created.json()) as { id: number };

  const missing = await raw('DELETE', '/api/appointments', '');
  assert.equal(missing.status, 400);
  assert.equal(((await missing.json()) as { error: string }).error, 'id obrigatório');

  assert.equal((await raw('DELETE', '/api/appointments?id=' + id, '')).status, 200);
  assert.equal(
    (await raw('DELETE', '/api/professionals?id=' + owner.professionalId, '')).status,
    200,
  );
});

function insertDailyAppointments(
  db: Awaited<ReturnType<typeof agendaFixture>>['db'],
  owner: { id: string; professionalId: number },
  firstDay: string,
  count: number,
  perDay = 1,
) {
  const insert = db.sqlite.prepare(
    `INSERT INTO appointments(tenant_id,contact_name,service_name,scheduled_at,ends_at,status,professional_id)
     VALUES (?,?,'Consulta',?,?,'scheduled',?)`,
  );
  const start = Date.parse(`${firstDay}T00:00:00Z`);
  for (let index = 0; index < count; index++) {
    const day = new Date(start + Math.floor(index / perDay) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const hour = String(8 + (index % perDay)).padStart(2, '0');
    insert.run(
      owner.id,
      `Pessoa ${index + 1}`,
      `${day} ${hour}:00`,
      `${day} ${hour}:30`,
      owner.professionalId,
    );
  }
}

test('Agenda mostra o mês pedido mesmo depois do 200º agendamento do negócio', async (t) => {
  const { db, owner } = await agendaFixture(t);
  // Um agendamento por dia a partir de 1º de janeiro: o 201º cai em 20 de julho.
  insertDailyAppointments(db, owner, '2030-01-01', 210);

  const response = await owner.call('GET', '/api/appointments?from=2030-07-01&to=2030-08-01');
  assert.equal(response.status, 200);
  const body = (await response.json()) as {
    appointments: Array<{ scheduled_at: string }>;
    truncated: boolean;
  };
  const days = body.appointments.map((item) => item.scheduled_at.slice(0, 10));
  assert.equal(days.length, 29, 'de 1º a 29 de julho');
  assert.equal(days[0], '2030-07-01');
  assert.equal(days.at(-1), '2030-07-29');
  assert.ok(days.includes('2030-07-20'), 'o 201º agendamento aparece');
  assert.equal(body.truncated, false);
});

test('Agenda avisa quando o período passa do limite e recusa períodos inválidos', async (t) => {
  const { db, owner } = await agendaFixture(t);
  insertDailyAppointments(db, owner, '2031-01-01', 1001, 4);

  const full = await owner.call('GET', '/api/appointments?from=2031-01-01&to=2032-01-01');
  const body = (await full.json()) as { appointments: unknown[]; truncated: boolean };
  assert.equal(body.appointments.length, 1000);
  assert.equal(body.truncated, true);

  for (const query of [
    '',
    '?from=2031-01-01',
    '?from=2031-02-01&to=2031-01-01',
    '?from=2031-01-01&to=2031-01-01',
    '?from=2030-01-01&to=2032-01-01',
    '?from=01/01/2031&to=2031-02-01',
  ]) {
    const response = await owner.call('GET', '/api/appointments' + query);
    assert.equal(response.status, 400, query || 'sem período');
    assert.equal(((await response.json()) as { code: string }).code, 'INVALID_APPOINTMENT_RANGE');
  }
});

test('Consulta de conflito confere agendamentos, bloqueios e expediente no servidor', async (t) => {
  const { db, owner } = await agendaFixture(t);
  db.sqlite
    .prepare(
      `INSERT INTO appointments(tenant_id,contact_name,service_name,scheduled_at,ends_at,duration,status,professional_id)
       VALUES (?,?,'Consulta','2030-11-12 10:00','2030-11-12 10:30','30 min','scheduled',?)`,
    )
    .run(owner.id, 'Carlos', owner.professionalId);
  db.sqlite
    .prepare(
      `INSERT INTO appointment_blocks(tenant_id,professional_id,starts_at,ends_at)
       VALUES (?,?,'2030-11-12 14:00','2030-11-12 15:00')`,
    )
    .run(owner.id, owner.professionalId);

  const check = (params: Record<string, string>) =>
    owner.call('GET', `/api/appointments/conflict?${new URLSearchParams(params).toString()}`);

  const free = await check({
    date: '2030-11-12',
    time: '09:00',
    serviceId: owner.serviceId,
    professionalId: String(owner.professionalId),
  });
  assert.equal(free.status, 200);
  assert.deepEqual(await free.json(), { conflict: false });

  const busy = await check({
    date: '2030-11-12',
    time: '10:10',
    serviceId: owner.serviceId,
    professionalId: String(owner.professionalId),
  });
  assert.equal(busy.status, 200);
  assert.deepEqual(await busy.json(), {
    conflict: true,
    contactName: 'Carlos',
    startStr: '10:00',
    endStr: '10:30',
  });

  const blocked = await check({
    date: '2030-11-12',
    time: '14:30',
    serviceId: owner.serviceId,
    professionalId: String(owner.professionalId),
  });
  assert.equal(blocked.status, 200);
  const blockedBody = (await blocked.json()) as { conflict: boolean; reason?: string };
  assert.equal(blockedBody.conflict, true);
  assert.match(blockedBody.reason ?? '', /bloqueio/i);

  const sunday = await check({
    date: '2030-11-10',
    time: '10:00',
    serviceId: owner.serviceId,
    professionalId: String(owner.professionalId),
  });
  assert.equal(sunday.status, 200);
  const sundayBody = (await sunday.json()) as { conflict: boolean; reason?: string };
  assert.equal(sundayBody.conflict, true);
  assert.match(sundayBody.reason ?? '', /não atende/i);

  const bad = await check({
    date: '12/11/2030',
    time: '10:00',
    serviceId: owner.serviceId,
    professionalId: String(owner.professionalId),
  });
  assert.equal(bad.status, 400);
});

test('POST /api/appointments exige contactName e scheduledAt preenchidos sem gravar no banco', async (t) => {
  const { owner, totalChanges } = await agendaFixture(t);
  const before = totalChanges();
  const base = {
    contactName: 'Ana',
    serviceId: owner.serviceId,
    scheduledAt: '2030-01-07 09:00',
    professionalId: owner.professionalId,
  };

  for (const [body, expectedError, label] of [
    [{ ...base, contactName: undefined }, 'Informe o nome do contato.', 'sem contactName'],
    [{ ...base, contactName: '   ' }, 'Informe o nome do contato.', 'contactName vazio'],
    [
      { ...base, scheduledAt: undefined },
      'Informe a data e o horário do agendamento.',
      'sem scheduledAt',
    ],
    [
      { ...base, scheduledAt: '   ' },
      'Informe a data e o horário do agendamento.',
      'scheduledAt vazio',
    ],
  ] as const) {
    const response = await owner.call('POST', '/api/appointments', body);
    assert.equal(response.status, 400, label);
    assert.deepEqual(await response.json(), { error: expectedError }, label);
    assert.equal(totalChanges(), before, label);
  }
});

test('Tabela appointments rejeita status fora dos valores oficiais pela restrição CHECK', async (t) => {
  const { db, owner } = await agendaFixture(t);
  const insert = db.sqlite.prepare(
    `INSERT INTO appointments(tenant_id,contact_name,service_name,scheduled_at,ends_at,status,professional_id)
     VALUES (?,'Ana','Consulta','2030-01-07 09:00','2030-01-07 09:30',?,?)`,
  );

  for (const invalidStatus of ['banana', 'agendado', 'confirmado', 'concluido', 'cancelado']) {
    assert.throws(
      () => insert.run(owner.id, invalidStatus, owner.professionalId),
      /CHECK constraint failed/i,
      invalidStatus,
    );
  }
  assert.equal(db.sqlite.prepare('SELECT count(*) AS total FROM appointments').get()?.total, 0);
});
