import type { ProfessionalRecord } from '../shared/types';
import type { ProfessionalScope } from '../catalog/catalog';
import { refreshAgendaAfterProfessionalChange } from './readiness';

export async function listProfessionals(
  db: D1Database,
  tenantId: string,
  activeOnly = false,
): Promise<ProfessionalRecord[]> {
  const query = activeOnly
    ? 'SELECT * FROM professionals WHERE tenant_id = ?1 AND active = 1 ORDER BY name ASC, id ASC'
    : 'SELECT * FROM professionals WHERE tenant_id = ?1 ORDER BY active DESC, name ASC, id ASC';
  const { results } = await db.prepare(query).bind(tenantId).all<ProfessionalRecord>();
  return results || [];
}

export async function getProfessionalById(
  db: D1Database,
  tenantId: string,
  id: number,
): Promise<ProfessionalRecord | null> {
  return db
    .prepare('SELECT * FROM professionals WHERE id = ?1 AND tenant_id = ?2')
    .bind(id, tenantId)
    .first<ProfessionalRecord>();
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
    procedures?: string[];
    catalogScope?: ProfessionalScope;
    color?: string;
    active?: boolean;
  },
): Promise<number> {
  const workingDaysJson = JSON.stringify(
    Array.isArray(input.workingDays) && input.workingDays.length > 0
      ? input.workingDays
      : [1, 2, 3, 4, 5],
  );
  const proceduresJson = JSON.stringify(Array.isArray(input.procedures) ? input.procedures : []);
  const insert = db
    .prepare(
      `INSERT INTO professionals
         (tenant_id, name, cro_crm, working_days, start_hour, end_hour, break_start, break_end, daily_hours_json, procedures_json, color, active, catalog_scope_json)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
    )
    .bind(
      tenantId,
      input.name.trim(),
      input.croCrm?.trim() || null,
      workingDaysJson,
      input.startHour || '08:00',
      input.endHour || '18:00',
      input.breakStart?.trim() || null,
      input.breakEnd?.trim() || null,
      input.dailyHoursJson ?? null,
      proceduresJson,
      input.color || '#10b981',
      input.active === false ? 0 : 1,
      input.catalogScope ? JSON.stringify(input.catalogScope) : null,
    );
  const [res] = await db.batch([insert, refreshAgendaAfterProfessionalChange(db, tenantId)]);
  return res.meta?.last_row_id ?? 0;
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
    procedures?: string[];
    catalogScope?: ProfessionalScope;
    expectedCatalogScope?: { scope: string | null; procedures: string };
    expectedHours?: Pick<
      ProfessionalRecord,
      'start_hour' | 'end_hour' | 'break_start' | 'break_end'
    >;
    color?: string;
    active?: boolean;
  },
): Promise<boolean> {
  const sets: string[] = [];
  const bindings: (string | number | null)[] = [];
  let idx = 1;

  if (typeof updates.name === 'string' && updates.name.trim()) {
    sets.push(`name = ?${idx}`);
    bindings.push(updates.name.trim());
    idx++;
  }
  if (typeof updates.croCrm !== 'undefined') {
    sets.push(`cro_crm = ?${idx++}`);
    bindings.push(updates.croCrm?.trim() || null);
  }
  if (Array.isArray(updates.workingDays)) {
    sets.push(`working_days = ?${idx++}`);
    bindings.push(JSON.stringify(updates.workingDays));
  }
  if (typeof updates.startHour === 'string') {
    sets.push(`start_hour = ?${idx++}`);
    bindings.push(updates.startHour);
  }
  if (typeof updates.endHour === 'string') {
    sets.push(`end_hour = ?${idx++}`);
    bindings.push(updates.endHour);
  }
  if (typeof updates.breakStart !== 'undefined') {
    sets.push(`break_start = ?${idx++}`);
    bindings.push(updates.breakStart?.trim() || null);
  }
  if (typeof updates.breakEnd !== 'undefined') {
    sets.push(`break_end = ?${idx++}`);
    bindings.push(updates.breakEnd?.trim() || null);
  }
  if (typeof updates.dailyHoursJson !== 'undefined') {
    sets.push(`daily_hours_json = ?${idx++}`);
    bindings.push(updates.dailyHoursJson ?? null);
  }
  if (Array.isArray(updates.procedures)) {
    sets.push(`procedures_json = ?${idx++}`);
    bindings.push(JSON.stringify(updates.procedures));
  }
  if (updates.catalogScope || Array.isArray(updates.procedures)) {
    sets.push(`catalog_scope_json = ?${idx++}`);
    bindings.push(updates.catalogScope ? JSON.stringify(updates.catalogScope) : null);
  }
  if (typeof updates.color === 'string' && updates.color.trim()) {
    sets.push(`color = ?${idx++}`);
    bindings.push(updates.color.trim());
  }
  if (typeof updates.active === 'boolean') {
    sets.push(`active = ?${idx++}`);
    bindings.push(updates.active ? 1 : 0);
  }

  if (sets.length === 0) return false;

  const where = [`id = ?${idx++}`, `tenant_id = ?${idx++}`];
  bindings.push(id, tenantId);
  if (updates.expectedCatalogScope) {
    where.push(`catalog_scope_json IS ?${idx++}`, `procedures_json IS ?${idx++}`);
    bindings.push(updates.expectedCatalogScope.scope, updates.expectedCatalogScope.procedures);
  }
  if (updates.expectedHours) {
    const { start_hour, end_hour, break_start, break_end } = updates.expectedHours;
    where.push(
      `start_hour IS ?${idx++}`,
      `end_hour IS ?${idx++}`,
      `break_start IS ?${idx++}`,
      `break_end IS ?${idx++}`,
    );
    bindings.push(start_hour, end_hour, break_start, break_end);
  }
  const update = db
    .prepare(`UPDATE professionals SET ${sets.join(', ')} WHERE ${where.join(' AND ')}`)
    .bind(...bindings);
  const name = typeof updates.name === 'string' ? updates.name.trim() : '';
  const statements = [update, refreshAgendaAfterProfessionalChange(db, tenantId)];
  if (name) {
    statements.push(
      db
        .prepare(`UPDATE appointments SET professional_name=?1
      WHERE professional_id=?2 AND tenant_id=?3 AND EXISTS (
        SELECT 1 FROM professionals WHERE id=?2 AND tenant_id=?3 AND name=?1
      )`)
        .bind(name, id, tenantId),
    );
  }
  const [result] = await db.batch(statements);
  return result.meta.changes > 0;
}

export async function deleteProfessional(
  db: D1Database,
  tenantId: string,
  id: number,
): Promise<void> {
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
    await db.batch([
      db.prepare('DELETE FROM professionals WHERE id = ?1 AND tenant_id = ?2').bind(id, tenantId),
      refreshAgendaAfterProfessionalChange(db, tenantId),
    ]);
  } catch (error) {
    if (String(error).includes('FOREIGN KEY constraint failed'))
      throw new Error('PROFESSIONAL_IN_USE');
    throw error;
  }
}
