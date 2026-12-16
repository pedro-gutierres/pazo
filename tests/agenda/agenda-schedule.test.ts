import test from 'node:test';
import assert from 'node:assert/strict';
import { assertNotFoundWithoutChanges } from '../helpers/tenant-access';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { checkAppointmentConflict, createAppointment } from '../../src/agenda';
import { account, api, ready, setup } from '../helpers/account-fixtures';

test('Bloqueios exigem preparação e não criam consultas, pacientes ou lembretes', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  const prof = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<any>();
  const res = await api(env, '/api/agenda/blocks', user.cookie, {
    professionalId: prof.id,
    startsAt: '2030-01-01T10:00',
    endsAt: '2030-01-01T11:00',
  });
  assert.equal(res.status, 201);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM appointments').first<any>()).n, 0);
  assert.equal(
    (
      await checkAppointmentConflict(
        env.DB,
        user.id,
        '2030-01-01 10:30',
        '30 min',
        undefined,
        prof.id,
      )
    ).conflict,
    true,
  );
  assert.equal(
    (
      await checkAppointmentConflict(
        env.DB,
        user.id,
        '2030-01-01 11:00',
        '30 min',
        undefined,
        prof.id,
      )
    ).conflict,
    false,
  );
});

test('Datas impossíveis e profissionais de outro negócio são recusados', async () => {
  const { db, env } = setup();
  const a = await account(env),
    b = await account(env);
  await ready(db, a.id);
  await ready(db, b.id);
  const prof = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(b.id)
    .first<any>();
  await assertNotFoundWithoutChanges(
    db,
    () =>
      api(env, '/api/agenda/blocks', a.cookie, {
        professionalId: prof.id,
        startsAt: '2030-01-01T10:00',
        endsAt: '2030-01-01T11:00',
      }),
    'POST /api/agenda/blocks',
  );
  assert.equal(
    (await checkAppointmentConflict(env.DB, a.id, '2030-02-30 10:00', '30 min')).conflict,
    true,
  );
  assert.equal(
    (await checkAppointmentConflict(env.DB, a.id, 'A combinar', '30 min')).conflict,
    true,
  );
});

test('Ocupações externas e períodos exclusivos exigem confirmação de manutenção', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  assert.equal(
    (await api(env, '/api/onboarding/agenda', user.cookie, { mode: 'external_manual' })).status,
    400,
  );
  assert.equal(
    (
      await api(env, '/api/onboarding/agenda', user.cookie, {
        mode: 'dedicated',
        maintenanceAcknowledged: true,
      })
    ).status,
    200,
  );
});

test('Rotas de importação foram removidas e bloqueios antigos continuam removíveis', async () => {
  const { db, env } = setup();
  const user = await account(env);
  const employee = (await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<number>('id'))!;
  await db
    .prepare(`INSERT INTO appointment_blocks(tenant_id,professional_id,starts_at,ends_at)
    VALUES(?1,?2,'2030-01-01 10:00','2030-01-01 11:00')`)
    .bind(user.id, employee)
    .run();

  for (const operation of ['preview', 'commit', 'undo']) {
    const response = await api(env, '/api/agenda/import/' + operation, user.cookie, {
      batchId: 'old',
      confirmed: true,
    });
    assert.equal(response.status, 404);
  }
  const response = await api(env, '/api/agenda/blocks', user.cookie);
  const { blocks } = (await response.json()) as {
    blocks: { id: number; professional_id: number }[];
  };
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].professional_id, employee);
  assert.equal(
    (await api(env, '/api/agenda/blocks', user.cookie, { id: blocks[0].id }, 'DELETE')).status,
    200,
  );
  assert.deepEqual(db.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
});

