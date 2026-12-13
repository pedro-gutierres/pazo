export type BusinessPersonRole = 'resource' | 'handoff';

export interface BusinessPersonRecord {
  id: number;
  tenant_id: string;
  name: string;
  user_id: number | null;
  roles_json: string;
  professional_registry: string | null;
  position: number;
  active: number;
  created_at: string;
}

export function activePeopleCountSql(tenantExpr: string) {
  return `(SELECT COUNT(*) FROM business_people bp WHERE bp.tenant_id=${tenantExpr} AND bp.active=1)`;
}

/** Pessoas ativas com papel de recurso agendável (separa de atendentes sem escala). */
export function activeResourceCountSql(tenantExpr: string) {
  return `(SELECT COUNT(*) FROM business_people bp WHERE bp.tenant_id=${tenantExpr} AND bp.active=1 AND bp.roles_json LIKE '%"resource"%')`;
}

export function isTeamByPeopleCount(activePeopleCount: number): boolean {
  return activePeopleCount > 1;
}

export async function countActiveBusinessPeople(db: D1Database, tenantId: string): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS total FROM business_people WHERE tenant_id = ?1 AND active = 1')
    .bind(tenantId)
    .first<{ total: number }>();
  return Number(row?.total ?? 0);
}

export async function listBusinessPeople(
  db: D1Database,
  tenantId: string,
  activeOnly = false,
): Promise<BusinessPersonRecord[]> {
  const query = activeOnly
    ? 'SELECT * FROM business_people WHERE tenant_id = ?1 AND active = 1 ORDER BY position ASC, name ASC, id ASC'
    : 'SELECT * FROM business_people WHERE tenant_id = ?1 ORDER BY active DESC, position ASC, name ASC, id ASC';
  const { results } = await db.prepare(query).bind(tenantId).all<BusinessPersonRecord>();
  return results || [];
}

export async function getBusinessPersonById(
  db: D1Database,
  tenantId: string,
  id: number,
): Promise<BusinessPersonRecord | null> {
  return db
    .prepare('SELECT * FROM business_people WHERE id = ?1 AND tenant_id = ?2')
    .bind(id, tenantId)
    .first<BusinessPersonRecord>();
}

/** Peça de gravação do dono (`account`): insere uma pessoa do negócio. */
export function insertBusinessPersonStatement(
  db: D1Database,
  tenantId: string,
  input: {
    name: string;
    userId?: number | null;
    roles?: readonly BusinessPersonRole[];
    professionalRegistry?: string | null;
    position?: number;
    active?: boolean;
  },
): D1PreparedStatement {
  const roles = input.roles?.length ? [...new Set(input.roles)] : ['resource', 'handoff'];
  return db
    .prepare(
      `INSERT INTO business_people
         (tenant_id, name, user_id, roles_json, professional_registry, position, active)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
    )
    .bind(
      tenantId,
      input.name.trim(),
      input.userId ?? null,
      JSON.stringify(roles),
      input.professionalRegistry?.trim() || null,
      input.position ?? 0,
      input.active === false ? 0 : 1,
    );
}

/** Peça de gravação do dono (`account`): atualiza campos de `business_people`. */
export function updateBusinessPersonStatement(
  db: D1Database,
  tenantId: string,
  id: number,
  updates: {
    name?: string;
    userId?: number | null;
    roles?: readonly BusinessPersonRole[];
    professionalRegistry?: string | null;
    position?: number;
    active?: boolean;
  },
  options?: { requirePreviousChange?: boolean },
): D1PreparedStatement | null {
  const sets: string[] = [];
  const bindings: (string | number | null)[] = [];
  let idx = 1;

  if (typeof updates.name === 'string' && updates.name.trim()) {
    sets.push(`name = ?${idx++}`);
    bindings.push(updates.name.trim());
  }
  if (typeof updates.userId !== 'undefined') {
    sets.push(`user_id = ?${idx++}`);
    bindings.push(updates.userId ?? null);
  }
  if (updates.roles !== undefined) {
    sets.push(`roles_json = ?${idx++}`);
    bindings.push(JSON.stringify([...new Set(updates.roles)]));
  }
  if (typeof updates.professionalRegistry !== 'undefined') {
    sets.push(`professional_registry = ?${idx++}`);
    bindings.push(updates.professionalRegistry?.trim() || null);
  }
  if (typeof updates.position === 'number') {
    sets.push(`position = ?${idx++}`);
    bindings.push(updates.position);
  }
  if (typeof updates.active === 'boolean') {
    sets.push(`active = ?${idx++}`);
    bindings.push(updates.active ? 1 : 0);
  }
  if (sets.length === 0) return null;

  const idIdx = idx++;
  const tenantIdx = idx++;
  bindings.push(id, tenantId);
  const guard = options?.requirePreviousChange ? ' AND changes() = 1' : '';
  return db
    .prepare(
      `UPDATE business_people SET ${sets.join(', ')} WHERE id = ?${idIdx} AND tenant_id = ?${tenantIdx}${guard}`,
    )
    .bind(...bindings);
}

/** Peça de gravação do dono (`account`): remove uma pessoa do negócio. */
export function deleteBusinessPersonStatement(
  db: D1Database,
  tenantId: string,
  id: number,
): D1PreparedStatement {
  return db
    .prepare('DELETE FROM business_people WHERE id = ?1 AND tenant_id = ?2')
    .bind(id, tenantId);
}
