// Cloudflare Worker entry point: dispatch HTTP, queue and scheduled work.
import { handleQueue } from './app/runtime/queue';
import { handleScheduled, runDayBeforeConfirmations } from './app/runtime/scheduler';
import { dispatchRequest } from './routes/dispatcher';
import { htmlResponse, jsonResponse } from './shared/http';
import { logError, resolveRequestId } from './shared/log';
import { noticePage } from './shared/notice-page';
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
        noticePage({
          title: 'Instabilidade temporária',
          text: 'Algo deu errado por aqui. Tente de novo em alguns instantes.',
          link: { href: '', label: 'Recarregar página' },
        }),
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
