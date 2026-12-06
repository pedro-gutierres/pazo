import {
  catalogItemsJsonSql,
  catalogReady,
  catalogSelection,
  listCatalogItems,
  serviceIds,
} from '../catalog';
import { listProfessionals } from '../agenda';
import { pauseChannelAiAfterStatement } from '../attendance';
import { channelConfig, type SupportedChannel } from '../channels';
import { channelRuleIdSql } from './consultive-channel-repo';
import type { RuleDefinition, RuleSummary, ResolvedRule, AttendanceObjective } from './contract';
import { RuleInputError, validateRuleBehavior, validateRuleDefinition } from './validation';
import type { ChannelAttendanceConfig } from '../shared/types';
import { sameAttendanceSnapshot, type attendanceSnapshot } from './changes';

type RuleRow = Omit<RuleSummary, 'objective_type'> & {
  steps_json: string;
  behavior_json: string;
  professional_active: number;
};

export function ruleObjectiveFromSteps(steps: object): AttendanceObjective {
  if ('service_ids' in steps) return 'schedule_service';
  if ('products' in steps) return 'sell_link';
  if ('qualification_questions' in steps) return 'qualify_handoff';
  return 'support_triage';
}

export const ruleSummary = ({ id, name, steps, updated_at }: ResolvedRule): RuleSummary => ({
  id,
  name,
  objective_type: ruleObjectiveFromSteps(steps),
  updated_at,
});

export function ruleEditorDefinition({ steps, behavior }: ResolvedRule): RuleDefinition {
  return { steps, behavior, objective_type: ruleObjectiveFromSteps(steps) } as RuleDefinition;
}

function decode(row: RuleRow): ResolvedRule {
  const steps = JSON.parse(row.steps_json);
  const definition = validateRuleDefinition(ruleObjectiveFromSteps(steps), steps);
  return {
    id: row.id,
    name: row.name,
    updated_at: row.updated_at,
    steps: definition.steps,
    behavior: validateRuleBehavior(JSON.parse(row.behavior_json)),
    professional_active: row.professional_active === 1,
  };
}

export async function listRules(db: D1Database, tenantId: string) {
  const { results } = await db
    .prepare(`SELECT id,name,updated_at,CASE
        WHEN json_type(steps_json,'$.service_ids') IS 'array' THEN 'schedule_service'
        WHEN json_type(steps_json,'$.products') IS 'array' THEN 'sell_link'
        WHEN json_type(steps_json,'$.qualification_questions') IS 'array' THEN 'qualify_handoff'
        ELSE 'support_triage'
      END AS objective_type FROM rules WHERE tenant_id=?1 ORDER BY name COLLATE NOCASE,id`)
    .bind(tenantId)
    .all<RuleSummary>();
  return results;
}

const meetingModeSql = `json_type(r.steps_json,'$.qualification_questions')='array'
  AND json_extract(r.steps_json,'$.attendance_mode')='local_agenda_with_room_link'`;

export const allRuleClosersActiveSql = (steps: string, tenantId: string) => `NOT EXISTS (
  SELECT 1 FROM json_each(${steps},'$.professional_ids') closer WHERE NOT EXISTS (
    SELECT 1 FROM business_people p WHERE p.tenant_id=${tenantId} AND p.id=closer.value AND p.active=1))`;

const rowWithProfessional = `SELECT r.*, (${meetingModeSql}
  AND json_type(r.steps_json,'$.professional_ids')='array'
  AND json_array_length(r.steps_json,'$.professional_ids')>0
  AND ${allRuleClosersActiveSql('r.steps_json', 'r.tenant_id')}) AS professional_active FROM rules r`;

