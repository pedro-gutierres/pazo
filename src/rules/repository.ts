import { catalogReady, catalogSelection, serviceIds } from '../catalog/catalog';
import { listProfessionals } from '../agenda';
import { getTenantConfig } from '../account/business-repo';
import { channelConfig } from '../channels/core/config';
import type { Rule, RuleSummary, ResolvedRule } from './contract';
import { RuleInputError, validateRuleBehavior, validateRuleDefinition } from './validation';
import type { SupportedChannel } from '../channels/core/channels';
import type { BotConfig } from '../shared/types';
import { sameAttendanceSnapshot, type attendanceSnapshot } from './changes';

type RuleRow = RuleSummary & {
  active: number;
  steps_json: string;
  behavior_json: string;
  professional_active: number;
};

const summary = ({
  id,
  name,
  objective_type,
  updated_at,
}: Omit<RuleRow, 'steps_json' | 'behavior_json' | 'professional_active'>): RuleSummary => ({
  id,
  name,
  objective_type,
  updated_at,
});
export const ruleSummary = ({ id, name, objective_type, updated_at }: Rule): RuleSummary => ({
  id,
  name,
  objective_type,
  updated_at,
});

function decode(row: RuleRow): ResolvedRule {
  const definition = validateRuleDefinition(row.objective_type, JSON.parse(row.steps_json));
  return {
    ...summary(row),
    ...definition,
    behavior: validateRuleBehavior(JSON.parse(row.behavior_json)),
    professional_active: row.professional_active === 1,
  };
}

export async function listRules(db: D1Database, tenantId: string) {
  const { results } = await db
    .prepare(
      'SELECT id,name,objective_type,active,updated_at FROM rules WHERE tenant_id=?1 ORDER BY name COLLATE NOCASE,id',
    )
    .bind(tenantId)
    .all<Omit<RuleRow, 'steps_json' | 'behavior_json' | 'professional_active'>>();
  return results.map(summary);
}

const meetingModeSql = `r.objective_type='qualify_handoff'
  AND json_extract(r.steps_json,'$.attendance_mode')='local_agenda_with_room_link'`;

export const allRuleClosersActiveSql = (steps: string, tenantId: string) => `NOT EXISTS (
  SELECT 1 FROM json_each(${steps},'$.professional_ids') closer WHERE NOT EXISTS (
    SELECT 1 FROM professionals p WHERE p.tenant_id=${tenantId} AND p.id=closer.value AND p.active=1))`;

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
    const [config, professionals] = await Promise.all([
      getTenantConfig(db, tenantId),
      serviceIds(rule) ? listProfessionals(db, tenantId, true) : undefined,
    ]);
    rule.catalog_ready = Boolean(config && catalogReady(config, rule, professionals));
  }
  return rule;
}

export async function loadChannelRule(
  db: D1Database,
  tenantId: string,
  config: BotConfig,
  channel: SupportedChannel,
) {
  const id = channelConfig(config, channel).rule_id;
  if (!id) return null;
  return findRule(db, tenantId, id);
}

