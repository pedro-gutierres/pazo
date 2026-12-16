import { parseWorkspaceModules } from '../../account';
import { generateReplyDelivery } from '../../attendance';
import { finishPlanUsage, reservePlanUsage } from '../../billing';
import type { ChannelReplyJob, Env } from '../../shared/types';
import { pendingReplyMessages } from './inbound-messages-repo';
import {
  beginReplyPart,
  claimReply,
  confirmReplyPart,
  finishReply,
  releaseCanceledReplyUsage,
  replyKey,
  retryReply,
  saveReplyDelivery,
  saveReplyFailureNotice,
  type ReplyRun,
} from './channel-reply-runs-repo';
import {
  currentReply,
  DeferredReply,
  getReplyContext,
  ReplyConfigurationChanged,
  replySignature,
  type ChannelPipeline,
  type Delivery,
} from './reply-context';
import { ChannelSendError } from './send-error';
import { logInfo, logWarn } from '../../shared/log';

const MAX_REPLY_ATTEMPTS = 5;
const FAILURE_NOTICE = 'Desculpe, ocorreu um problema e não consegui concluir este atendimento.';
const FAILURE_PAUSE_REASON = 'Falha técnica no atendimento automático';

type ReplyContext = NonNullable<Awaited<ReturnType<typeof currentReply>>>;

async function sendReplyPart(
  env: Env,
  { adapters }: ChannelPipeline,
  { connection, conversation }: ReplyContext,
  token: string,
  text: string,
  voice?: Uint8Array<ArrayBuffer> | null,
) {
  const sent = await adapters[connection.channel].sendReply(env, {
    connection,
    conversation,
    token,
    text,
    voice,
  });
  if (!sent) throw new Error('CHANNEL_SEND_NOT_CONFIRMED');
  return sent;
}

async function finishFailedReply(
  env: Env,
  job: ChannelReplyJob,
  run: ReplyRun,
  expected: string,
  runtime: ChannelPipeline,
  notice?: { saved?: true; rejectedPart?: number },
) {
  if (notice) {
    const delivery: Delivery = {
      signature: expected,
      text: FAILURE_NOTICE,
      parts: [FAILURE_NOTICE],
      technicalFailure: true,
    };
    let sending = false;
    try {
      const active = await currentReply(env, job, run, expected, runtime);
      const token =
        active && (await runtime.adapters[job.channel].replyToken(env, active.connection));
      if (
        active &&
        token &&
        (notice.saved ||
          (await saveReplyFailureNotice(
            env.DB,
            job,
            run,
            JSON.stringify(delivery),
            notice.rejectedPart ?? null,
          ))) &&
        (await beginReplyPart(env.DB, job, run, 0, active.connection.externalAccountId))
      ) {
        sending = true;
        const sent = await sendReplyPart(env, runtime, active, token, FAILURE_NOTICE);
        await confirmReplyPart(env.DB, job, run, 0, sent, FAILURE_NOTICE, { chargeUsage: false });
      }
    } catch (error) {
      if (error instanceof ReplyConfigurationChanged) {
        await retryReply(env.DB, job, run, notice.rejectedPart !== undefined);
        throw error;
      }
      if (sending && !isDefinitelyUnsent(error)) {
        await finishUncertainReply(env, job, run, 0, delivery);
        return;
      }
      logWarn('CHANNEL_FAILURE_NOTICE_FAILED', {
        trace_id: job.traceId,
        tenant_id: job.tenantId,
        conversation_id: job.conversationId,
        channel: job.channel,
        error,
        details: { message_id: job.triggerMessageId },
      });
    }
  }
  await finishReply(env.DB, job, run, {
    throughTrigger: true,
    technicalPause: FAILURE_PAUSE_REASON,
  });
}

function isDefinitelyUnsent(error: unknown): error is ChannelSendError {
  return error instanceof ChannelSendError && error.definitelyUnsent;
}

