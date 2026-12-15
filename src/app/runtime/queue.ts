// Consumidor de filas (Cloudflare Queues) na camada de composição.
import {
  consumeDeadLetters,
  DeferredWhatsAppReply,
  isDeadLetterQueue,
  markWhatsAppImportExhausted,
  processJob,
  processWhatsAppImport,
} from '../../channels';
import { startIntegrationDeliveries } from '../../crm';
import { logError } from '../../shared/log';
import type { Env, QueueJob } from '../../shared/types';
import { registeredAttendance } from '../attendance/attendance-registration';
import { loadEffectiveAccountAttendance } from '../attendance/connection-impact';
import { getTenantById } from '../workspace/tenant-repo';
import { resolveCalendarBusy } from '../integrations/integrations-calendar';
import { resolveOnlinePayment } from '../integrations/online-payments';
import { commercialAccess } from '../workspace/workspace-readiness';

const pipelineRuntime = {
  loadTenant: getTenantById,
  loadAttendance: loadEffectiveAccountAttendance,
  canOperate: (
    tenant: Parameters<typeof commercialAccess>[0],
    now: number,
    channel: Parameters<typeof commercialAccess>[2],
    instagram: Parameters<typeof commercialAccess>[3],
    rule: Parameters<typeof commercialAccess>[4],
    whatsapp?: Parameters<typeof commercialAccess>[5],
  ) => commercialAccess(tenant, now, channel, instagram, rule, whatsapp).can_operate,
  resolveRegistered: registeredAttendance,
  resolveOnlinePayment: resolveOnlinePayment,
  resolveCalendarBusy: resolveCalendarBusy,
};

export async function handleQueue(
  batch: MessageBatch<QueueJob | { objectKey: string }>,
  env: Env,
  ctx?: ExecutionContext,
): Promise<void> {
  if (isDeadLetterQueue(batch.queue)) {
    await consumeDeadLetters(env.DB, batch.queue, batch.messages);
    return;
  }
  for (const msg of batch.messages) {
    if ('objectKey' in msg.body) {
      try {
        if ((await processWhatsAppImport(env, msg.body.objectKey)) === 'busy')
          msg.retry({ delaySeconds: 60 });
        else msg.ack();
      } catch (error) {
        logError('WA_IMPORT_BATCH_FAILED', {
          channel: 'whatsapp',
          queue: batch.queue,
          attempt: msg.attempts,
          error,
        });
        if (msg.attempts >= 13)
          await markWhatsAppImportExhausted(env, msg.body.objectKey).catch(() => {});
        msg.retry({ delaySeconds: Math.min(60 * msg.attempts, 300) });
      }
      continue;
    }
    try {
      await processJob(msg.body, env, msg.attempts, pipelineRuntime);
      msg.ack();
    } catch (err) {
      if (err instanceof DeferredWhatsAppReply) {
        msg.retry({ delaySeconds: err.delaySeconds });
        continue;
      }
      logError('CHANNEL_JOB_FAILED', {
        trace_id: msg.body.traceId,
        tenant_id: 'tenantId' in msg.body ? msg.body.tenantId : undefined,
        channel: msg.body.channel,
        queue: batch.queue,
        attempt: msg.attempts,
        error: err,
        details: { kind: 'kind' in msg.body ? 'reply' : 'inbound' },
      });
      msg.retry({ delaySeconds: Math.min(30 * (msg.attempts || 1), 300) });
    }
  }
  if (batch.queue === 'pazo-inbox') startIntegrationDeliveries(env, ctx);
}
