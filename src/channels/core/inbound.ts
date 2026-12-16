import {
  attendanceBehavior,
  loadChannelAttendance,
  readAttendanceSettings,
} from '../../attendance';
import { logInfo } from '../../shared/log';
import type { ChannelInboundJob, Env } from '../../shared/types';
import { conversationForTenant } from './channel-conversations-repo';
import { parseRequiredChannel } from './channel-registry';
import { processReply } from './delivery';
import { claimMedia, completeMedia, releaseMedia } from './inbound-messages-repo';
import { scheduleInboundBatch } from './inbound-timing-repo';
import { type ChannelPipeline, DeferredReply } from './reply-context';

function mediaPlaceholder(type: string | undefined) {
  if (type === 'audio' || type === 'voice') return '[Mensagem de áudio recebida]';
  return type === 'image' ? '[Imagem recebida]' : null;
}

/** Grava a mensagem do cliente, prepara a mídia e manda responder na hora combinada. */
export async function ingestInbound(
  env: Env,
  job: ChannelInboundJob,
  attempt: number,
  runtime: ChannelPipeline,
) {
  const startedAt = Date.now();
  const channel = parseRequiredChannel(job.channel);
  const adapter = runtime.adapters[channel];
  const connection = await adapter.inboundConnection(env.DB, job);
  if (!connection) return;
  const tenant = await runtime.loadTenant(env.DB, connection.tenantId);
  if (tenant?.active !== 1) return;
  const conversation = await adapter.openConversation(env, connection, job);
  if (conversation?.channel_account_id !== connection.channelAccountId) return;
  const context = { tenant, connection, conversation };

  const effective = runtime.loadAttendance
    ? await runtime.loadAttendance(env.DB, tenant, channel, connection.channelAccountId)
    : { overrides: {}, rule: await loadChannelAttendance(env.DB, tenant, channel) };
  const { response_delay_seconds: configuredDelay } = attendanceBehavior(
    readAttendanceSettings(tenant.attendance_settings_snapshot, tenant.id),
    effective.rule?.behavior,
    effective.overrides,
  );
  const body = job.text?.trim() || mediaPlaceholder(adapter.inboundMediaType(job));
  const now = Date.now();
  const message = await adapter.recordInbound(env.DB, context, job, {
    body,
    scheduledFor: now + Math.min(configuredDelay ?? 90, 90) * 1000,
    canOperate: runtime.canOperate(tenant, now, connection, effective.rule),
  });
  if (!message) return;
  const unanswered = message.status === 'received';
  if (unanswered && configuredDelay !== 0) {
    await scheduleInboundBatch(
      env.DB,
      tenant.id,
      conversation.id,
      message.id,
      now,
      configuredDelay,
    );
  }
  const typing = unanswered ? adapter.showTyping?.(env, context, job, message.id) : undefined;

  try {
    await adapter.inboundRecorded?.(env, connection);

    if (!message.media_prepared) {
      const lease = await claimMedia(env.DB, message.id);
      if (!lease) throw new DeferredReply(15);
      try {
        await completeMedia(
          env.DB,
          message.id,
          lease,
          await adapter.prepareMedia(env, context, job, message.id, body),
        );
      } catch (error) {
        await releaseMedia(env.DB, message.id, lease);
        throw error;
      }
    }

    const latest = await conversationForTenant(env.DB, tenant.id, channel, conversation.id);
    if (
      !unanswered ||
      latest?.last_inbound_msg_id !== message.id ||
      latest.reply_scheduled_for == null
    )
      return;
    const reply = adapter.replyJob(
      {
        kind: 'reply',
        tenantId: tenant.id,
        conversationId: conversation.id,
        triggerMessageId: message.id,
        ...(job.traceId ? { traceId: job.traceId } : {}),
        channelAccountId: connection.channelAccountId,
        connectionVersion: connection.connectionVersion,
        aiVersion: connection.aiVersion,
      },
      conversation,
      job,
    );
    const remaining = Math.max(0, Math.ceil((latest.reply_scheduled_for - Date.now()) / 1000));
    logInfo('CHANNEL_INBOUND_PROCESSED', {
      trace_id: job.traceId,
      tenant_id: tenant.id,
      conversation_id: conversation.id,
      channel,
      duration_ms: Date.now() - startedAt,
      details: { delay_seconds: remaining },
    });
    if (configuredDelay === 0 && remaining === 0) await processReply(env, reply, attempt, runtime);
    else await env.INBOX.send(reply, { delaySeconds: remaining });
  } finally {
    await typing;
  }
}
