import assert from 'node:assert/strict';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { freeServiceSlots, freeSlotsOnDay } from '../../src/agenda/availability';
import type { ProfessionalRecord } from '../../src/shared/types';
import { MockD1Database } from '../helpers/d1-mock';
import { seedPersonWithSchedule } from '../helpers/people-fixtures';

// 07/01/2030 é segunda-feira; 06/01/2030, domingo.
function setup(t: TestContext) {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite.prepare(`INSERT INTO tenants(id,name) VALUES('t','Studio')`).run();
  const professional = (
    name: string,
    hours: { start: string; end: string; breakStart: string | null; breakEnd: string | null } = {
      start: '08:00',
      end: '12:00',
      breakStart: '10:00',
      breakEnd: '10:30',
    },
  ) => {
    const id = seedPersonWithSchedule(db.sqlite, 't', {
      name,
      startHour: hours.start,
      endHour: hours.end,
      breakStart: hours.breakStart,
      breakEnd: hours.breakEnd,
    });
    return {
      ...db.sqlite
        .prepare(
          `SELECT p.id, p.tenant_id, p.name, p.professional_registry AS cro_crm,
                  s.working_days, s.start_hour, s.end_hour, s.break_start, s.break_end,
                  s.color, p.active, p.created_at, s.plan_priority, s.catalog_scope_json, s.daily_hours_json
           FROM business_people p JOIN agenda_schedules s ON s.person_id = p.id
           WHERE p.id = ?`,
        )
        .get(id),
    } as ProfessionalRecord;
  };
  const book = (pro: ProfessionalRecord, start: string, end: string, status = 'scheduled') =>
    db.sqlite
      .prepare(`INSERT INTO appointments(tenant_id,contact_name,scheduled_at,ends_at,status,
        professional_id,professional_name) VALUES('t','Ana',?,?,?,?,?)`)
      .run(start, end, status, pro.id, pro.name);
  const block = (pro: ProfessionalRecord, start: string, end: string) =>
    db.sqlite
      .prepare(`INSERT INTO appointment_blocks(tenant_id,professional_id,starts_at,ends_at)
        VALUES('t',?,?,?)`)
      .run(pro.id, start, end);
  const slots = (
    professionals: ProfessionalRecord[],
    duration: string,
    date: string,
    notBefore = '2030-01-01 00:00',
  ) => freeSlotsOnDay(db as unknown as D1Database, 't', professionals, duration, date, notBefore);
  return { db, professional, book, block, slots };
}

test('Horários livres respeitam expediente, intervalo, bloqueio, agendamentos e a duração do serviço', async (t) => {
  const s = setup(t);
  const bia = s.professional('Bia');
  const caio = s.professional('Caio', {
    start: '09:00',
    end: '11:00',
    breakStart: null,
    breakEnd: null,
  });
  s.book(bia, '2030-01-07 08:30', '2030-01-07 09:30');
  s.book(bia, '2030-01-07 08:00', '2030-01-07 08:30', 'canceled');
  s.block(bia, '2030-01-07 11:00', '2030-01-07 11:30');

  assert.deepEqual(await s.slots([bia, caio], '30 min', '2030-01-07'), [
    {
      professionalId: bia.id,
      professionalName: 'Bia',
      times: ['08:00', '09:30', '10:30', '11:30'],
    },
    {
      professionalId: caio.id,
      professionalName: 'Caio',
      times: ['09:00', '09:30', '10:00', '10:30'],
    },
  ]);
  // Uma hora e meia não cabe em nenhuma janela da Bia; para o Caio, só começando até 09:30.
  assert.deepEqual(await s.slots([bia, caio], '1h30', '2030-01-07'), [
    { professionalId: caio.id, professionalName: 'Caio', times: ['09:00', '09:30'] },
  ]);
  // O que já passou não é oferecido.
  assert.deepEqual((await s.slots([bia], '30 min', '2030-01-07', '2030-01-07 09:45'))[0]?.times, [
    '10:30',
    '11:30',
  ]);
  // Domingo está fora dos dias de atendimento, e uma data que não existe não tem horário.
  assert.deepEqual(await s.slots([bia, caio], '30 min', '2030-01-06'), []);
  assert.deepEqual(await s.slots([bia], '30 min', '2030-02-30'), []);
});

test('Negócio cheio: o dia pedido mostra a agenda real mesmo com mais de 100 agendamentos antes dele', async (t) => {
  const s = setup(t);
  const bia = s.professional('Bia', {
    start: '08:00',
    end: '18:00',
    breakStart: null,
    breakEnd: null,
  });
  const time = (minutes: number) =>
    `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  // 120 agendamentos de meia hora entre 01 e 06/01, antes do dia pedido...
  for (let index = 0; index < 120; index++) {
    const date = `2030-01-0${1 + Math.floor(index / 20)}`;
    const start = 8 * 60 + (index % 20) * 30;
    s.book(bia, `${date} ${time(start)}`, `${date} ${time(start + 30)}`);
  }
  // ...e o dia 07/01 ocupado das 08:00 às 17:30.
  s.book(bia, '2030-01-07 08:00', '2030-01-07 17:30');

  assert.deepEqual(await s.slots([bia], '30 min', '2030-01-07'), [
    { professionalId: bia.id, professionalName: 'Bia', times: ['17:30'] },
  ]);
});

test('Horários de um serviço consideram só quem o atende e o profissional escolhido', async (t) => {
  const s = setup(t);
  const bia = s.professional('Bia');
  const caio = s.professional('Caio');
  const inativa = s.professional('Duda');
  s.db.sqlite
    .prepare(`UPDATE agenda_schedules SET catalog_scope_json=? WHERE person_id=?`)
    .run(JSON.stringify({ mode: 'only', ids: ['outro'] }), caio.id);
  s.db.sqlite.prepare('UPDATE business_people SET active=0 WHERE id=?').run(inativa.id);
  s.book(bia, '2030-01-07 08:00', '2030-01-07 10:00');
  const service = { id: 'corte', duration: '30 min' };
  const free = (professionalId?: number) =>
    freeServiceSlots(s.db as unknown as D1Database, 't', service, '2030-01-07', professionalId);

  assert.deepEqual(await free(), [
    { professionalId: bia.id, professionalName: 'Bia', times: ['10:30', '11:00', '11:30'] },
  ]);
  assert.deepEqual(await free(caio.id), []);
  assert.deepEqual(await free(inativa.id), []);
});