test('Agendamento exige serviço e profissional habilitado e guarda os dados do catálogo', async () => {
  const { db, env } = setup();
  const user = await account(env);
  const professionalId = (await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<number>('id'))!;
  const teammate = await api(env, '/api/professionals', user.cookie, { name: 'Outra pessoa' });
  assert.equal(teammate.status, 200);
  const url = '/api/appointments';
  const booking = {
    contactName: 'Pessoa',
    serviceId: 'avaliacao',
    professionalId,
    scheduledAt: '2030-01-01 09:00',
    status: 'scheduled',
  };
  assert.equal(
    (await api(env, url, user.cookie, { ...booking, serviceId: undefined })).status,
    400,
  );
  assert.equal(
    (await api(env, url, user.cookie, { ...booking, professionalId: null })).status,
    400,
  );
  await db
    .prepare('UPDATE agenda_schedules SET catalog_scope_json=?2 WHERE person_id=?1')
    .bind(professionalId, JSON.stringify({ mode: 'only', ids: [] }))
    .run();
  assert.equal((await api(env, url, user.cookie, booking)).status, 400);
  await db
    .prepare('UPDATE agenda_schedules SET catalog_scope_json=NULL WHERE person_id=?1')
    .bind(professionalId)
    .run();
  await db.prepare('UPDATE business_people SET active=0 WHERE id=?1').bind(professionalId).run();
  assert.equal((await api(env, url, user.cookie, booking)).status, 400);
  await db.prepare('UPDATE business_people SET active=1 WHERE id=?1').bind(professionalId).run();
  const saved = await api(env, url, user.cookie, {
    ...booking,
    serviceName: 'Inventado',
    duration: '5 min',
  });
  assert.equal(saved.status, 200);
  const { id } = (await saved.json()) as { id: number };
  const row = await db
    .prepare(
      'SELECT service_id,service_name,duration,professional_id FROM appointments WHERE id=?1',
    )
    .bind(id)
    .first();
  assert.deepEqual(
    { ...row },
    {
      service_id: 'avaliacao',
      service_name: 'Avaliação',
      duration: '30 min',
      professional_id: professionalId,
    },
  );
  assert.equal(
    (await api(env, url, user.cookie, { id, professionalId: null }, 'PATCH')).status,
    400,
  );
  const alternate = await api(env, '/api/professionals', user.cookie, {
    name: 'Alternativa',
    active: false,
  });
  assert.equal(alternate.status, 200);
  const { id: alternateId } = (await alternate.json()) as { id: number };
  const reassign = () => api(env, url, user.cookie, { id, professionalId: alternateId }, 'PATCH');
  assert.equal((await reassign()).status, 400);
  await db.prepare('UPDATE business_people SET active=0 WHERE id=?1').bind(professionalId).run();
  await db.prepare('UPDATE business_people SET active=1 WHERE id=?1').bind(alternateId).run();
  await db
    .prepare('UPDATE agenda_schedules SET catalog_scope_json=?2 WHERE person_id=?1')
    .bind(alternateId, JSON.stringify({ mode: 'only', ids: [] }))
    .run();
  assert.equal((await reassign()).status, 400);
  await db
    .prepare('UPDATE agenda_schedules SET catalog_scope_json=NULL WHERE person_id=?1')
    .bind(alternateId)
    .run();
  assert.equal((await reassign()).status, 200);
  assert.equal(
    await db
      .prepare('SELECT professional_id FROM appointments WHERE id=?1')
      .bind(id)
      .first('professional_id'),
    alternateId,
  );
  assert.equal((await api(env, url, user.cookie, { id, status: 'canceled' }, 'PATCH')).status, 200);
  assert.equal(
    (await api(env, '/api/professionals', user.cookie, { id: alternateId }, 'DELETE')).status,
    409,
  );
});

test('Banco impede duas consultas simultâneas no mesmo profissional e horário', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  const prof = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<any>();
  const results = await Promise.all(
    [1, 2].map((i) =>
      createAppointment(
        env.DB,
        user.id,
        '5511999999999',
        'Pessoa ' + i,
        'Avaliação',
        '2030-01-01 10:00',
        'scheduled',
        '',
        '30 min',
        prof.id,
        'Profissional',
      ),
    ),
  );
  assert.equal(results.filter((result) => result.success).length, 1);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM appointments').first<any>()).n, 1);
});

test('Remover profissional com bloqueios preserva a agenda e informa o impedimento', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  const prof = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<any>();
  await api(env, '/api/agenda/blocks', user.cookie, {
    professionalId: prof.id,
    startsAt: '2030-01-01T10:00',
    endsAt: '2030-01-01T11:00',
  });
  assert.equal(
    (await api(env, '/api/professionals', user.cookie, { id: prof.id }, 'DELETE')).status,
    409,
  );
  assert.equal(
    (await db.prepare('SELECT count(*) AS n FROM appointment_blocks').first<any>()).n,
    1,
  );
});