async function finishUncertainReply(
  env: Env,
  job: ChannelReplyJob,
  run: ReplyRun,
  part: number,
  delivery: Delivery | null,
) {
  logWarn('CHANNEL_SEND_UNCERTAIN', {
    trace_id: job.traceId,
    tenant_id: job.tenantId,
    conversation_id: job.conversationId,
    channel: job.channel,
    details: {
      message_id: job.triggerMessageId,
      part,
      handoff_pending: Boolean(delivery?.handoff),
      link_pending: Boolean(delivery?.parts?.slice(part).some((text) => /https?:\/\//i.test(text))),
    },
  });
  await finishReply(env.DB, job, run, {
    throughTrigger: true,
    technicalPause: 'Envio sem confirmação. Revise a conversa antes de retomar a IA.',
    uncertainDelivery: true,
  });
}

export async function processReply(
  env: Env,
  job: ChannelReplyJob,
  attempt: number,
  runtime: ChannelPipeline,
) {
  const initial = await getReplyContext(env, job, runtime);
  if (!initial) return;
  const conversation = initial.conversation;
  const scheduled =
    conversation.last_inbound_msg_id === job.triggerMessageId &&
    conversation.reply_scheduled_for != null;
  if (scheduled && conversation.reply_scheduled_for! > Date.now()) {
    throw new DeferredReply(
      Math.max(1, Math.ceil((conversation.reply_scheduled_for! - Date.now()) / 1000)),
    );
  }
  const run = await claimReply(env.DB, job);
  if (run === 'done') return;
  if (!run) {
    if (scheduled) throw new DeferredReply(15);
    return;
  }
  const expected = replySignature(initial.tenant, job.channel, initial.rule, {
    profileId: initial.profileId ?? undefined,
    profileRevision: initial.profileRevision ?? undefined,
    overrides: initial.behaviorOverrides,
  });
  let confirmed = run.confirmed_parts;
  let sendingPart: number | null = null;
  let delivery: Delivery | null = null;
  try {
    delivery = run.delivery_json ? JSON.parse(run.delivery_json) : null;
    if (run.sending_part != null) {
      await finishUncertainReply(env, job, run, run.sending_part, delivery);
      return;
    }
    if (delivery?.technicalFailure) {
      await finishFailedReply(
        env,
        job,
        run,
        expected,
        runtime,
        confirmed === 0 ? { saved: true } : undefined,
      );
      return;
    }
    if (delivery?.parts && confirmed === delivery.parts.length) {
      await finishReply(env.DB, job, run, {
        throughTrigger: true,
        handoff: delivery.handoff,
        supportHandoff: delivery.supportHandoff,
        tags: delivery.tags,
        confirmed: !delivery.staticFallback,
        followup: parseWorkspaceModules(initial.tenant).followup,
      });
      return;
    }
    const context = await currentReply(env, job, run, expected, runtime);
    if (!context) {
      await finishReply(env.DB, job, run, { throughTrigger: scheduled || confirmed > 0 });
      return;
    }
    const rows = await pendingReplyMessages(env.DB, job);
    if (!rows.length) {
      await finishReply(env.DB, job, run, { throughTrigger: true });
      return;
    }
    const token = await runtime.adapters[job.channel].replyToken(env, context.connection);
    if (!token) {
      await finishFailedReply(env, job, run, expected, runtime);
      return;
    }
    if (rows.some((row) => !row.media_prepared)) throw new DeferredReply(10);

    if (delivery?.signature !== expected) {
      if (confirmed) {
        await finishReply(env.DB, job, run, { throughTrigger: true });
        return;
      }
      if (delivery) await finishPlanUsage(env, job.tenantId, 'voice', replyKey(job), true);
      delivery = null;
    }
    if (!delivery?.parts) {
      const quota = await reservePlanUsage(env, context.tenant, 'responses', replyKey(job));
      if (quota === 'limit' || quota === 'workspace_limit' || quota === 'replay') {
        await finishReply(env.DB, job, run, { throughTrigger: true });
        return;
      }
      delivery = await generateReplyDelivery(
        env,
        job,
        run,
        context.tenant,
        context.rule,
        rows,
        expected,
        context.conversation.returning_customer === 1,
        attempt >= MAX_REPLY_ATTEMPTS,
        {
          checkCurrent: () => currentReply(env, job, run, expected, runtime),
          resolveRegistered: runtime.resolveRegistered,
          resolveOnlinePayment: runtime.resolveOnlinePayment,
          resolveCalendarBusy: runtime.resolveCalendarBusy,
          contactId: context.conversation.contact_id ?? null,
          behaviorOverrides: context.behaviorOverrides,
        },
      );
      if (!delivery) {
        await finishReply(env.DB, job, run, { throughTrigger: confirmed > 0 });
        if (!confirmed) await releaseCanceledReplyUsage(env.DB, job);
        return;
      }
      if (!(await saveReplyDelivery(env.DB, job, run, JSON.stringify(delivery))).meta.changes) {
        await releaseCanceledReplyUsage(env.DB, job);
        return;
      }
    }
    const parts = delivery.parts!;
    const voice =
      delivery.voiceKey && env.MEDIA_BUCKET ? await env.MEDIA_BUCKET.get(delivery.voiceKey) : null;
    const voiceBytes = voice ? new Uint8Array(await voice.arrayBuffer()) : null;
    for (let index = confirmed; index < parts.length; index++) {
      const part = parts[index];
      if (part === undefined) continue;
      const active = await currentReply(env, job, run, expected, runtime);
      if (
        !active ||
        !(await beginReplyPart(
          env.DB,
          job,
          run,
          index,
          active.connection.externalAccountId,
          delivery.catalogReply ? context.tenant.catalog_snapshot : undefined,
        ))
      ) {
        await finishReply(env.DB, job, run, { throughTrigger: confirmed > 0 });
        return;
      }
      sendingPart = index;
      const sent = await sendReplyPart(env, runtime, active, token, part, voiceBytes);
      if (
        !(await confirmReplyPart(env.DB, job, run, index, sent, part, {
          voiceKey: voiceBytes ? delivery.voiceKey : undefined,
          chargeUsage: delivery.staticFallback ? false : undefined,
        }))
      )
        return;
      const firstIngestedAt = rows[0]?.ingested_at;
      if (index === 0 && firstIngestedAt) {
        logInfo('ATTENDANCE_FIRST_REPLY', {
          trace_id: job.traceId,
          tenant_id: job.tenantId,
          conversation_id: job.conversationId,
          channel: job.channel,
          duration_ms: Date.now() - firstIngestedAt,
          details: { format: voiceBytes ? 'audio' : 'text' },
        });
      }
      sendingPart = null;
      confirmed++;
    }
    await finishReply(env.DB, job, run, {
      throughTrigger: true,
      handoff: delivery.handoff,
      supportHandoff: delivery.supportHandoff,
      tags: delivery.tags,
      confirmed: !delivery.staticFallback,
      followup: parseWorkspaceModules(context.tenant).followup,
    });
    logInfo('CHANNEL_REPLY_DELIVERED', {
      trace_id: job.traceId,
      tenant_id: job.tenantId,
      conversation_id: job.conversationId,
      channel: job.channel,
      duration_ms: Date.now() - (rows[0]?.ingested_at ?? Date.now()),
      details: { parts: confirmed },
    });
  } catch (error) {
    const exhausted = attempt >= MAX_REPLY_ATTEMPTS;
    if (sendingPart !== null) {
      const definitelyUnsent = isDefinitelyUnsent(error);
      if (definitelyUnsent && error.retryable && !exhausted) {
        await retryReply(env.DB, job, run, true);
        throw error;
      }
      if (!definitelyUnsent) {
        await finishUncertainReply(env, job, run, sendingPart, delivery);
        return;
      }
      const { accountError } = error;
      logWarn('CHANNEL_SEND_REJECTED', {
        trace_id: job.traceId,
        tenant_id: job.tenantId,
        conversation_id: job.conversationId,
        channel: job.channel,
        error,
        details: {
          message_id: job.triggerMessageId,
          part: sendingPart,
          account_error: accountError,
        },
      });
      await finishFailedReply(
        env,
        job,
        run,
        expected,
        runtime,
        sendingPart === 0 && !accountError ? { rejectedPart: sendingPart } : undefined,
      );
      if (!exhausted) return;
    } else if (
      exhausted &&
      !(error instanceof DeferredReply || error instanceof ReplyConfigurationChanged)
    ) {
      await finishFailedReply(env, job, run, expected, runtime, confirmed === 0 ? {} : undefined);
    } else {
      await retryReply(env.DB, job, run);
    }
    throw error;
  }
}