export async function findRule(db: D1Database, tenantId: string, id: string) {
  const row = await db
    .prepare(`${rowWithProfessional} WHERE r.tenant_id=?1 AND r.id=?2`)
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

export async function loadChannelRule(
  db: D1Database,
  tenantId: string,
  channels: Partial<Record<SupportedChannel, ChannelAttendanceConfig>>,
  channel: SupportedChannel,
) {
  const id = channelConfig(channels, channel).rule_id;
  if (!id) return null;
  return findRule(db, tenantId, id);
}

export async function loadWorkspaceRules(
  db: D1Database,
  tenantId: string,
  channels: Partial<Record<SupportedChannel, ChannelAttendanceConfig>>,
) {
  const whatsapp = channelConfig(channels, 'whatsapp').rule_id;
  const instagram = channelConfig(channels, 'instagram').rule_id;
  if (!whatsapp && !instagram) return { whatsapp: null, instagram: null };
  const first = whatsapp ? findRule(db, tenantId, whatsapp) : Promise.resolve(null);
  const second =
    instagram === whatsapp
      ? first
      : instagram
        ? findRule(db, tenantId, instagram)
        : Promise.resolve(null);
  const [wa, ig] = await Promise.all([first, second]);
  return { whatsapp: wa, instagram: ig };
}

export async function createRule(
  db: D1Database,
  tenantId: string,
  rule: ResolvedRule,
  expectedCatalogSnapshot?: string,
) {
  const result = await db
    .prepare(`INSERT INTO rules(id,tenant_id,name,steps_json,active,created_at,updated_at,behavior_json)
    SELECT ?1,?2,?3,?4,1,?5,?5,?6
    WHERE ${allRuleClosersActiveSql('?4', '?2')}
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
  channel: string;
  tenant: string;
  id: string;
  version: string;
  service?: string;
  professional?: string;
}) => {
  const { channel, tenant, id, version, service, professional } = options;
  return `EXISTS (SELECT 1 FROM rules r WHERE r.tenant_id=${tenant}.id AND r.id=${id} AND r.updated_at=${version}
    AND r.id=${channelRuleIdSql(channel, `${tenant}.id`)}
    AND ((json_type(r.steps_json,'$.service_ids')='array'
        ${service ? `AND ${service} IS NOT NULL AND EXISTS(SELECT 1 FROM json_each(r.steps_json,'$.service_ids') WHERE value=${service})` : ''})
      OR (${meetingModeSql}
        AND json_type(r.steps_json,'$.service_id')='text'
        AND json_type(r.steps_json,'$.professional_ids')='array'
        AND json_array_length(r.steps_json,'$.professional_ids')>0
        AND EXISTS (SELECT 1 FROM business_people p WHERE p.tenant_id=r.tenant_id AND p.active=1
          AND p.id IN (SELECT value FROM json_each(r.steps_json,'$.professional_ids'))${professional ? ` AND p.id=${professional}` : ''})
        ${service ? `AND ${service}=json_extract(r.steps_json,'$.service_id')` : ''})))`;
};

type AttendanceSnapshot = ReturnType<typeof attendanceSnapshot>;

/**
 * Exclui a regra, desvincula dos canais que a usam e pausa a IA desses canais, só se a
 * versão da regra e o estado do atendimento não mudaram desde a confirmação.
 */
export async function deleteRuleAndUnlink(
  db: D1Database,
  tenantId: string,
  previous: Pick<ResolvedRule, 'id' | 'updated_at'>,
  snapshot: AttendanceSnapshot,
  channels: { whatsapp: boolean; instagram: boolean },
) {
  const deleted = db
    .prepare(`DELETE FROM rules WHERE tenant_id=?1 AND id=?2 AND updated_at=?3
      AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND ${sameAttendanceSnapshot(4)})`)
    .bind(tenantId, previous.id, previous.updated_at, ...snapshot);
  const statements = [deleted];
  if (channels.whatsapp || channels.instagram)
    statements.push(
      pauseChannelAiAfterStatement(db, tenantId, {
        whatsapp: channels.whatsapp,
        instagram: channels.instagram ? 'all' : null,
      }),
    );
  const [result] = await db.batch(statements);
  return (result?.meta.changes ?? 0) > 0;
}

/**
 * Salva a regra editada e pausa a IA dos canais afetados, só se a versão da regra e o estado
 * do atendimento não mudaram desde a confirmação.
 */
export async function updateRuleAndPause(
  db: D1Database,
  tenantId: string,
  previous: Pick<ResolvedRule, 'id' | 'updated_at'>,
  rule: ResolvedRule,
  snapshot: AttendanceSnapshot,
  options: {
    stepsChanged: boolean;
    pauseWhatsApp: boolean;
    pauseInstagramAccountId: number | null;
  },
) {
  const statements = [
    db
      .prepare(`UPDATE rules SET name=?4,steps_json=?5,active=1,updated_at=?6,behavior_json=?7
        WHERE tenant_id=?1 AND id=?2 AND updated_at=?3
        ${options.stepsChanged ? `AND ${allRuleClosersActiveSql('?5', '?1')}` : ''}
        AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND ${sameAttendanceSnapshot(8)})`)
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
  if (options.pauseWhatsApp || options.pauseInstagramAccountId !== null)
    statements.push(
      pauseChannelAiAfterStatement(db, tenantId, {
        whatsapp: options.pauseWhatsApp,
        instagram: options.pauseInstagramAccountId,
      }),
    );
  const [result] = await db.batch(statements);
  return (result?.meta.changes ?? 0) > 0;
}
