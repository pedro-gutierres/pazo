import type { SupportedChannel } from '../shared/types';

export const allRuleClosersActiveSql = (steps: string, tenantId: string) => `NOT EXISTS (
  SELECT 1 FROM json_each(${steps},'$.professional_ids') closer WHERE NOT EXISTS (
    SELECT 1 FROM business_people p WHERE p.tenant_id=${tenantId} AND p.id=closer.value AND p.active=1))`;

export interface ChannelConfigGuard {
  snapshot: readonly unknown[];
  snapshotSql: string;
  ruleId: string | null;
  ruleVersion: string | null;
  closersActive: boolean;
  pauseWhatsApp: boolean;
  pauseInstagramId: number | null;
}

export function channelRuleIdSql(channel: string, tenantId = 't.id') {
  return `(SELECT cr.rule_id FROM consultive_channel_rules cr
    WHERE cr.tenant_id=${tenantId} AND cr.channel=${channel})`;
}

export function channelAllowCatalogSql(channel: string, tenantId = 't.id') {
  return `EXISTS (SELECT 1 FROM consultive_channel_rules cr
    WHERE cr.tenant_id=${tenantId} AND cr.channel=${channel} AND cr.allow_catalog_actions=1)`;
}

export function upsertConsultiveChannelRuleStatement(
  db: D1Database,
  tenantId: string,
  channel: SupportedChannel,
  ruleId: string | null | undefined,
  allowCatalogActions: boolean | undefined,
  guard?: ChannelConfigGuard,
): D1PreparedStatement {
  const reviewed = guard
    ? `AND (?7 IS NULL OR EXISTS (
        SELECT 1 FROM rules r WHERE r.tenant_id=?1 AND r.id=?7 AND r.updated_at=?8
          AND (?9=0 OR ${allRuleClosersActiveSql('r.steps_json', '?1')})))
       AND ${guard.snapshotSql}`
    : '';
  return db
    .prepare(`INSERT INTO consultive_channel_rules
        (tenant_id,channel,rule_id,allow_catalog_actions,updated_at)
      SELECT ?1,?2,?3,?4,strftime('%Y-%m-%dT%H:%M:%fZ','now')
      FROM tenants t WHERE t.id=?1 AND t.vertical='consultive'
        AND (?3 IS NULL OR EXISTS (SELECT 1 FROM rules r WHERE r.tenant_id=?1 AND r.id=?3
          AND json_type(r.steps_json,'$.qualification_questions')='array'))
        ${reviewed}
      ON CONFLICT(tenant_id,channel) DO UPDATE SET
        rule_id=CASE WHEN ?5 THEN excluded.rule_id ELSE consultive_channel_rules.rule_id END,
        allow_catalog_actions=CASE WHEN ?6 THEN excluded.allow_catalog_actions
          ELSE consultive_channel_rules.allow_catalog_actions END,
        updated_at=excluded.updated_at`)
    .bind(
      tenantId,
      channel,
      ruleId ?? null,
      Number(allowCatalogActions === true),
      Number(ruleId !== undefined),
      Number(allowCatalogActions !== undefined),
      ...(guard
        ? [guard.ruleId, guard.ruleVersion, Number(guard.closersActive), ...guard.snapshot]
        : []),
    );
}