export async function loadWorkspaceRules(db: D1Database, tenantId: string, config: BotConfig) {
  const whatsapp = channelConfig(config, 'whatsapp').rule_id;
  const instagram = channelConfig(config, 'instagram').rule_id;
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
  expectedConfig?: string,
) {
  const result = await db
    .prepare(`INSERT INTO rules(id,tenant_id,name,objective_type,steps_json,active,created_at,updated_at,behavior_json)
    SELECT ?1,?2,?3,?4,?5,?6,?7,?7,?8
    WHERE ${allRuleClosersActiveSql('?5', '?2')}
    AND (?9 IS NULL OR EXISTS (SELECT 1 FROM tenants WHERE id=?2 AND bot_config IS ?9))`)
    .bind(
      rule.id,
      tenantId,
      rule.name,
      rule.objective_type,
      JSON.stringify(rule.steps),
      1,
      rule.updated_at,
      JSON.stringify(rule.behavior ?? {}),
      expectedConfig ?? null,
    )
    .run();
  if (!result.meta.changes)
    throw new RuleInputError(
      expectedConfig
        ? 'O catálogo mudou. Revise a seleção.'
        : 'Escolha closers ativos deste negócio.',
      expectedConfig ? 409 : 400,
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

export const channelRuleIdSql = (channel: string, config = 't.bot_config') =>
  `json_extract(${config},'$.channels.' || ${channel} || '.rule_id')`;

export const ruleInUseSql = (config: string, id: string) =>
  `(${channelRuleIdSql("'whatsapp'", config)} IS ${id} OR ${channelRuleIdSql("'instagram'", config)} IS ${id})`;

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
    AND r.id=${channelRuleIdSql(channel, tenant + '.bot_config')}
    AND ((r.objective_type='schedule_service'
        ${service ? `AND ${service} IS NOT NULL AND EXISTS(SELECT 1 FROM json_each(r.steps_json,'$.service_ids') WHERE value=${service})` : ''})
      OR (${meetingModeSql}
        AND json_type(r.steps_json,'$.service_id')='text'
        AND json_type(r.steps_json,'$.professional_ids')='array'
        AND json_array_length(r.steps_json,'$.professional_ids')>0
        AND EXISTS (SELECT 1 FROM professionals p WHERE p.tenant_id=r.tenant_id AND p.active=1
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
  previous: Pick<Rule, 'id' | 'updated_at'>,
  snapshot: AttendanceSnapshot,
  channels: { whatsapp: boolean; instagram: boolean },
) {
  const deleted = db
    .prepare(`DELETE FROM rules WHERE tenant_id=?1 AND id=?2 AND updated_at=?3
      AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND ${sameAttendanceSnapshot(4)})`)
    .bind(tenantId, previous.id, previous.updated_at, ...snapshot);
  const paths = [
    channels.whatsapp && "'$.channels.whatsapp.rule_id'",
    channels.instagram && "'$.channels.instagram.rule_id'",
  ].filter(Boolean);
  const configUpdate = paths.length ? `json_remove(bot_config,${paths.join(',')})` : 'bot_config';
  const statements = [
    deleted,
    db
      .prepare(`UPDATE tenants SET bot_config=${configUpdate},
        whatsapp_ai_enabled=CASE WHEN ?2 THEN 0 ELSE whatsapp_ai_enabled END,
        whatsapp_ai_version=whatsapp_ai_version + CASE WHEN ?2 THEN 1 ELSE 0 END
        WHERE id=?1 AND changes()=1`)
      .bind(tenantId, channels.whatsapp ? 1 : 0),
  ];
  if (channels.instagram)
    statements.push(
      db
        .prepare(`UPDATE channel_accounts SET ai_enabled=0,ai_version=ai_version+1
          WHERE tenant_id=?1 AND channel='instagram' AND changes()=1`)
        .bind(tenantId),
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
  previous: Pick<Rule, 'id' | 'updated_at'>,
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
      .prepare(`UPDATE rules SET name=?4,objective_type=?5,steps_json=?6,active=?7,updated_at=?8,behavior_json=?9
        WHERE tenant_id=?1 AND id=?2 AND updated_at=?3
        ${options.stepsChanged ? `AND ${allRuleClosersActiveSql('?6', '?1')}` : ''}
        AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND ${sameAttendanceSnapshot(10)})`)
      .bind(
        tenantId,
        previous.id,
        previous.updated_at,
        rule.name,
        rule.objective_type,
        JSON.stringify(rule.steps),
        1,
        rule.updated_at,
        JSON.stringify(rule.behavior ?? {}),
        ...snapshot,
      ),
  ];
  if (options.pauseWhatsApp)
    statements.push(
      db
        .prepare(`UPDATE tenants SET whatsapp_ai_enabled=0,whatsapp_ai_version=whatsapp_ai_version+1
          WHERE id=?1 AND changes()=1`)
        .bind(tenantId),
    );
  if (options.pauseInstagramAccountId !== undefined && options.pauseInstagramAccountId !== null)
    statements.push(
      db
        .prepare(`UPDATE channel_accounts SET ai_enabled=0,ai_version=ai_version+1
          WHERE tenant_id=?1 AND id=?2 AND changes()=1`)
        .bind(tenantId, options.pauseInstagramAccountId),
    );
  const [result] = await db.batch(statements);
  return (result?.meta.changes ?? 0) > 0;
}
