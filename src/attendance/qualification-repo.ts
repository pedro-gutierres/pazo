import { channelSettingsJsonSql, parseChannelSettings, type SupportedChannel } from '../channels';
import { loadChannelRule, qualificationSteps, type ResolvedRule } from '../rules';
import type { ChannelReplyJob } from '../shared/types';
import { verticalUsesChannelRules } from '../shared/vertical-contract';

export type QualificationEvidence = {
  question_id: number;
  message_id: number;
  excerpt: string;
};

export function readQualification(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  rule: ResolvedRule,
) {
  return db
    .prepare(`SELECT question_id, message_id, excerpt FROM attendance_qualification_evidence
    WHERE tenant_id=?1 AND conversation_id=?2 AND rule_id=?3 AND rule_version=?4 ORDER BY question_id`)
    .bind(tenantId, conversationId, rule.id, rule.updated_at)
    .all<QualificationEvidence>();
}

// O gatilho `crm_qualifying_stage` leva conversas na etapa inicial (ou abre novo ciclo de ganhas)
// para a etapa Qualificando na mesma gravação.
export async function saveQualification(
  db: D1Database,
  job: ChannelReplyJob,
  rule: ResolvedRule,
  evidence: QualificationEvidence,
) {
  const saved = await db
    .prepare(`INSERT INTO attendance_qualification_evidence
    (tenant_id,conversation_id,rule_id,rule_version,question_id,message_id,excerpt)
    SELECT ?1,?2,?3,?4,?5,id,?7 FROM messages
    WHERE tenant_id=?1 AND conversation_id=?2 AND id=?6 AND direction='in'
      AND id<=?8 AND instr(body,?7)>0
    ON CONFLICT DO UPDATE SET message_id=excluded.message_id,excerpt=excluded.excerpt`)
    .bind(
      job.tenantId,
      job.conversationId,
      rule.id,
      rule.updated_at,
      evidence.question_id,
      evidence.message_id,
      evidence.excerpt,
      job.triggerMessageId,
    )
    .run();
  return Boolean(saved.meta.changes);
}

export async function conversationQualification(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  channel: SupportedChannel,
) {
  const row = await db
    .prepare(
      `SELECT t.vertical, ${channelSettingsJsonSql('t.id')} AS channels_json FROM tenants t WHERE t.id=?1`,
    )
    .bind(tenantId)
    .first<{ vertical: string; channels_json: string | null }>();
  if (!row || !verticalUsesChannelRules(row.vertical)) return [];
  const rule = await loadChannelRule(
    db,
    tenantId,
    parseChannelSettings(row.channels_json),
    channel,
  );
  const qualification = qualificationSteps(rule);
  if (!rule || !qualification) return [];
  const { results } = await readQualification(db, tenantId, conversationId, rule);
  return qualification.qualification_questions.map((question, index) => ({
    question,
    evidence: results.find(({ question_id }) => question_id === index + 1) ?? null,
  }));
}
