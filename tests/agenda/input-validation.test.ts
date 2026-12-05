import assert from 'node:assert/strict';
import test from 'node:test';
import { tenantAccessFixture } from '../helpers/tenant-access';

const professionals = '/api/professionals';
const appointments = '/api/appointments';
const attendance = appointments + '/attendance';

test('Agenda responde 400 com o campo inválido antes de escrever no banco', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  const id = owner.professionalId;
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  const before = changes.get()?.total;
  for (const [method, path, body, field] of [
    ['POST', professionals, { name: 123 }, 'name'],
    [
      'PATCH',
      professionals,
      { id, expectedCatalogScope: { scope: 1 } },
      'expectedCatalogScope.scope',
    ],
    ['DELETE', professionals + '?id=' + id, { id: {} }, 'id'],
    ['POST', appointments, { serviceId: owner.serviceId, professionalId: true }, 'professionalId'],
    ['PATCH', appointments, { id, notes: {} }, 'notes'],
    ['DELETE', appointments, { id: [] }, 'id'],
    ['POST', attendance, { id, outcome: 'paid', value: '10' }, 'value'],
  ] as const) {
    const response = await owner.call(method, path, body);
    assert.equal(response.status, 400, `${method} ${path} (${field})`);
    assert.deepEqual(await response.json(), {
      error: `Confira o campo “${field}”.`,
      code: 'INVALID_BODY',
    });
    assert.equal(changes.get()?.total, before);
  }
});

test('Agenda limita em bytes o corpo de todas as rotas com JSON', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  const before = changes.get()?.total;
  const oversized = { extra: 'é'.repeat(16_384) };

  for (const [method, path] of [
    ['POST', professionals],
    ['PATCH', professionals],
    ['DELETE', professionals + '?id=' + owner.professionalId],
    ['POST', appointments],
    ['PATCH', appointments],
    ['DELETE', appointments],
    ['POST', attendance],
  ]) {
    const response = await owner.call(method, path, oversized);
    assert.equal(response.status, 413, `${method} ${path}`);
    assert.deepEqual(await response.json(), {
      error: 'Conteúdo maior que o limite permitido.',
      code: 'BODY_TOO_LARGE',
    });
    assert.equal(changes.get()?.total, before);
  }
});

test('Profissionais podem ser cadastrados, editados e excluídos com os dados do painel', async (t) => {
  const { db, owner } = await tenantAccessFixture(t);
  const created = await owner.call('POST', professionals, {
    name: ' Lúcia ',
    croCrm: '1234',
    workingDays: [1, '2'],
    breakStart: null,
    breakEnd: null,
    extra: true,
  });
  assert.equal(created.status, 200);
  const { id } = (await created.json()) as { id: number };
  assert.equal(
    db.sqlite.prepare('SELECT working_days FROM professionals WHERE id=?').get(id)?.working_days,
    '[1,2]',
  );
  const edited = await owner.call('PATCH', professionals, {
    id,
    name: 'Lúcia Martins',
    croCrm: null,
    workingDays: [1, 2],
    catalogScope: { mode: 'only', ids: [owner.serviceId] },
    expectedCatalogScope: { scope: null },
  });
  assert.equal(edited.status, 200);
  const record = db.sqlite
    .prepare('SELECT name,cro_crm,working_days,catalog_scope_json FROM professionals WHERE id=?')
    .get(id);
  assert.deepEqual(
    { ...record },
    {
      name: 'Lúcia Martins',
      cro_crm: null,
      working_days: '[1,2]',
      catalog_scope_json: JSON.stringify({ mode: 'only', ids: [owner.serviceId] }),
    },
  );

  assert.equal((await owner.call('DELETE', professionals + '?id=' + id + 'x')).status, 400);
  assert.equal((await owner.call('DELETE', professionals + '?id=' + id)).status, 200);
});