test('O almoço é opcional e mudanças inválidas de expediente preservam a disponibilidade', async () => {
  const { db, env } = setup();
  const user = await account(env);
  const url = '/api/professionals';
  const create = await api(env, url, user.cookie, { name: 'Marina', active: false });
  assert.equal(create.status, 200);
  const { id } = (await create.json()) as { id: number };
  await db
    .prepare('UPDATE business_people SET active=0 WHERE tenant_id=?1 AND id<>?2')
    .bind(user.id, id)
    .run();
  const patch = (fields: Record<string, unknown>) =>
    api(env, url, user.cookie, { id, ...fields }, 'PATCH');
  assert.equal((await patch({ active: true })).status, 200);

  const professional = () =>
    db
      .prepare('SELECT break_start,break_end FROM agenda_schedules WHERE person_id=?1')
      .bind(id)
      .first();
  const noon = () =>
    checkAppointmentConflict(env.DB, user.id, '2030-01-01 12:30', '15 min', undefined, id);
  assert.deepEqual({ ...(await professional()) }, { break_start: null, break_end: null });
  assert.equal((await noon()).conflict, false);

  for (const pause of [
    { breakStart: '12:00' },
    { breakStart: '13:00', breakEnd: '12:00' },
    { breakStart: '07:30', breakEnd: '12:00' },
    { breakStart: '12:00', breakEnd: '18:30' },
    { breakStart: '12:65', breakEnd: '13:00' },
  ]) {
    assert.equal(
      (await api(env, url, user.cookie, { name: 'Intervalo inválido', ...pause })).status,
      400,
    );
    assert.equal((await patch(pause)).status, 400);
  }

  assert.equal((await patch({ breakStart: '12:00', breakEnd: '13:00' })).status, 200);
  assert.match((await noon()).reason!, /intervalo de Marina/);
  assert.equal((await patch({ startHour: '13:30' })).status, 400);
  assert.equal((await patch({ breakStart: null })).status, 400);
  assert.equal((await noon()).conflict, true);
  assert.equal((await patch({ breakStart: null, breakEnd: null })).status, 200);
  assert.deepEqual({ ...(await professional()) }, { break_start: null, break_end: null });
  assert.equal((await noon()).conflict, false);
});

test('Agenda externa aguarda revisão inicial e edições normais preservam prontidão', async () => {
  const { db, env } = setup();
  const user = await account(env, { usesExternalSchedule: true, existingSystem: 'Agenda externa' });
  const tenant = (await getTenantById(env.DB, user.id))!;
  assert.equal(tenant.schedule_mode, 'external_manual');
  assert.equal(tenant.agenda_ready_at, null);
  const professional = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<any>();
  assert.equal(
    (
      await api(
        env,
        '/api/professionals',
        user.cookie,
        { id: professional.id, endHour: '17:00' },
        'PATCH',
      )
    ).status,
    200,
  );
  assert.equal((await getTenantById(env.DB, user.id))!.agenda_ready_at, null);
  assert.equal(
    (
      await api(env, '/api/onboarding/agenda', user.cookie, {
        mode: 'external_manual',
        maintenanceAcknowledged: true,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await api(
        env,
        '/api/professionals',
        user.cookie,
        { id: professional.id, endHour: '18:00' },
        'PATCH',
      )
    ).status,
    200,
  );
  assert.ok((await getTenantById(env.DB, user.id))!.agenda_ready_at);
});

test('Equipe válida mantém a agenda pronta; expediente inválido é rejeitado', async () => {
  const { db, env } = setup();
  const user = await account(env),
    other = await account(env);
  await db
    .prepare(
      "UPDATE users SET plan_tier='pro',subscription_ends_at=?2 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id, new Date(Date.now() + 86400000).toISOString())
    .run();
  const professional = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<any>();
  assert.equal(
    (await api(env, '/api/professionals', user.cookie, { name: 'Equipe adicional' })).status,
    200,
  );
  const added = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1 AND id!=?2')
    .bind(user.id, professional.id)
    .first<any>();
  assert.ok((await getTenantById(env.DB, user.id))!.agenda_ready_at);
  assert.equal(
    (await api(env, '/api/professionals', user.cookie, { id: added.id }, 'DELETE')).status,
    200,
  );
  assert.ok((await getTenantById(env.DB, user.id))!.agenda_ready_at);
  assert.equal(
    (
      await api(
        env,
        '/api/professionals',
        user.cookie,
        { id: professional.id, startHour: '19:00' },
        'PATCH',
      )
    ).status,
    400,
  );
  assert.ok((await getTenantById(env.DB, user.id))!.agenda_ready_at);
  assert.ok((await getTenantById(env.DB, other.id))!.agenda_ready_at);
  assert.equal(
    (
      await api(
        env,
        '/api/professionals',
        user.cookie,
        { id: professional.id, startHour: '08:00' },
        'PATCH',
      )
    ).status,
    200,
  );
  assert.ok((await getTenantById(env.DB, user.id))!.agenda_ready_at);
  assert.equal(
    (await api(env, '/api/professionals', user.cookie, { id: professional.id }, 'DELETE')).status,
    200,
  );
  assert.equal((await getTenantById(env.DB, user.id))!.agenda_ready_at, null);
});
