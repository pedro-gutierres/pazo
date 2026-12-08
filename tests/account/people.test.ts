import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {
  countActiveBusinessPeople,
  getBusinessPersonById,
  isTeamByPeopleCount,
  listBusinessPeople,
} from '../../src/account';
import {
  createProfessional,
  deleteProfessional,
  getProfessionalById,
  listProfessionals,
  listProfessionalsDirectory,
  modifyProfessional,
  registerProfessional,
  removeProfessional,
  updateProfessional,
} from '../../src/agenda';
import type { Tenant } from '../../src/shared/types';
import { MockD1Database } from '../helpers/d1-mock';

function createDb() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite
    .prepare(
      `INSERT INTO tenants(id, name, preset_id) VALUES ('t1', 'Studio Aurora', 'agenda_services')`,
    )
    .run();
  return db;
}

test('Pessoas do negócio: cria pessoa com expediente e deriva sozinho/equipe pelo número de ativos', async () => {
  const db = createDb();
  const d1 = db as unknown as D1Database;

  assert.equal(await countActiveBusinessPeople(d1, 't1'), 0);
  assert.equal(isTeamByPeopleCount(0), false);

  const p1 = await createProfessional(d1, 't1', {
    name: 'Carla',
    croCrm: 'CRP 06/12345',
    startHour: '09:00',
    endHour: '18:00',
  });
  assert.ok(p1 > 0);
  assert.equal(await countActiveBusinessPeople(d1, 't1'), 1);
  assert.equal(isTeamByPeopleCount(1), false);

  const person1 = await getBusinessPersonById(d1, 't1', p1);
  assert.equal(person1?.name, 'Carla');
  assert.equal(person1?.professional_registry, 'CRP 06/12345');

  const p2 = await createProfessional(d1, 't1', { name: 'Bia' });
  assert.equal(await countActiveBusinessPeople(d1, 't1'), 2);
  assert.equal(isTeamByPeopleCount(2), true);

  // Pausar a segunda pessoa volta a ter 1 ativo (sozinho)
  await updateProfessional(d1, 't1', p2, { active: false });
  assert.equal(await countActiveBusinessPeople(d1, 't1'), 1);
  assert.equal(isTeamByPeopleCount(await countActiveBusinessPeople(d1, 't1')), false);

  // Remover a pessoa remove também o agenda_schedules em cascata
  assert.equal(await deleteProfessional(d1, 't1', p2), true);
  assert.equal(await getProfessionalById(d1, 't1', p2), null);
  assert.equal((await listBusinessPeople(d1, 't1')).length, 1);
  assert.equal((await listProfessionals(d1, 't1')).length, 1);
});

test('Pessoas do negócio: updateProfessional mantém atomicidade quando o guard otimista do expediente falha', async () => {
  const db = createDb();
  const d1 = db as unknown as D1Database;

  const p1 = await createProfessional(d1, 't1', {
    name: 'Carla',
    startHour: '09:00',
    endHour: '18:00',
  });

  // Guard otimista com horário defasado deve falhar sem alterar business_people.name
  const updated = await updateProfessional(d1, 't1', p1, {
    name: 'Nome Indevido',
    startHour: '10:00',
    expectedHours: {
      start_hour: '08:00',
      end_hour: '18:00',
      break_start: null,
      break_end: null,
    },
  });
  assert.equal(updated, false);
  const person = await getBusinessPersonById(d1, 't1', p1);
  assert.equal(person?.name, 'Carla');
});

test('Pessoas do negócio: Consultivo e Loja gerenciam equipe e papéis sem precisar de Agenda', async () => {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite
    .prepare(
      `INSERT INTO tenants(id, name, preset_id) VALUES ('t-store', 'Loja Lumi', 'link_sales')`,
    )
    .run();
  const d1 = db as unknown as D1Database;
  const storeTenant = {
    id: 't-store',
    name: 'Loja Lumi',
    vertical: 'store',
    addons: [],
    catalog: [],
  } as unknown as Tenant;

  const added1 = await registerProfessional(d1, storeTenant, {
    name: 'Carla',
    roles: ['handoff'],
  });
  const added2 = await registerProfessional(d1, storeTenant, {
    name: 'Marina',
    roles: ['handoff'],
  });
  assert.ok(added1.id > 0 && added2.id > 0);
  assert.equal(await countActiveBusinessPeople(d1, 't-store'), 2);
  assert.equal(isTeamByPeopleCount(2), true);

  const directory = await listProfessionalsDirectory(d1, storeTenant, false);
  assert.equal(directory.professionals.length, 2);
  assert.deepEqual(directory.professionals[0]?.roles, ['handoff']);
  assert.equal(directory.professionals[0]?.has_schedule, false);

  await modifyProfessional(d1, storeTenant, {
    id: added2.id,
    name: 'Marina Costa',
    active: false,
  });
  assert.equal(await countActiveBusinessPeople(d1, 't-store'), 1);

  await removeProfessional(d1, storeTenant, added2.id);
  assert.equal((await listBusinessPeople(d1, 't-store')).length, 1);
  const agendaConfigRows = db.sqlite
    .prepare('SELECT COUNT(*) AS total FROM agenda_config WHERE tenant_id = ?1')
    .get('t-store') as { total: number };
  assert.equal(agendaConfigRows.total, 0);
});
