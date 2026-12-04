// Cloudflare Worker entry point: dispatch HTTP, queue and scheduled work.
import {
  consumeDeadLetters,
  DeferredWhatsAppReply,
  isDeadLetterQueue,
  markWhatsAppImportExhausted,
  processJob,
  processWhatsAppImport,
} from './channels';
import { startIntegrationDeliveries } from './crm/integration-deliveries';
import { dispatchRequest } from './routes/dispatcher';
import { htmlResponse, jsonResponse } from './shared/http';
import { handleScheduled } from './shared/scheduler';
import type { Env, QueueJob } from './shared/types';
import { logError } from './shared/log';
export { runDayBeforeConfirmations } from './agenda/confirmations';

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    try {
      return await dispatchRequest(request, env, ctx);
    } catch (err) {
      logError('UNHANDLED_WORKER_ERROR', {
        error: err,
        details: { method: request.method, path: new URL(request.url).pathname },
      });

      let isApi = false;
      try {
        const parsedUrl = new URL(request.url);
        const accept = request.headers.get('accept') || '';
        isApi = parsedUrl.pathname.startsWith('/api/') || accept.includes('application/json');
      } catch {}

      if (isApi) {
        return jsonResponse(
          { error: 'Erro interno temporário no servidor.', code: 'INTERNAL_ERROR' },
          500,
        );
      }

      return htmlResponse(
        `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Instabilidade temporária | Pazo</title>
  <style>
    body { font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0b0f17; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 1.5rem; }
    .card { max-width: 28rem; width: 100%; background: #111827; border: 1px solid #1f2937; border-radius: 0.75rem; padding: 2rem; text-align: center; }
    h1 { font-size: 1.25rem; font-weight: 600; margin: 0 0 0.75rem; color: #f8fafc; }
    p { font-size: 0.875rem; color: #94a3b8; line-height: 1.5; margin: 0 0 1.5rem; }
    .btn { display: inline-block; background: #34d399; color: #022c22; font-weight: 600; text-decoration: none; padding: 0.625rem 1.25rem; border-radius: 0.5rem; font-size: 0.875rem; border: none; cursor: pointer; }
    .btn:hover { background: #10b981; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Instabilidade temporária</h1>
    <p>Ocorreu uma falha ao processar a solicitação. Nossa equipe de monitoramento foi notificada. Por favor, tente novamente em alguns instantes.</p>
    <a class="btn" href="">Recarregar página</a>
  </div>
</body>
</html>`,
        500,
      );
    }
  },

  async queue(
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
        await processJob(msg.body, env, msg.attempts);
        msg.ack();
      } catch (err) {
        if (err instanceof DeferredWhatsAppReply) {
          msg.retry({ delaySeconds: err.delaySeconds });
          continue;
        }
        logError('CHANNEL_JOB_FAILED', {
          tenant_id: 'tenantId' in msg.body ? msg.body.tenantId : undefined,
          channel: msg.body.channel ?? 'whatsapp',
          queue: batch.queue,
          attempt: msg.attempts,
          error: err,
          details: { kind: 'kind' in msg.body ? 'reply' : 'inbound' },
        });
        msg.retry({ delaySeconds: Math.min(30 * (msg.attempts || 1), 300) });
      }
    }
    if (batch.queue === 'pazo-inbox') startIntegrationDeliveries(env, ctx);
  },

  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    await handleScheduled(controller, env);
  },
} satisfies ExportedHandler<Env, QueueJob>;