test('Agenda mantém os formatos aceitos para agendar, editar, registrar atendimento e excluir', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2030-01-07T16:00:00Z') });
  const { db, owner } = await tenantAccessFixture(t);
  const created = await owner.call('POST', appointments, {
    patient_name: 'Ana',
    contact_wa_id: '5511900000000',
    serviceId: owner.serviceId,
    professional_id: String(owner.professionalId),
    scheduled_at: '2030-01-07 09:00',
    conversation_id: null,
    procedure: 'O catálogo continua definindo o procedimento',
  });
  assert.equal(created.status, 200);
  const { id } = (await created.json()) as { id: number };
  assert.equal((await owner.call('PATCH', appointments, { id, notes: 'Recepção' })).status, 200);
  const outcome = await owner.call('POST', attendance, {
    id: String(id),
    outcome: 'done',
    value: null,
  });
  assert.equal(outcome.status, 200);
  const record = db.sqlite
    .prepare(
      'SELECT patient_name,contact_wa_id,professional_id,procedure,notes,status FROM appointments WHERE id=?',
    )
    .get(id);
  assert.deepEqual(
    { ...record },
    {
      patient_name: 'Ana',
      contact_wa_id: '5511900000000',
      professional_id: owner.professionalId,
      procedure: 'Sessão',
      notes: 'Recepção',
      status: 'concluido',
    },
  );
  assert.equal((await owner.call('PATCH', appointments, { id, notes: null })).status, 200);
  assert.equal(db.sqlite.prepare('SELECT notes FROM appointments WHERE id=?').get(id)?.notes, null);
  assert.equal((await owner.call('DELETE', appointments, { id })).status, 200);
});

test('Situação do agendamento só aceita valores da agenda e não desfaz o resultado do Para confirmar', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2030-01-07T16:00:00Z') });
  const { db, owner } = await tenantAccessFixture(t);
  const book = async (time: string) => {
    const created = await owner.call('POST', appointments, {
      patientName: 'Ana',
      contactWaId: '5511900000000',
      serviceId: owner.serviceId,
      professionalId: owner.professionalId,
      scheduledAt: `2030-01-07 ${time}`,
      status: 'agendado',
    });
    assert.equal(created.status, 200);
    return ((await created.json()) as { id: number }).id;
  };
  const status = (id: number) =>
    db.sqlite.prepare('SELECT status FROM appointments WHERE id=?').get(id)?.status;

  // Texto livre e os resultados do atendimento não entram pela edição: eles têm fluxo próprio.
  const open = await book('09:00');
  for (const value of ['banana', 'concluido', 'nao_compareceu']) {
    const response = await owner.call('PATCH', appointments, { id: open, status: value });
    assert.equal(response.status, 400, value);
    assert.deepEqual(await response.json(), {
      error: 'Confira o campo “status”.',
      code: 'INVALID_BODY',
    });
  }
  assert.equal(status(open), 'agendado');

  // Com o resultado registrado, a situação não volta nem vira cancelada por aqui (uma venda
  // ficaria órfã); a observação continua livre.
  const paid = await book('10:00');
  assert.equal(
    (await owner.call('POST', attendance, { id: paid, outcome: 'done', value: null })).status,
    200,
  );
  for (const value of ['cancelado', 'agendado', 'confirmado']) {
    const response = await owner.call('PATCH', appointments, { id: paid, status: value });
    assert.equal(response.status, 409, value);
    assert.deepEqual(await response.json(), {
      error: 'O resultado deste atendimento já foi registrado. A situação não muda mais por aqui.',
    });
  }
  assert.equal(status(paid), 'concluido');
  assert.equal(
    (await owner.call('PATCH', appointments, { id: paid, notes: 'Voltar em 30 dias' })).status,
    200,
  );

  // "Não compareceu" registrado entre a leitura e a gravação da edição: a edição perde.
  const late = await book('11:00');
  const prepare = db.prepare.bind(db);
  db.prepare = (sql: string) => {
    const statement = prepare(sql);
    if (!/^UPDATE appointments SET status = \?1/.test(sql.trim())) return statement;
    db.prepare = prepare;
    db.sqlite.prepare(`UPDATE appointments SET status='nao_compareceu' WHERE id=?`).run(late);
    return statement;
  };
  const raced = await owner.call('PATCH', appointments, { id: late, status: 'cancelado' });
  assert.equal(raced.status, 409);
  assert.equal(status(late), 'nao_compareceu');
});
