import type { FollowupAudit, FollowupAuditEntry } from './crm-contract';
import { splitTotal, totalColumn } from '../shared/list-total';
import {
  freeTextWindow,
  metaDay,
  scheduleFollowup,
  utcEpoch,
  type FollowupJob,
  type FollowupRule,
} from './followup-contract';

export const followupWorkspaceEnabled =
  "t.active=1 AND EXISTS (SELECT 1 FROM business_addons a WHERE a.tenant_id=t.id AND a.addon='followup')";

const cycleTables = `FROM conversations c JOIN tenants t ON t.id=c.tenant_id
  JOIN channel_accounts a ON a.id=c.channel_account_id AND a.tenant_id=c.tenant_id AND a.channel='whatsapp'
  JOIN crm_effective_stages s ON s.conversation_id=c.id
  JOIN messages anchor ON anchor.id=c.followup_anchor_msg_id AND anchor.conversation_id=c.id`;
const cycleGuard = `${followupWorkspaceEnabled} AND c.channel='whatsapp'
  AND a.status='connected' AND a.ai_enabled=1 AND a.waba_id IS NOT NULL AND c.followup_consent_waba_id=a.waba_id
  AND c.followup_consent_at IS NOT NULL AND c.ai_paused=0 AND c.followup_paused=0 AND c.followup_opt_out=0
  AND c.reply_scheduled_for IS NULL AND s.kind='open' AND anchor.provider_received_at=c.last_inbound_at
  AND NOT EXISTS(SELECT 1 FROM messages m WHERE m.conversation_id=c.id AND m.direction='in' AND m.status='received')`;
const stageGuard = `(json_array_length(r.allowed_stage_ids_json)=0 OR s.stage_id IN (SELECT value FROM json_each(r.allowed_stage_ids_json)))`;
const templateGuard = `(r.message_mode<>'meta_template' OR r.template_waba_id=a.waba_id)`;

export async function followupRules(db: D1Database, tenantId: string) {
  return (
    await db
      .prepare('SELECT * FROM followup_rules WHERE tenant_id=?1 ORDER BY position')
      .bind(tenantId)
      .all<FollowupRule>()
  ).results;
}

export async function planFollowup(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  anchor: number,
  base: number,
  after = -1,
  templatesOnly = false,
) {
  const [conversation, rules] = await Promise.all([
    db
      .prepare(
        'SELECT last_inbound_at FROM conversations WHERE id=?1 AND tenant_id=?2 AND followup_anchor_msg_id=?3',
      )
      .bind(conversationId, tenantId, anchor)
      .first<{ last_inbound_at: string }>(),
    followupRules(db, tenantId),
  ]);
  const inbound = utcEpoch(conversation?.last_inbound_at ?? null);
  if (!Number.isFinite(inbound)) return [];
  return rules
    .filter(
      (rule) =>
        rule.enabled &&
        rule.position > after &&
        (!templatesOnly || rule.window_mode === 'template_after_24h'),
    )
    .map((rule) => {
      const { when, outside } = scheduleFollowup(rule, inbound, base);
      return { id: crypto.randomUUID(), rule: rule.id, when, outside: outside ? 1 : 0 };
    });
}

