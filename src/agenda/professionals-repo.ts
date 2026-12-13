import {
  type BusinessPersonRole,
  deleteBusinessPersonStatement,
  insertBusinessPersonStatement,
  updateBusinessPersonStatement,
} from '../account';
import type { ProfessionalScope } from '../catalog';
import type { ProfessionalRecord } from '../shared/types';
import { refreshAgendaAfterProfessionalChange } from './readiness-repo';

function parseRolesJson(
  raw: string | null | undefined,
  fallback: BusinessPersonRole[],
): BusinessPersonRole[] {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return fallback;
    const valid = parsed.filter(
      (role): role is BusinessPersonRole => role === 'resource' || role === 'handoff',
    );
    return valid.length ? valid : fallback;
  } catch {
    return fallback;
  }
}

function hydrateProfessional(row: ProfessionalRecord, hasSchedule: boolean): ProfessionalRecord {
  return {
    ...row,
    roles: parseRolesJson(row.roles_json, hasSchedule ? ['resource', 'handoff'] : ['handoff']),
    has_schedule: hasSchedule,
  };
}

const personScheduleSelect = `
  SELECT
    p.id,
    p.tenant_id,
    p.name,
    p.professional_registry AS cro_crm,
    p.roles_json,
    s.working_days,
    s.start_hour,
    s.end_hour,
    s.break_start,
    s.break_end,
    s.color,
    p.active,
    p.created_at,
    s.catalog_scope_json,
    s.daily_hours_json
  FROM business_people p
  JOIN agenda_schedules s ON s.person_id = p.id AND s.tenant_id = p.tenant_id`;

const businessPersonDirectorySelect = `
  SELECT
    p.id,
    p.tenant_id,
    p.name,
    p.professional_registry AS cro_crm,
    p.roles_json,
    COALESCE(s.working_days, '[1,2,3,4,5]') AS working_days,
    COALESCE(s.start_hour, '08:00') AS start_hour,
    COALESCE(s.end_hour, '18:00') AS end_hour,
    s.break_start,
    s.break_end,
    COALESCE(s.color, '#10b981') AS color,
    p.active,
    p.created_at,
    s.catalog_scope_json,
    s.daily_hours_json,
    CASE WHEN s.person_id IS NOT NULL THEN 1 ELSE 0 END AS schedule_linked
  FROM business_people p
  LEFT JOIN agenda_schedules s ON s.person_id = p.id AND s.tenant_id = p.tenant_id`;

export async function listProfessionals(
  db: D1Database,
  tenantId: string,
  activeOnly = false,
): Promise<ProfessionalRecord[]> {
  const query = activeOnly
    ? `${personScheduleSelect} WHERE p.tenant_id = ?1 AND p.active = 1 ORDER BY p.name ASC, p.id ASC`
    : `${personScheduleSelect} WHERE p.tenant_id = ?1 ORDER BY p.active DESC, p.name ASC, p.id ASC`;
  const { results } = await db.prepare(query).bind(tenantId).all<ProfessionalRecord>();
  return (results || []).map((row) => hydrateProfessional(row, true));
}

export async function listBusinessDirectoryPeople(
  db: D1Database,
  tenantId: string,
  activeOnly = false,
): Promise<ProfessionalRecord[]> {
  const query = activeOnly
    ? `${businessPersonDirectorySelect} WHERE p.tenant_id = ?1 AND p.active = 1 ORDER BY p.position ASC, p.name ASC, p.id ASC`
    : `${businessPersonDirectorySelect} WHERE p.tenant_id = ?1 ORDER BY p.active DESC, p.position ASC, p.name ASC, p.id ASC`;
  const { results } = await db
    .prepare(query)
    .bind(tenantId)
    .all<ProfessionalRecord & { schedule_linked?: number }>();
  return (results || []).map(({ schedule_linked, ...row }) =>
    hydrateProfessional(row, schedule_linked === 1),
  );
}

export async function getProfessionalById(
  db: D1Database,
  tenantId: string,
  id: number,
): Promise<ProfessionalRecord | null> {
  const row = await db
    .prepare(`${personScheduleSelect} WHERE p.id = ?1 AND p.tenant_id = ?2`)
    .bind(id, tenantId)
    .first<ProfessionalRecord>();
  return row ? hydrateProfessional(row, true) : null;
}

export async function createBusinessPersonOnly(
  db: D1Database,
  tenantId: string,
  input: {
    name: string;
    roles?: readonly BusinessPersonRole[];
    croCrm?: string | null;
    active?: boolean;
  },
): Promise<number> {
  const result = await insertBusinessPersonStatement(db, tenantId, {
    name: input.name,
    roles: input.roles?.length ? input.roles : ['handoff'],
    professionalRegistry: input.croCrm,
    active: input.active,
  }).run();
  return result.meta?.last_row_id ?? 0;
}

