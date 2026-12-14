import {
  catalogItemsJsonSql,
  catalogReady,
  catalogSelection,
  listCatalogItems,
  serviceIds,
} from '../catalog';
import { listProfessionals } from '../agenda';
import { assertAttendanceConditionStatement, pauseAccountIdsStatement } from '../attendance';
import {
  allRuleClosersActiveSql,
  profileRuleIdSql,
  readConsultiveProfileRule,
  unlinkRuleFromProfilesStatement,
} from './consultive-channel-repo';
import { attendanceFormKind, type RuleSummary, type ResolvedRule } from './contract';
import {
  RuleInputError,
  validateRuleBehavior,
  validateRuleDefinition,
} from './rule-validation-contract';

type RuleRow = Omit<RuleSummary, 'kind'> & {
  steps_json: string;
  behavior_json: string;
  professional_active: number;
};

export const ruleSummary = ({ id, name, steps, updated_at }: ResolvedRule): RuleSummary => ({
  id,
  name,
  kind: attendanceFormKind(steps),
  updated_at,
});

function decode(row: RuleRow): ResolvedRule {
  const steps = JSON.parse(row.steps_json);
  const definition = validateRuleDefinition(steps);
  return {
    id: row.id,
    name: row.name,
    updated_at: row.updated_at,
    steps: definition.steps,
    behavior: validateRuleBehavior(JSON.parse(row.behavior_json)),
    professional_active: row.professional_active === 1,
  };
}

export const consultiveCatalogReferenceSql = `SELECT r.name AS name FROM rules r
  JOIN tenants t ON t.id=r.tenant_id AND t.vertical='consultive'
  WHERE r.tenant_id=?1 AND json_extract(r.steps_json,'$.service_id')=?2`;

export function consultiveConfiguredSql(tenant: string) {
  return `EXISTS (SELECT 1 FROM rules r WHERE r.tenant_id=${tenant}
    AND json_type(r.steps_json,'$.qualification_questions')='array')`;
}

export async function listRules(db: D1Database, tenantId: string) {
  const { results } = await db
    .prepare(`SELECT id,name,updated_at,'qualification' AS kind FROM rules
      WHERE tenant_id=?1 AND json_type(steps_json,'$.qualification_questions')='array'
      ORDER BY name COLLATE NOCASE,id`)
    .bind(tenantId)
    .all<RuleSummary>();
  return results;
}

const meetingModeSql = `json_type(r.steps_json,'$.qualification_questions')='array'
  AND json_extract(r.steps_json,'$.attendance_mode')='local_agenda_with_room_link'`;

const rowWithProfessional = `SELECT r.*, (${meetingModeSql}
  AND json_type(r.steps_json,'$.professional_ids')='array'
  AND json_array_length(r.steps_json,'$.professional_ids')>0
  AND ${allRuleClosersActiveSql('r.steps_json', 'r.tenant_id')}) AS professional_active FROM rules r`;

export async function findRule(db: D1Database, tenantId: string, id: string) {
  const row = await db
    .prepare(
      `${rowWithProfessional} WHERE r.tenant_id=?1 AND r.id=?2 AND json_type(r.steps_json,'$.qualification_questions')='array'`,
    )
    .bind(tenantId, id)
    .first<RuleRow>();
  if (!row) return null;
  const rule = decode(row);
  if (catalogSelection(rule)) {
    const [items, professionals] = await Promise.all([
      listCatalogItems(db, tenantId),
      serviceIds(rule) ? listProfessionals(db, tenantId, true) : undefined,
    ]);
    rule.catalog_ready = catalogReady(items, rule, professionals);
  }
  return rule;
}

export async function loadConsultiveRuleForProfile(
  db: D1Database,
  tenantId: string,
  attendanceId = 'default',
) {
  const binding = await readConsultiveProfileRule(db, tenantId, attendanceId);
  if (!binding) return null;
  const rule = await findRule(db, tenantId, binding.rule_id);
  if (!rule) return null;
  return { ...rule, allow_catalog_actions: binding.allow_catalog_actions };
}

export async function createRule(
  db: D1Database,
  tenantId: string,
  rule: ResolvedRule,
  expectedCatalogSnapshot?: string,
) {
  const result = await db
    .prepare(`INSERT INTO rules(id,tenant_id,name,steps_json,created_at,updated_at,behavior_json)
    SELECT ?1,?2,?3,?4,?5,?5,?6
    WHERE EXISTS (SELECT 1 FROM tenants t WHERE t.id=?2 AND t.vertical='consultive')
    AND json_type(?4,'$.qualification_questions')='array'
    AND ${allRuleClosersActiveSql('?4', '?2')}
    AND (?7 IS NULL OR ${catalogItemsJsonSql('?2')} IS ?7)`)
    .bind(
      rule.id,
      tenantId,
      rule.name,
      JSON.stringify(rule.steps),
      rule.updated_at,
      JSON.stringify(rule.behavior ?? {}),
      expectedCatalogSnapshot ?? null,
    )
    .run();
  if (!result.meta.changes)
    throw new RuleInputError(
      expectedCatalogSnapshot
        ? 'O catálogo mudou. Revise a seleção.'
        : 'Escolha closers ativos deste negócio.',
      expectedCatalogSnapshot ? 409 : 400,
    );
}