export function enqueueFollowup(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  anchor: number,
  planned: Awaited<ReturnType<typeof planFollowup>>,
  now: number,
  source: { after: number; jobId?: string; replyLease?: string },
) {
  return db
    .prepare(`WITH candidates AS MATERIALIZED (
    SELECT json_extract(p.value,'$.id') AS id,r.id AS rule_id,r.position,r.window_mode,a.id AS account_id,a.connection_version,a.ai_version,
      json_extract(p.value,'$.when') AS due,json_extract(p.value,'$.outside') AS outside
    ${cycleTables} CROSS JOIN json_each(?4) p JOIN followup_rules r ON r.id=json_extract(p.value,'$.rule') AND r.tenant_id=c.tenant_id
    WHERE ${cycleGuard} AND ${stageGuard} AND ${templateGuard} AND r.enabled=1
    AND c.id=?1 AND c.tenant_id=?2 AND c.followup_anchor_msg_id=?3 AND r.position>?5
    AND NOT EXISTS (SELECT 1 FROM followup_jobs f WHERE f.conversation_id=c.id AND f.cycle_anchor_msg_id=?3 AND f.step_position>?5)
    AND CASE WHEN ?6 IS NOT NULL THEN EXISTS (SELECT 1 FROM followup_jobs previous
      JOIN followup_rules previous_rule ON previous_rule.id=previous.rule_id AND previous_rule.tenant_id=c.tenant_id
      WHERE previous.id=?6 AND previous.conversation_id=c.id
        AND previous.channel_account_id=a.id AND previous.connection_version=a.connection_version AND previous.ai_version=a.ai_version
        AND previous.stop_after_send=0 AND (previous.status='sent' OR (previous.status='canceled' AND previous.cancel_reason='outside_24h_window')))
      ELSE EXISTS (SELECT 1 FROM channel_reply_runs run WHERE run.conversation_id=c.id
        AND run.trigger_message_id=?3 AND run.lease_token=?7 AND run.terminal=0 AND run.confirmed_parts>0) END
    AND coalesce(c.followup_consent_at,'')<>''
  ), eligible AS MATERIALIZED (
    SELECT id,rule_id,position,due,account_id,connection_version,ai_version,CASE WHEN window_mode='within_24h' AND position>=(SELECT min(position) FROM candidates WHERE outside=1)
      THEN 1 ELSE outside END AS outside FROM candidates
  ) INSERT INTO followup_jobs(id,tenant_id,conversation_id,rule_id,cycle_anchor_msg_id,step_position,scheduled_for,status,
      cancel_reason,next_attempt_at,created_at,updated_at,channel_account_id,connection_version,ai_version)
  SELECT id,?2,?1,rule_id,?3,position,due,CASE WHEN outside=1 THEN 'canceled' ELSE 'pending' END,
    CASE WHEN outside=1 THEN 'outside_24h_window' END,due,?8,?8,account_id,connection_version,ai_version FROM eligible
  WHERE position<=coalesce((SELECT min(position) FROM eligible WHERE outside=0),4)
  ON CONFLICT(conversation_id,cycle_anchor_msg_id,step_position) DO NOTHING`)
    .bind(
      conversationId,
      tenantId,
      anchor,
      JSON.stringify(planned),
      source.after,
      source.jobId ?? null,
      source.replyLease ?? null,
      now,
    );
}

export interface FollowupContext extends FollowupRule {
  contact_id: string;
  contact_name: string | null;
  last_inbound_at: string;
  phone_number_id: string;
  waba_id: string;
}

export function followupContext(db: D1Database, job: FollowupJob) {
  return db
    .prepare(`SELECT r.*,COALESCE(ct.whatsapp_bsuid,ct.phone,c.external_contact_id) AS contact_id,
    ct.name AS contact_name,c.last_inbound_at,a.external_account_id AS phone_number_id,a.waba_id
    ${cycleTables} LEFT JOIN contacts ct ON ct.id=c.contact_id JOIN followup_rules r ON r.id=?4 AND r.tenant_id=c.tenant_id
    WHERE ${cycleGuard} AND ${stageGuard} AND ${templateGuard} AND r.enabled=1
    AND c.id=?1 AND c.tenant_id=?2 AND c.followup_anchor_msg_id=?3 AND a.id=?5 AND a.connection_version=?6 AND a.ai_version=?7`)
    .bind(
      job.conversation_id,
      job.tenant_id,
      job.cycle_anchor_msg_id,
      job.rule_id,
      job.channel_account_id,
      job.connection_version,
      job.ai_version,
    )
    .first<FollowupContext>();
}

export async function beginFollowupSend(
  db: D1Database,
  job: FollowupJob,
  now: number,
  inbound: string,
) {
  const result = await db
    .prepare(`UPDATE followup_jobs SET sending_at=?3,attempts=attempts+1,updated_at=?3
    WHERE id=?1 AND lease_token=?2 AND status='processing' AND sending_at IS NULL AND lease_until>?3
      AND EXISTS (SELECT 1 ${cycleTables} JOIN followup_rules r ON r.id=followup_jobs.rule_id AND r.tenant_id=c.tenant_id
        WHERE ${cycleGuard} AND ${stageGuard} AND ${templateGuard} AND r.enabled=1
          AND a.id=followup_jobs.channel_account_id AND a.connection_version=followup_jobs.connection_version AND a.ai_version=followup_jobs.ai_version
          AND c.id=followup_jobs.conversation_id AND c.tenant_id=followup_jobs.tenant_id
          AND c.followup_anchor_msg_id=followup_jobs.cycle_anchor_msg_id AND c.last_inbound_at=?4
          AND CASE r.window_mode WHEN 'within_24h' THEN ?3<=?5 ELSE ?3>?6 END)`)
    .bind(
      job.id,
      job.lease_token,
      now,
      inbound,
      utcEpoch(inbound) + freeTextWindow,
      utcEpoch(inbound) + metaDay,
    )
    .run();
  return result.meta.changes === 1;
}

