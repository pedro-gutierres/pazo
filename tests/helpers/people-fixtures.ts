import type { MockD1Database } from './d1-mock';

type SqliteDb = MockD1Database['sqlite'];

export function seedPersonWithSchedule(
  sqlite: SqliteDb,
  tenantId: string,
  input: {
    name: string;
    active?: number;
    professionalRegistry?: string | null;
    workingDays?: string;
    startHour?: string;
    endHour?: string;
    breakStart?: string | null;
    breakEnd?: string | null;
    dailyHoursJson?: string | null;
    catalogScopeJson?: string | null;
    color?: string;
  },
): number {
  const personId = Number(
    sqlite
      .prepare(
        `INSERT INTO business_people(tenant_id, name, professional_registry, active)
         VALUES (?, ?, ?, ?)`,
      )
      .run(tenantId, input.name, input.professionalRegistry ?? null, input.active ?? 1)
      .lastInsertRowid,
  );
  sqlite
    .prepare(
      `INSERT INTO agenda_schedules(
         person_id, tenant_id, working_days, start_hour, end_hour,
         break_start, break_end, daily_hours_json, catalog_scope_json, color
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      personId,
      tenantId,
      input.workingDays ?? '[1,2,3,4,5]',
      input.startHour ?? '08:00',
      input.endHour ?? '18:00',
      input.breakStart === undefined ? '12:00' : input.breakStart,
      input.breakEnd === undefined ? '13:00' : input.breakEnd,
      input.dailyHoursJson ?? null,
      input.catalogScopeJson ?? null,
      input.color ?? '#10b981',
    );
  return personId;
}
