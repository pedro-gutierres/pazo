export const allRuleClosersActiveSql = (steps: string, tenantId: string) => `NOT EXISTS (
  SELECT 1 FROM json_each(${steps},'$.professional_ids') closer WHERE NOT EXISTS (
    SELECT 1 FROM business_people p WHERE p.tenant_id=${tenantId} AND p.id=closer.value AND p.active=1))`;

export function profileRuleIdSql(attendanceIdExpr: string, tenantId = 't.id') {
  return `(SELECT cr.rule_id FROM consultive_attendance_rules cr
    WHERE cr.tenant_id=${tenantId} AND cr.attendance_id=${attendanceIdExpr})`;
}

export function profileAllowCatalogSql(attendanceIdExpr: string, tenantId = 't.id') {
  return `EXISTS (SELECT 1 FROM consultive_attendance_rules cr
    WHERE cr.tenant_id=${tenantId} AND cr.attendance_id=${attendanceIdExpr} AND cr.allow_catalog_actions=1)`;
}

export function consultiveProfileRulesJsonSql(tenantId = 't.id') {
  return `(SELECT json_group_array(json_object(
    'attendance_id',cr.attendance_id,
    'rule_id',cr.rule_id,
    'allow_catalog_actions',cr.allow_catalog_actions,
    'revision',cr.revision
  ) ORDER BY cr.attendance_id)
    FROM consultive_attendance_rules cr WHERE cr.tenant_id=${tenantId})`;
}

export interface ConsultiveProfileRuleRow {
  attendance_id: string;
  rule_id: string;
  allow_catalog_actions: boolean;
  revision: number;
  updated_at: string;
}

export async function listConsultiveProfileRulesForTenant(
  db: D1Database,
  tenantId: string,
): Promise<ConsultiveProfileRuleRow[]> {
  const { results } = await db
    .prepare(
      `SELECT attendance_id, rule_id, allow_catalog_actions, revision, updated_at
       FROM consultive_attendance_rules
       WHERE tenant_id=?1
       ORDER BY attendance_id ASC`,
    )
    .bind(tenantId)
    .all<{
      attendance_id: string;
      rule_id: string;
      allow_catalog_actions: number;
      revision: number;
      updated_at: string;
    }>();
  return results.map((row) => ({
    attendance_id: row.attendance_id,
    rule_id: row.rule_id,
    allow_catalog_actions: row.allow_catalog_actions === 1,
    revision: row.revision,
    updated_at: row.updated_at,
  }));
}

export async function readConsultiveProfileRule(
  db: D1Database,
  tenantId: string,
  attendanceId: string,
): Promise<{
  rule_id: string;
  allow_catalog_actions: boolean;
  revision: number;
  updated_at: string;
} | null> {
  const row = await db
    .prepare(
      `SELECT rule_id, allow_catalog_actions, revision, updated_at
       FROM consultive_attendance_rules
       WHERE tenant_id=?1 AND attendance_id=?2`,
    )
    .bind(tenantId, attendanceId)
    .first<{
      rule_id: string;
      allow_catalog_actions: number;
      revision: number;
      updated_at: string;
    }>();
  if (!row) return null;
  return {
    rule_id: row.rule_id,
    allow_catalog_actions: row.allow_catalog_actions === 1,
    revision: row.revision,
    updated_at: row.updated_at,
  };
}

export function upsertConsultiveProfileRuleStatement(
  db: D1Database,
  input: {
    tenantId: string;
    attendanceId: string;
    ruleId: string;
    allowCatalogActions: boolean;
    expectedProfileRevision: number;
  },
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO consultive_attendance_rules(tenant_id,attendance_id,rule_id,allow_catalog_actions,revision,updated_at)
       SELECT t.id,?2,?3,?4,1,strftime('%Y-%m-%dT%H:%M:%fZ','now')
       FROM tenants t
       JOIN attendance_profiles p ON p.tenant_id=t.id AND p.id=?2 AND p.revision=?5 AND p.archived_at IS NULL
       JOIN rules r ON r.tenant_id=t.id AND r.id=?3
       WHERE t.id=?1 AND t.active=1 AND t.vertical='consultive'
         AND json_type(r.steps_json,'$.qualification_questions')='array'
       ON CONFLICT(tenant_id,attendance_id) DO UPDATE SET
         rule_id=excluded.rule_id,
         allow_catalog_actions=excluded.allow_catalog_actions,
         revision=consultive_attendance_rules.revision+1,
         updated_at=excluded.updated_at`,
    )
    .bind(
      input.tenantId,
      input.attendanceId,
      input.ruleId,
      Number(input.allowCatalogActions),
      input.expectedProfileRevision,
    );
}

export function deleteConsultiveProfileRuleStatement(
  db: D1Database,
  tenantId: string,
  attendanceId: string,
  expectedProfileRevision: number,
): D1PreparedStatement {
  return db
    .prepare(
      `DELETE FROM consultive_attendance_rules
       WHERE tenant_id=?1 AND attendance_id=?2
         AND EXISTS (
           SELECT 1 FROM attendance_profiles p
           WHERE p.tenant_id=?1 AND p.id=?2 AND p.revision=?3 AND p.archived_at IS NULL
         )`,
    )
    .bind(tenantId, attendanceId, expectedProfileRevision);
}

export function unlinkRuleFromProfilesStatement(
  db: D1Database,
  tenantId: string,
  ruleId: string,
): D1PreparedStatement {
  return db
    .prepare(`DELETE FROM consultive_attendance_rules WHERE tenant_id=?1 AND rule_id=?2`)
    .bind(tenantId, ruleId);
}

export function copyConsultiveProfileRuleStatement(
  db: D1Database,
  tenantId: string,
  sourceAttendanceId: string,
  targetAttendanceId: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO consultive_attendance_rules
         (tenant_id,attendance_id,rule_id,allow_catalog_actions,revision,updated_at)
       SELECT tenant_id,?3,rule_id,allow_catalog_actions,1,strftime('%Y-%m-%dT%H:%M:%fZ','now')
       FROM consultive_attendance_rules
       WHERE tenant_id=?1 AND attendance_id=?2`,
    )
    .bind(tenantId, sourceAttendanceId, targetAttendanceId);
}