export function ruleReference(rule?: ResolvedRule | null) {
  if (!rule) return null;
  const base = [rule.id, rule.updated_at, rule.professional_active] as const;
  return rule.catalog_ready === undefined ? base : ([...base, rule.catalog_ready] as const);
}

export function ruleVersion(previous?: string) {
  const timestamp = previous
    ? Date.parse(previous.includes('T') ? previous : previous.replace(' ', 'T') + 'Z')
    : 0;
  return new Date(Math.max(Date.now(), timestamp + 1)).toISOString();
}

export const ruleCanScheduleSql = (options: {
  attendanceId: string;
  tenant: string;
  id: string;
  version: string;
  service?: string;
  professional?: string;
}) => {
  const { attendanceId, tenant, id, version, service, professional } = options;
  return `EXISTS (SELECT 1 FROM rules r WHERE r.tenant_id=${tenant}.id AND r.id=${id} AND r.updated_at=${version}
    AND r.id=${profileRuleIdSql(attendanceId, `${tenant}.id`)}
    AND ${meetingModeSql}
        AND json_type(r.steps_json,'$.service_id')='text'
        AND json_type(r.steps_json,'$.professional_ids')='array'
        AND json_array_length(r.steps_json,'$.professional_ids')>0
        AND EXISTS (SELECT 1 FROM business_people p WHERE p.tenant_id=r.tenant_id AND p.active=1
          AND p.id IN (SELECT value FROM json_each(r.steps_json,'$.professional_ids'))${professional ? ` AND p.id=${professional}` : ''})
        ${service ? `AND ${service}=json_extract(r.steps_json,'$.service_id')` : ''})`;
};

type AttendanceSnapshotValues = readonly unknown[];

/**
 * Exclui a regra, desvincula dos atendimentos que a usam e pausa a IA das contas afetadas,
 * só se a versão da regra e o estado do atendimento não mudaram desde a confirmação.
 */
export async function deleteRuleAndUnlink(
  db: D1Database,
  tenantId: string,
  previous: Pick<ResolvedRule, 'id' | 'updated_at'>,
  snapshot: AttendanceSnapshotValues,
  snapshotSql: string,
  pauseAccountIds: readonly number[],
) {
  const guard = assertAttendanceConditionStatement(
    db,
    `EXISTS (SELECT 1 FROM rules r JOIN tenants t ON t.id=r.tenant_id
      WHERE r.tenant_id=?1 AND r.id=?2 AND r.updated_at=?3 AND ${snapshotSql})`,
    [tenantId, previous.id, previous.updated_at, ...snapshot],
  );
  const statements: D1PreparedStatement[] = [
    guard,
    unlinkRuleFromProfilesStatement(db, tenantId, previous.id),
    db
      .prepare(`DELETE FROM rules WHERE tenant_id=?1 AND id=?2 AND updated_at=?3`)
      .bind(tenantId, previous.id, previous.updated_at),
  ];
  if (pauseAccountIds.length > 0) {
    statements.push(pauseAccountIdsStatement(db, tenantId, pauseAccountIds, false));
  }
  try {
    const results = await db.batch(statements);
    return (results[2]?.meta.changes ?? 0) > 0;
  } catch (error) {
    if (String(error).includes('ATTENDANCE_EDIT_CONFLICT')) return false;
    throw error;
  }
}

/**
 * Salva a regra editada e pausa a IA das contas afetadas, só se a versão da regra e o estado
 * do atendimento não mudaram desde a confirmação.
 */
export async function updateRuleAndPause(
  db: D1Database,
  tenantId: string,
  previous: Pick<ResolvedRule, 'id' | 'updated_at'>,
  rule: ResolvedRule,
  snapshot: AttendanceSnapshotValues,
  snapshotSql: string,
  options: {
    stepsChanged: boolean;
    pauseAccountIds: readonly number[];
  },
) {
  const statements: D1PreparedStatement[] = [
    db
      .prepare(`UPDATE rules SET name=?4,steps_json=?5,updated_at=?6,behavior_json=?7
        WHERE tenant_id=?1 AND id=?2 AND updated_at=?3
        ${options.stepsChanged ? `AND ${allRuleClosersActiveSql('?5', '?1')}` : ''}
        AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND ${snapshotSql})`)
      .bind(
        tenantId,
        previous.id,
        previous.updated_at,
        rule.name,
        JSON.stringify(rule.steps),
        rule.updated_at,
        JSON.stringify(rule.behavior ?? {}),
        ...snapshot,
      ),
  ];
  if (options.pauseAccountIds.length > 0) {
    statements.push(pauseAccountIdsStatement(db, tenantId, options.pauseAccountIds, true));
  }
  const [result] = await db.batch(statements);
  return (result?.meta.changes ?? 0) > 0;
}
