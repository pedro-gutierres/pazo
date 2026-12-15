// Cloudflare Worker entry point: dispatch HTTP, queue and scheduled work.
import { handleQueue } from './app/runtime/queue';
import { handleScheduled, runDayBeforeConfirmations } from './app/runtime/scheduler';
import { dispatchRequest } from './routes/dispatcher';
import { htmlResponse, jsonResponse } from './shared/http';
import { logError, resolveRequestId } from './shared/log';
import type { Env, QueueJob } from './shared/types';
export { runDayBeforeConfirmations };

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    try {
      return await dispatchRequest(request, env, ctx);
    } catch (err) {
      logError('UNHANDLED_WORKER_ERROR', {
        request_id: resolveRequestId(request),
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
    await handleQueue(batch, env, ctx);
  },

  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    await handleScheduled(controller, env);
  },
} satisfies ExportedHandler<Env, QueueJob>;
