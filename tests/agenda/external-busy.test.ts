import assert from 'node:assert/strict';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  checkAppointmentConflict,
  externalBusyFreshness,
  externalBusyToLocalDays,
  findNextMeetingSlot,
  freeSlotsOnDay,
  purgeExternalBusy,
  saveExternalBusyDays,
} from '../../src/agenda';
import type { ProfessionalRecord } from '../../src/shared/types';
import { MockD1Database } from '../helpers/d1-mock';
import { seedPersonWithSchedule } from '../helpers/people-fixtures';

// 07/01/2030 é segunda-feira.
const DAYS = ['2030-01-07', '2030-01-08'];

test('o ocupado do Google vira intervalos por dia no relógio do negócio', () => {
  const byDay = externalBusyToLocalDays(
    [
      { kind: 'time', start: '2030-01-07T10:00:00-03:00', end: '2030-01-07T11:00:00-03:00' },
      // 13h UTC = 10h30 em Brasília; une com o anterior.
      { kind: 'time', start: '2030-01-07T13:30:00Z', end: '2030-01-07T14:30:00Z' },
      // Atravessa a meia-noite: divide entre os dois dias.
      { kind: 'time', start: '2030-01-07T23:30:00-03:00', end: '2030-01-08T00:30:00-03:00' },
      // Outro fuso: 08h em Fernando de Noronha (-02:00) = 07h em Brasília.
      { kind: 'time', start: '2030-01-08T08:00:00-02:00', end: '2030-01-08T09:00:00-02:00' },
      // Fora da janela: ignorado.
      { kind: 'time', start: '2030-01-09T10:00:00-03:00', end: '2030-01-09T11:00:00-03:00' },
    ],
    DAYS,
  );
  assert.deepEqual(Object.fromEntries(byDay), {
    '2030-01-07': [
      ['10:00', '11:30'],
      ['23:30', '24:00'],
    ],
    '2030-01-08': [
      ['00:00', '00:30'],
      ['07:00', '08:00'],
    ],
  });
});

test('dia inteiro fecha o dia todo; vários dias fecham cada um', () => {
  const byDay = externalBusyToLocalDays(
    [{ kind: 'day', start: '2030-01-06', end: '2030-01-08' }],
    DAYS,
  );
  assert.deepEqual(Object.fromEntries(byDay), {
    '2030-01-07': [['00:00', '24:00']],
    '2030-01-08': [],
  });
});

function setup(t: TestContext) {
  const db = new MockD1Database();
  t.after(() => db.sqlite.close());
  db.applyMigrations(path.resolve('migrations'));
  db.sqlite.prepare(`INSERT INTO tenants(id,name) VALUES('t','Studio')`).run();
  const d1 = db as unknown as D1Database;
  const professional = (name: string) => {
    const id = seedPersonWithSchedule(db.sqlite, 't', {
      name,
      startHour: '08:00',
      endHour: '12:00',
      breakStart: null,
      breakEnd: null,
    });
    return {
      ...db.sqlite
        .prepare(
          `SELECT p.id, p.tenant_id, p.name, s.working_days, s.start_hour, s.end_hour,
             s.break_start, s.break_end, s.color, p.active, p.created_at, s.catalog_scope_json,
             s.daily_hours_json FROM business_people p JOIN agenda_schedules s ON s.person_id=p.id
           WHERE p.id=?`,
        )
        .get(id),
    } as ProfessionalRecord;
  };
  // O ocupado guardado só vale enquanto a agenda está ligada.
  const busy = (personId: number | null, day: string, intervals: Array<[string, string]>) => {
    db.sqlite
      .prepare(`INSERT INTO integration_connections(tenant_id,provider,person_id,external_account_id,status,created_at,
        updated_at) SELECT 't','google_calendar',?1,'conta','connected',1,1 WHERE NOT EXISTS (SELECT 1
        FROM integration_connections WHERE person_id IS ?1)`)
      .run(personId);
    return saveExternalBusyDays(d1, 't', personId, new Map([[day, intervals]]), 1_000);
  };
  return { db, d1, professional, busy };
}

test('horários livres pulam o ocupado do Google da pessoa e da agenda geral', async (t) => {
  const s = setup(t);
  const bia = s.professional('Bia');
  const caio = s.professional('Caio');
  await s.busy(bia.id, '2030-01-07', [['08:00', '10:00']]);
  await s.busy(null, '2030-01-07', [['11:00', '12:00']]);
  const slots = await freeSlotsOnDay(
    s.d1,
    't',
    [bia, caio],
    '30 min',
    '2030-01-07',
    '2030-01-01 00:00',
  );
  assert.deepEqual(slots, [
    { professionalId: bia.id, professionalName: 'Bia', times: ['10:00', '10:30'] },
    {
      professionalId: caio.id,
      professionalName: 'Caio',
      times: ['08:00', '08:30', '09:00', '09:30', '10:00', '10:30'],
    },
  ]);
  const next = await findNextMeetingSlot(
    s.d1,
    't',
    [bia],
    '30 min',
    Date.parse('2030-01-07T08:00:00-03:00'),
  );
  assert.equal(next?.scheduledAt, '2030-01-07 10:00');
});

test('marcar em cima do ocupado do Google dá conflito com motivo claro', async (t) => {
  const s = setup(t);
  const bia = s.professional('Bia');
  await s.busy(bia.id, '2030-01-07', [['09:00', '10:00']]);
  assert.deepEqual(
    await checkAppointmentConflict(s.d1, 't', '2030-01-07 09:30', '30 min', undefined, bia.id),
    { conflict: true, reason: 'Horário ocupado na agenda do Google.' },
  );
  assert.deepEqual(
    await checkAppointmentConflict(s.d1, 't', '2030-01-07 10:00', '30 min', undefined, bia.id),
    { conflict: false },
  );
  await s.busy(null, '2030-01-07', [['11:00', '11:30']]);
  assert.equal(
    (await checkAppointmentConflict(s.d1, 't', '2030-01-07 11:00', '30 min', undefined, bia.id))
      .reason,
    'Horário ocupado na agenda do Google.',
  );
});

test('o frescor conta o dia mais antigo e acusa dia que falta; limpeza tira dias velhos', async (t) => {
  const s = setup(t);
  const bia = s.professional('Bia');
  await saveExternalBusyDays(s.d1, 't', bia.id, new Map([['2030-01-07', []]]), 500);
  assert.equal(await externalBusyFreshness(s.d1, 't', bia.id, DAYS), null);
  await saveExternalBusyDays(
    s.d1,
    't',
    bia.id,
    new Map([
      ['2030-01-07', [['09:00', '10:00']]],
      ['2030-01-08', []],
    ]),
    900,
  );
  assert.equal(await externalBusyFreshness(s.d1, 't', bia.id, DAYS), 900);
  assert.equal(await externalBusyFreshness(s.d1, 't', null, DAYS), null);
  // Gravar de novo substitui o dia, sem duplicar.
  const rows = s.db.sqlite
    .prepare('SELECT day,intervals_json FROM agenda_external_busy ORDER BY day')
    .all()
    .map((row) => ({ ...row }));
  assert.deepEqual(rows, [
    { day: '2030-01-07', intervals_json: '[["09:00","10:00"]]' },
    { day: '2030-01-08', intervals_json: '[]' },
  ]);
  await purgeExternalBusy(s.d1, '2030-01-08');
  assert.deepEqual(
    s.db.sqlite
      .prepare('SELECT day FROM agenda_external_busy')
      .all()
      .map((row) => row.day),
    ['2030-01-08'],
  );
});
