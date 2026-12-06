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
  updateProfessional,
} from '../../src/agenda';
import { MockD1Database } from '../helpers/d1-mock';

function createDb() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite
    .prepare(`INSERT INTO tenants(id, name, vertical) VALUES ('t1', 'Studio Aurora', 'agenda')`)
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