export async function updateBusinessPersonOnly(
  db: D1Database,
  tenantId: string,
  id: number,
  updates: {
    name?: string;
    roles?: readonly BusinessPersonRole[];
    croCrm?: string | null;
    active?: boolean;
  },
): Promise<boolean> {
  const statement = updateBusinessPersonStatement(db, tenantId, id, {
    name: updates.name,
    roles: updates.roles,
    professionalRegistry: updates.croCrm,
    active: updates.active,
  });
  if (!statement) return false;
  const result = await statement.run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function deleteBusinessPersonOnly(
  db: D1Database,
  tenantId: string,
  id: number,
): Promise<boolean> {
  const result = await deleteBusinessPersonStatement(db, tenantId, id).run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function createProfessional(
  db: D1Database,
  tenantId: string,
  input: {
    name: string;
    croCrm?: string | null;
    workingDays?: number[];
    startHour?: string;
    endHour?: string;
    breakStart?: string | null;
    breakEnd?: string | null;
    dailyHoursJson?: string | null;
    catalogScope?: ProfessionalScope;
    color?: string;
    active?: boolean;
    roles?: readonly BusinessPersonRole[];
  },
): Promise<number> {
  const firstPerson = await db
    .prepare(
      `SELECT p.id, p.roles_json, s.person_id AS has_schedule,
         (SELECT COUNT(*) FROM business_people WHERE tenant_id = ?1) AS total
       FROM business_people p
       LEFT JOIN agenda_schedules s ON s.person_id = p.id AND s.tenant_id = p.tenant_id
       WHERE p.tenant_id = ?1
       ORDER BY p.position ASC, p.id ASC
       LIMIT 1`,
    )
    .bind(tenantId)
    .first<{
      id: number;
      roles_json: string | null;
      has_schedule: number | null;
      total: number;
    }>();
  const firstPersonIsResource =
    firstPerson && parseRolesJson(firstPerson.roles_json, ['resource']).includes('resource');
  if (
    firstPerson &&
    firstPerson.total === 1 &&
    firstPerson.has_schedule === null &&
    firstPersonIsResource
  ) {
    const ownerPersonId = firstPerson.id;
    const saved = await upsertProfessionalSchedule(db, tenantId, ownerPersonId, {
      name: input.name,
      croCrm: input.croCrm,
      workingDays:
        Array.isArray(input.workingDays) && input.workingDays.length > 0
          ? input.workingDays
          : [1, 2, 3, 4, 5],
      startHour: input.startHour || '08:00',
      endHour: input.endHour || '18:00',
      breakStart: input.breakStart,
      breakEnd: input.breakEnd,
      dailyHoursJson: input.dailyHoursJson,
      catalogScope: input.catalogScope,
      color: input.color,
      active: input.active,
      roles: input.roles,
    });
    if (saved) return ownerPersonId;
  }

  const workingDaysJson = JSON.stringify(
    Array.isArray(input.workingDays) && input.workingDays.length > 0
      ? input.workingDays
      : [1, 2, 3, 4, 5],
  );
  const insertPerson = insertBusinessPersonStatement(db, tenantId, {
    name: input.name,
    roles: input.roles,
    professionalRegistry: input.croCrm,
    active: input.active,
  });
  const insertSchedule = db
    .prepare(
      `INSERT INTO agenda_schedules
         (person_id, tenant_id, working_days, start_hour, end_hour, break_start, break_end, daily_hours_json, color, catalog_scope_json)
       VALUES (last_insert_rowid(), ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
    )
    .bind(
      tenantId,
      workingDaysJson,
      input.startHour || '08:00',
      input.endHour || '18:00',
      input.breakStart?.trim() || null,
      input.breakEnd?.trim() || null,
      input.dailyHoursJson ?? null,
      input.color || '#10b981',
      input.catalogScope ? JSON.stringify(input.catalogScope) : null,
    );
  const [personRes] = await db.batch([
    insertPerson,
    insertSchedule,
    refreshAgendaAfterProfessionalChange(db, tenantId),
  ]);
  return personRes?.meta?.last_row_id ?? 0;
}

export async function updateProfessional(
  db: D1Database,
  tenantId: string,
  id: number,
  updates: {
    name?: string;
    croCrm?: string | null;
    workingDays?: number[];
    startHour?: string;
    endHour?: string;
    breakStart?: string | null;
    breakEnd?: string | null;
    dailyHoursJson?: string | null;
    catalogScope?: ProfessionalScope;
    expectedCatalogScope?: { scope: string | null };
    expectedHours?: Pick<
      ProfessionalRecord,
      'start_hour' | 'end_hour' | 'break_start' | 'break_end'
    >;
    color?: string;
    active?: boolean;
    roles?: readonly BusinessPersonRole[];
  },
): Promise<boolean> {
  const scheduleSets: string[] = [];
  const scheduleBindings: (string | number | null)[] = [];
  let idx = 1;

  if (Array.isArray(updates.workingDays)) {
    scheduleSets.push(`working_days = ?${idx++}`);
    scheduleBindings.push(JSON.stringify(updates.workingDays));
  }
  if (typeof updates.startHour === 'string') {
    scheduleSets.push(`start_hour = ?${idx++}`);
    scheduleBindings.push(updates.startHour);
  }
  if (typeof updates.endHour === 'string') {
    scheduleSets.push(`end_hour = ?${idx++}`);
    scheduleBindings.push(updates.endHour);
  }
  if (typeof updates.breakStart !== 'undefined') {
    scheduleSets.push(`break_start = ?${idx++}`);
    scheduleBindings.push(updates.breakStart?.trim() || null);
  }
  if (typeof updates.breakEnd !== 'undefined') {
    scheduleSets.push(`break_end = ?${idx++}`);
    scheduleBindings.push(updates.breakEnd?.trim() || null);
  }
  if (typeof updates.dailyHoursJson !== 'undefined') {
    scheduleSets.push(`daily_hours_json = ?${idx++}`);
    scheduleBindings.push(updates.dailyHoursJson ?? null);
  }
  if (updates.catalogScope) {
    scheduleSets.push(`catalog_scope_json = ?${idx++}`);
    scheduleBindings.push(JSON.stringify(updates.catalogScope));
  }
  if (typeof updates.color === 'string' && updates.color.trim()) {
    scheduleSets.push(`color = ?${idx++}`);
    scheduleBindings.push(updates.color.trim());
  }

  const hasScheduleStep =
    scheduleSets.length > 0 || Boolean(updates.expectedCatalogScope || updates.expectedHours);
  const personUpdate = updateBusinessPersonStatement(
    db,
    tenantId,
    id,
    {
      name: updates.name,
      roles: updates.roles,
      professionalRegistry: updates.croCrm,
      active: updates.active,
    },
    { requirePreviousChange: hasScheduleStep },
  );

  if (scheduleSets.length === 0 && !personUpdate) return false;

  const statements: D1PreparedStatement[] = [];
  let primaryIndex = 0;

  if (hasScheduleStep) {
    if (scheduleSets.length === 0) {
      // Sem alteração direta no expediente, mas há trava otimista no expediente.
      scheduleSets.push('color = color');
    }
    const where = [`person_id = ?${idx++}`, `tenant_id = ?${idx++}`];
    scheduleBindings.push(id, tenantId);
    if (updates.expectedCatalogScope) {
      where.push(`catalog_scope_json IS ?${idx++}`);
      scheduleBindings.push(updates.expectedCatalogScope.scope);
    }
    if (updates.expectedHours) {
      const { start_hour, end_hour, break_start, break_end } = updates.expectedHours;
      where.push(
        `start_hour IS ?${idx++}`,
        `end_hour IS ?${idx++}`,
        `break_start IS ?${idx++}`,
        `break_end IS ?${idx++}`,
      );
      scheduleBindings.push(start_hour, end_hour, break_start, break_end);
    }
    statements.push(
      db
        .prepare(
          `UPDATE agenda_schedules SET ${scheduleSets.join(', ')} WHERE ${where.join(' AND ')}`,
        )
        .bind(...scheduleBindings),
    );
    primaryIndex = 0;
  }

  if (personUpdate) {
    if (statements.length === 0) primaryIndex = 0;
    statements.push(personUpdate);
  }

  statements.push(refreshAgendaAfterProfessionalChange(db, tenantId));

  const name = typeof updates.name === 'string' ? updates.name.trim() : '';
  if (name) {
    statements.push(
      db
        .prepare(`UPDATE appointments SET professional_name=?1
      WHERE professional_id=?2 AND tenant_id=?3 AND EXISTS (
        SELECT 1 FROM business_people WHERE id=?2 AND tenant_id=?3 AND name=?1
      )`)
        .bind(name, id, tenantId),
    );
  }

  const results = await db.batch(statements);
  return (results[primaryIndex]?.meta.changes ?? 0) > 0;
}

/** Cria ou atualiza o expediente de uma pessoa já existente em `business_people`. */
export async function upsertProfessionalSchedule(
  db: D1Database,
  tenantId: string,
  personId: number,
  input: {
    name?: string;
    croCrm?: string | null;
    workingDays: number[];
    startHour: string;
    endHour: string;
    breakStart?: string | null;
    breakEnd?: string | null;
    dailyHoursJson?: string | null;
    catalogScope?: ProfessionalScope;
    color?: string;
    active?: boolean;
    roles?: readonly BusinessPersonRole[];
  },
): Promise<boolean> {
  const workingDaysJson = JSON.stringify(
    input.workingDays.length > 0 ? input.workingDays : [1, 2, 3, 4, 5],
  );
  const upsertSchedule = db
    .prepare(
      `INSERT INTO agenda_schedules
         (person_id, tenant_id, working_days, start_hour, end_hour, break_start, break_end, daily_hours_json, color, catalog_scope_json)
       SELECT id, tenant_id, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
       FROM business_people
       WHERE id = ?1 AND tenant_id = ?2
       ON CONFLICT(person_id) DO UPDATE SET
         working_days = excluded.working_days,
         start_hour = excluded.start_hour,
         end_hour = excluded.end_hour,
         break_start = excluded.break_start,
         break_end = excluded.break_end,
         daily_hours_json = excluded.daily_hours_json,
         catalog_scope_json = COALESCE(excluded.catalog_scope_json, agenda_schedules.catalog_scope_json)`,
    )
    .bind(
      personId,
      tenantId,
      workingDaysJson,
      input.startHour,
      input.endHour,
      input.breakStart?.trim() || null,
      input.breakEnd?.trim() || null,
      input.dailyHoursJson ?? null,
      input.color || '#10b981',
      input.catalogScope ? JSON.stringify(input.catalogScope) : null,
    );
  const statements: D1PreparedStatement[] = [upsertSchedule];
  const personUpdate = updateBusinessPersonStatement(
    db,
    tenantId,
    personId,
    {
      name: input.name,
      roles: input.roles,
      professionalRegistry: input.croCrm,
      active: input.active,
    },
    { requirePreviousChange: true },
  );
  if (personUpdate) statements.push(personUpdate);
  statements.push(refreshAgendaAfterProfessionalChange(db, tenantId));
  const [saved] = await db.batch(statements);
  return (saved?.meta.changes ?? 0) > 0;
}

/** Peça de gravação do dono (`agenda`): atualiza `catalog_scope_json` no mesmo `batch` da gravação do item de catálogo. */
export function updateScheduleScopeForCatalogItemStatement(
  db: D1Database,
  tenantId: string,
  personId: number,
  scopeJson: string | null,
  itemId: string,
  revision: string,
): D1PreparedStatement {
  return db
    .prepare(`UPDATE agenda_schedules SET catalog_scope_json=?1
      WHERE tenant_id=?2 AND person_id=?3
        AND EXISTS (SELECT 1 FROM catalog_items WHERE tenant_id=?2 AND id=?4 AND revision=?5)`)
    .bind(scopeJson, tenantId, personId, itemId, revision);
}

/** Peça de gravação do dono (`agenda`): limpa `catalog_scope_json` no mesmo `batch` da exclusão do item de catálogo. */
export function updateScheduleScopeAfterCatalogDeleteStatement(
  db: D1Database,
  tenantId: string,
  personId: number,
  scopeJson: string | null,
  previousScopeJson: string | null,
  itemId: string,
): D1PreparedStatement {
  return db
    .prepare(`UPDATE agenda_schedules SET catalog_scope_json=?1
      WHERE tenant_id=?2 AND person_id=?3 AND catalog_scope_json IS ?4
        AND NOT EXISTS (SELECT 1 FROM catalog_items WHERE tenant_id=?2 AND id=?5)`)
    .bind(scopeJson, tenantId, personId, previousScopeJson, itemId);
}

export async function deleteProfessional(
  db: D1Database,
  tenantId: string,
  id: number,
): Promise<boolean> {
  const occupied = await db
    .prepare('SELECT id FROM appointment_blocks WHERE tenant_id=?1 AND professional_id=?2 LIMIT 1')
    .bind(tenantId, id)
    .first();
  const booked = await db
    .prepare('SELECT id FROM appointments WHERE tenant_id=?1 AND professional_id=?2 LIMIT 1')
    .bind(tenantId, id)
    .first();
  if (occupied || booked) throw new Error('PROFESSIONAL_IN_USE');
  try {
    const [result] = await db.batch([
      deleteBusinessPersonStatement(db, tenantId, id),
      refreshAgendaAfterProfessionalChange(db, tenantId),
    ]);
    return (result?.meta.changes ?? 0) > 0;
  } catch (error) {
    if (String(error).includes('FOREIGN KEY constraint failed'))
      throw new Error('PROFESSIONAL_IN_USE');
    throw error;
  }
}
