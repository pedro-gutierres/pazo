import { enqueueFollowup, normalizedTag, planFollowup } from '../../crm';
import type { ChannelReplyJob } from '../../shared/types';
import { aiResumeAt } from '../core/ai-auto-resume';

export {
  claimMedia,
  completeMedia,
  pendingReplyImages,
  pendingReplyMessages,
  recordInstagramInbound,
  recordWhatsAppInbound,
  releaseMedia,
  type InboundRow,
} from './whatsapp-inbound-repo';

const LEASE_MS = 120_000;

export type MeetingOffer = {
  ruleId: string;
  ruleVersion: string;
  scheduledAt: string;
  professionalId: number;
  agreedAt?: number;
};

export async function lastMeetingOffer(
  db: D1Database,
  job: ChannelReplyJob,
  replyEpoch: number,
  ruleId: string,
  ruleVersion: string,
) {
  const stored = await db
    .prepare(`WITH latest AS (
      SELECT json_extract(delivery_json,'$.meetingOffer') AS offer FROM whatsapp_reply_runs
      WHERE conversation_id=?1 AND trigger_message_id<?2 AND reply_epoch=?3 AND terminal=1 AND confirmed_parts>0
        AND json_extract(delivery_json,'$.meetingOffer.ruleId')=?4 AND json_extract(delivery_json,'$.meetingOffer.ruleVersion')=?5
      ORDER BY trigger_message_id DESC LIMIT 1)
    SELECT offer FROM latest WHERE NOT EXISTS (SELECT 1 FROM appointments a
      WHERE a.tenant_id=?6 AND a.origin_conversation_id=?1 AND a.ai_rule_revision=json_array(?4,?5)
        AND a.scheduled_at=json_extract(latest.offer,'$.scheduledAt') AND a.professional_id=json_extract(latest.offer,'$.professionalId')
        AND a.ai_reply_key<>?7)`)
    .bind(
      job.conversationId,
      job.triggerMessageId,
      replyEpoch,
      ruleId,
      ruleVersion,
      job.tenantId,
      replyKey(job),
    )
    .first<string>('offer');
  return stored ? (JSON.parse(stored) as MeetingOffer) : null;
}

export const replyKey = (job: ChannelReplyJob) =>
  `reply:${job.conversationId}:${job.triggerMessageId}`;

export async function releaseCanceledReplyUsage(db: D1Database, job: ChannelReplyJob) {
  await db
    .prepare(`UPDATE plan_usage SET status='released' WHERE tenant_id=?1 AND status='reserved'
    AND (request_id=?2 OR (metric='images' AND instr(request_id,?2||':image:')=1))
    AND EXISTS (SELECT 1 FROM whatsapp_reply_runs WHERE conversation_id=?3 AND trigger_message_id=?4 AND terminal=1)`)
    .bind(job.tenantId, replyKey(job), job.conversationId, job.triggerMessageId)
    .run();
}

export type ReplyRun = {
  lease_token: string;
  reply_epoch: number;
  delivery_json: string | null;
  confirmed_parts: number;
  sending_part: number | null;
};

export async function claimReply(
  db: D1Database,
  job: ChannelReplyJob,
): Promise<ReplyRun | 'done' | null> {
  const now = Date.now(),
    lease = crypto.randomUUID();
  const [, result] = await db.batch([
    db
      .prepare(`INSERT OR IGNORE INTO whatsapp_reply_runs(conversation_id,trigger_message_id,reply_epoch,updated_at)
      SELECT id,?2,reply_epoch,?3 FROM conversations WHERE id=?1
        AND last_inbound_msg_id=?2 AND reply_scheduled_for<=?3 AND ai_paused=0`)
      .bind(job.conversationId, job.triggerMessageId, now),
    db
      .prepare(`UPDATE whatsapp_reply_runs SET lease_token=?3,lease_until=?4,updated_at=?5
      WHERE conversation_id=?1 AND trigger_message_id=?2 AND terminal=0 AND lease_until<=?5
      AND NOT EXISTS (SELECT 1 FROM whatsapp_reply_runs other WHERE other.conversation_id=?1
        AND other.trigger_message_id<>?2 AND other.terminal=0 AND other.lease_until>?5)`)
      .bind(job.conversationId, job.triggerMessageId, lease, now + LEASE_MS, now),
  ]);
  const current = await db
    .prepare(`SELECT terminal,lease_token,reply_epoch,delivery_json,confirmed_parts,sending_part
    FROM whatsapp_reply_runs WHERE conversation_id=?1 AND trigger_message_id=?2`)
    .bind(job.conversationId, job.triggerMessageId)
    .first<ReplyRun & { terminal: number }>();
  if (current?.terminal) return 'done';
  return result?.meta.changes && current?.lease_token === lease ? current : null;
}