/**
 * Substitui as etapas de follow-up e cancela os envios pendentes, só se o módulo continuar
 * ativo, as etapas de funil permitidas existirem e as etapas salvas não tiverem mudado.
 * Se alguma condição falhar, `crm_assert` interrompe o lote inteiro.
 */
export async function replaceFollowupRules(
  db: D1Database,
  tenant: { id: string; waba_id: string | null },
  previous: Pick<FollowupRule, 'id'>[],
  rules: FollowupRule[],
) {
  const allowed = [
    ...new Set(rules.flatMap((rule) => JSON.parse(rule.allowed_stage_ids_json) as string[])),
  ];
  const statements = [
    db
      .prepare(`INSERT INTO crm_assert(ok) SELECT EXISTS(SELECT 1 FROM tenants t WHERE t.id=?1 AND t.active=1
      AND (?2 IS NULL OR EXISTS (SELECT 1 FROM whatsapp_accounts w WHERE w.tenant_id=t.id AND w.waba_id=?2))
      AND EXISTS (SELECT 1 FROM business_addons a WHERE a.tenant_id=t.id AND a.addon='followup'))
      AND NOT EXISTS(SELECT 1 FROM json_each(?3) WHERE value NOT IN (SELECT id FROM crm_stages WHERE tenant_id=?1 AND kind='open'))
      AND coalesce((SELECT json_group_array(id) FROM (SELECT id FROM followup_rules WHERE tenant_id=?1 ORDER BY position)),'[]')=?4`)
      .bind(
        tenant.id,
        tenant.waba_id,
        JSON.stringify(allowed),
        JSON.stringify(previous.map((rule) => rule.id)),
      ),
    db
      .prepare(`UPDATE followup_jobs SET status=CASE WHEN sending_at IS NULL THEN 'canceled' ELSE status END,
      stop_after_send=1,cancel_reason='configuration_changed',updated_at=?2 WHERE tenant_id=?1 AND status IN ('pending','processing')`)
      .bind(tenant.id, Date.now()),
    db.prepare('DELETE FROM followup_rules WHERE tenant_id=?1').bind(tenant.id),
    ...rules.map((rule) =>
      db
        .prepare(`INSERT INTO followup_rules(id,tenant_id,position,enabled,delay_minutes,window_mode,message_mode,
      message_body,template_name,template_language,template_waba_id,template_params_json,allowed_stage_ids_json,active_hours_start,
      active_hours_end,active_days_json) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)`)
        .bind(
          rule.id,
          tenant.id,
          rule.position,
          rule.enabled,
          rule.delay_minutes,
          rule.window_mode,
          rule.message_mode,
          rule.message_body,
          rule.template_name,
          rule.template_language,
          rule.template_waba_id,
          rule.template_params_json,
          rule.allowed_stage_ids_json,
          rule.active_hours_start,
          rule.active_hours_end,
          rule.active_days_json,
        ),
    ),
  ];
  await db.batch(statements);
}

/** Os 30 próximos disparos e as 30 últimas execuções, cada lista com o total. */
export async function followupAudit(db: D1Database, tenantId: string): Promise<FollowupAudit> {
  const list = (condition: string, order: string) =>
    db
      .prepare(
        `SELECT j.id,j.conversation_id,j.step_position,j.scheduled_for,j.next_attempt_at,j.status,
        j.cancel_reason,j.attempts,j.last_error,j.sent_message_id,j.updated_at,ct.name AS contact_name,${totalColumn}
        FROM followup_jobs j JOIN conversations c ON c.id=j.conversation_id AND c.tenant_id=j.tenant_id
        LEFT JOIN contacts ct ON ct.id=c.contact_id
        WHERE j.tenant_id=?1 AND ${condition} ORDER BY ${order} LIMIT 30`,
      )
      .bind(tenantId)
      .all<FollowupAuditEntry & { total: number }>()
      .then(({ results }) => splitTotal(results));
  const [upcoming, recent] = await Promise.all([
    list("j.status IN ('pending','processing')", 'j.next_attempt_at,j.id'),
    list("j.status IN ('sent','failed','canceled')", 'j.updated_at DESC,j.id'),
  ]);
  return {
    upcoming: upcoming.items,
    upcoming_total: upcoming.total,
    recent: recent.items,
    recent_total: recent.total,
  };
}