function ownsRun() {
  return `EXISTS (SELECT 1 FROM whatsapp_reply_runs WHERE conversation_id=?1 AND trigger_message_id=?2
    AND lease_token=?3 AND terminal=0)`;
}

export function saveReplyDelivery(
  db: D1Database,
  job: ChannelReplyJob,
  run: ReplyRun,
  delivery: string,
) {
  return db
    .prepare(`UPDATE whatsapp_reply_runs SET delivery_json=?4,updated_at=?5,lease_until=?6
    WHERE conversation_id=?1 AND trigger_message_id=?2 AND lease_token=?3 AND terminal=0`)
    .bind(
      job.conversationId,
      job.triggerMessageId,
      run.lease_token,
      delivery,
      Date.now(),
      Date.now() + LEASE_MS,
    )
    .run();
}

export async function saveReplyFailureNotice(
  db: D1Database,
  job: ChannelReplyJob,
  run: ReplyRun,
  delivery: string,
  rejectedPart: number | null,
) {
  const now = Date.now();
  const result = await db
    .prepare(`UPDATE whatsapp_reply_runs SET delivery_json=?4,sending_part=NULL,updated_at=?6,lease_until=?7
    WHERE conversation_id=?1 AND trigger_message_id=?2 AND lease_token=?3 AND terminal=0
    AND confirmed_parts=0 AND sending_part IS ?5`)
    .bind(
      job.conversationId,
      job.triggerMessageId,
      run.lease_token,
      delivery,
      rejectedPart,
      now,
      now + LEASE_MS,
    )
    .run();
  return result.meta.changes > 0;
}

export async function beginReplyPart(
  db: D1Database,
  job: ChannelReplyJob,
  run: ReplyRun,
  part: number,
  catalogConfig?: string,
) {
  const result = await db
    .prepare(`UPDATE whatsapp_reply_runs SET sending_part=?4,lease_until=?5
    WHERE conversation_id=?1 AND trigger_message_id=?2 AND lease_token=?3 AND terminal=0
    AND sending_part IS NULL AND confirmed_parts=?4
    AND EXISTS (SELECT 1 FROM conversations c JOIN tenants t ON t.id=c.tenant_id WHERE c.id=?1
      AND c.last_inbound_msg_id=?2 AND c.reply_scheduled_for IS NOT NULL AND c.ai_paused=0
      AND c.reply_epoch=whatsapp_reply_runs.reply_epoch AND t.active=1 AND (?10 IS NULL OR t.bot_config IS ?10)
      AND c.channel=?7 AND ((?7='whatsapp' AND t.phone_number_id=?6 AND t.whatsapp_ai_enabled=1) OR (?7='instagram' AND EXISTS (
        SELECT 1 FROM channel_accounts a WHERE a.id=c.channel_account_id AND a.tenant_id=t.id AND a.channel=c.channel
          AND a.external_account_id=?6 AND a.status='connected' AND a.ai_enabled=1 AND a.connection_version=?8 AND a.id=?9))))`)
    .bind(
      job.conversationId,
      job.triggerMessageId,
      run.lease_token,
      part,
      Date.now() + LEASE_MS,
      job.channel === 'instagram' ? job.externalAccountId : job.phoneNumberId,
      job.channel ?? 'whatsapp',
      job.channel === 'instagram' ? job.connectionVersion : null,
      job.channel === 'instagram' ? job.channelAccountId : null,
      catalogConfig ?? null,
    )
    .run();
  return result.meta.changes > 0;
}

export async function confirmReplyPart(
  db: D1Database,
  job: ChannelReplyJob,
  run: ReplyRun,
  part: number,
  externalId: string,
  body: string,
  options: { voiceKey?: string; chargeUsage?: false } = {},
) {
  const { voiceKey, chargeUsage = true } = options;
  const statements = [
    db
      .prepare(`INSERT OR IGNORE INTO messages(tenant_id,channel,channel_account_id,conversation_id,external_contact_id,
        direction,wa_message_id,external_message_id,body,status,media_key,media_mime,media_type)
      SELECT tenant_id,channel,channel_account_id,id,external_contact_id,
        'out',CASE WHEN channel='whatsapp' THEN ?4 END,?4,?5,'sent',
        ?6,CASE WHEN ?6 IS NOT NULL THEN 'audio/mpeg' END,CASE WHEN ?6 IS NOT NULL THEN 'audio' END
      FROM conversations WHERE id=?1 AND ${ownsRun()}`)
      .bind(
        job.conversationId,
        job.triggerMessageId,
        run.lease_token,
        externalId,
        body,
        voiceKey ?? null,
      ),
    db
      .prepare(`UPDATE whatsapp_reply_runs SET sending_part=NULL,confirmed_parts=?4,last_confirmed_at=?5,updated_at=?5
      WHERE conversation_id=?1 AND trigger_message_id=?2 AND lease_token=?3 AND terminal=0`)
      .bind(job.conversationId, job.triggerMessageId, run.lease_token, part + 1, Date.now()),
  ];
  if (chargeUsage) {
    statements.push(
      db
        .prepare(`UPDATE plan_usage SET status='completed' WHERE tenant_id=?4 AND request_id=?5 AND status='reserved'
      AND (metric='responses' OR (?6=1 AND metric='voice')) AND ${ownsRun()}`)
        .bind(
          job.conversationId,
          job.triggerMessageId,
          run.lease_token,
          job.tenantId,
          replyKey(job),
          voiceKey ? 1 : 0,
        ),
    );
  }
  const [, result] = await db.batch(statements);
  return (result?.meta.changes ?? 0) > 0;
}

export async function retryReply(
  db: D1Database,
  job: ChannelReplyJob,
  run: ReplyRun,
  definitelyUnsent = false,
) {
  await db
    .prepare(`UPDATE whatsapp_reply_runs SET lease_until=0,lease_token=NULL,
    sending_part=CASE WHEN ?4=1 THEN NULL ELSE sending_part END
    WHERE conversation_id=?1 AND trigger_message_id=?2 AND lease_token=?3 AND terminal=0`)
    .bind(job.conversationId, job.triggerMessageId, run.lease_token, definitelyUnsent ? 1 : 0)
    .run();
}

export async function finishReply(
  db: D1Database,
  job: ChannelReplyJob,
  run: ReplyRun,
  options: {
    throughTrigger: boolean;
    handoff?: string;
    supportHandoff?: boolean;
    confirmed?: boolean;
    tags?: string[];
    followup?: boolean;
    technicalPause?: string;
    uncertainDelivery?: boolean;
  },
) {
  const now = Date.now();
  const statements = [];
  const confirmedAt =
    job.channel !== 'instagram' && options.confirmed && options.followup && !options.handoff
      ? await db
          .prepare(
            `SELECT last_confirmed_at FROM whatsapp_reply_runs WHERE conversation_id=?1 AND trigger_message_id=?2 AND lease_token=?3`,
          )
          .bind(job.conversationId, job.triggerMessageId, run.lease_token)
          .first<number>('last_confirmed_at')
      : null;
  const planned =
    confirmedAt !== null
      ? await planFollowup(db, job.tenantId, job.conversationId, job.triggerMessageId, confirmedAt)
      : [];
  const pauseReason = options.technicalPause ?? options.handoff;
  if (pauseReason) {
    const occurredAt = new Date(now).toISOString();
    const pauseGuard = `id=?1 AND tenant_id=?4 AND ai_paused=0 AND reply_epoch=?5 AND ${ownsRun()}
      ${options.technicalPause && !options.uncertainDelivery ? 'AND last_inbound_msg_id=?2 AND reply_scheduled_for IS NOT NULL' : ''}`;
    const pauseBindings = [
      job.conversationId,
      job.triggerMessageId,
      run.lease_token,
      job.tenantId,
      run.reply_epoch,
      occurredAt,
    ] as const;
    if (options.handoff && !options.supportHandoff) {
      statements.push(
        db
          .prepare(`INSERT INTO tracking_events(tenant_id,conversation_id,event_key,occurred_at,webhook_event,capi_event,capi_flag)
        SELECT tenant_id,id,'handoff:'||id||':'||?2,?6,'ai.handoff','QualifiedLead','qualified_on_handoff'
        FROM conversations WHERE ${pauseGuard}`)
          .bind(...pauseBindings),
      );
    }
    statements.push(
      db
        .prepare(`UPDATE conversations SET handoff_reason=?7,handoff_at=?6,ai_paused=1,reply_scheduled_for=NULL,
          ai_resume_at=?8,ai_auto_resumed_at=NULL
        WHERE ${pauseGuard}`)
        // Pausa técnica (falha de envio) exige revisão; só a transferência volta sozinha.
        .bind(...pauseBindings, pauseReason, options.technicalPause ? null : aiResumeAt(now)),
    );
  }
  if (options.throughTrigger) {
    statements.push(
      db
        .prepare(`UPDATE messages SET status='answered'
      WHERE conversation_id=?1 AND tenant_id=?4 AND direction='in' AND status='received'
        AND (id<=?2 OR EXISTS (SELECT 1 FROM conversations WHERE id=?1 AND ai_paused=1 AND handoff_at=?5))
        AND ${ownsRun()} ${options.technicalPause ? 'AND changes()=1' : ''}`)
        .bind(
          job.conversationId,
          job.triggerMessageId,
          run.lease_token,
          job.tenantId,
          new Date(now).toISOString(),
        ),
    );
  }
  if (!options.technicalPause) {
    statements.push(
      db
        .prepare(
          `UPDATE conversations SET reply_scheduled_for=NULL WHERE id=?1 AND last_inbound_msg_id=?2 AND ${ownsRun()}`,
        )
        .bind(job.conversationId, job.triggerMessageId, run.lease_token),
    );
  }
  if (options.confirmed && !options.supportHandoff) {
    statements.push(
      db
        .prepare(`WITH next_stage AS MATERIALIZED (SELECT candidate.id FROM crm_stages candidate
      JOIN crm_effective_stages current ON current.conversation_id=?1 AND current.is_default_initial=1
      JOIN crm_stages initial ON initial.id=current.stage_id
      WHERE candidate.tenant_id=?4 AND candidate.kind='open' AND candidate.position>initial.position
        AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=?4)
      ORDER BY candidate.position,candidate.id LIMIT 1)
      UPDATE conversations SET crm_stage_id=coalesce((SELECT id FROM next_stage),crm_stage_id),crm_ai_replied=1,
        stage_updated_at=CASE WHEN EXISTS(SELECT 1 FROM next_stage) THEN datetime('now') ELSE stage_updated_at END
      WHERE id=?1 AND tenant_id=?4 AND crm_ai_replied=0 AND reply_epoch=?5 AND ${ownsRun()}
        AND EXISTS (SELECT 1 FROM whatsapp_reply_runs WHERE conversation_id=?1 AND trigger_message_id=?2 AND confirmed_parts>0)`)
        .bind(
          job.conversationId,
          job.triggerMessageId,
          run.lease_token,
          job.tenantId,
          run.reply_epoch,
        ),
    );
    const tags = [
      ...new Set(
        options.tags?.map(normalizedTag).filter((tag): tag is string => Boolean(tag)) ?? [],
      ),
    ].slice(0, 3);
    if (tags.length)
      statements.push(
        db
          .prepare(`INSERT INTO crm_tags(id,tenant_id,name,source)
        SELECT lower(hex(randomblob(16))),?4,value,'ai' FROM json_each(?5)
        WHERE ${ownsRun()} AND EXISTS(SELECT 1 FROM crm_workspaces WHERE id=?4)
        ON CONFLICT(tenant_id,name) DO NOTHING`)
          .bind(
            job.conversationId,
            job.triggerMessageId,
            run.lease_token,
            job.tenantId,
            JSON.stringify(tags),
          ),
        db
          .prepare(`INSERT INTO conversation_tags(tenant_id,conversation_id,tag_id,applied_by)
        SELECT ?4,?1,id,'ai' FROM crm_tags WHERE tenant_id=?4 AND name IN (SELECT value FROM json_each(?5))
          AND ${ownsRun()} AND EXISTS(SELECT 1 FROM crm_workspaces WHERE id=?4)
        ON CONFLICT(conversation_id,tag_id) DO NOTHING`)
          .bind(
            job.conversationId,
            job.triggerMessageId,
            run.lease_token,
            job.tenantId,
            JSON.stringify(tags),
          ),
      );
    if (planned.length)
      statements.push(
        enqueueFollowup(db, job.tenantId, job.conversationId, job.triggerMessageId, planned, now, {
          after: -1,
          replyLease: run.lease_token,
        }),
      );
  }
  statements.push(
    db
      .prepare(
        `UPDATE plan_usage SET status='released' WHERE tenant_id=?4 AND status='reserved' AND ${ownsRun()}
        AND (request_id=?5 OR (metric='images' AND instr(request_id,?5||':image:')=1))`,
      )
      .bind(job.conversationId, job.triggerMessageId, run.lease_token, job.tenantId, replyKey(job)),
    db
      .prepare(`UPDATE whatsapp_reply_runs SET terminal=1,lease_token=NULL,lease_until=0,
      delivery_json=CASE WHEN confirmed_parts>0 AND json_type(delivery_json,'$.meetingOffer')='object'
        THEN json_object('meetingOffer',json_extract(delivery_json,'$.meetingOffer')) END,
      sending_part=NULL,updated_at=?4 WHERE conversation_id=?1 AND trigger_message_id=?2 AND lease_token=?3`)
      .bind(job.conversationId, job.triggerMessageId, run.lease_token, now),
  );
  await db.batch(statements);
}

export async function recordReplyOptOut(db: D1Database, job: ChannelReplyJob, run: ReplyRun) {
  await db
    .prepare(`UPDATE conversations SET followup_opt_out=1
    WHERE id=?1 AND tenant_id=?4 AND last_inbound_msg_id=?2 AND reply_epoch=?5 AND ${ownsRun()}`)
    .bind(job.conversationId, job.triggerMessageId, run.lease_token, job.tenantId, run.reply_epoch)
    .run();
}
