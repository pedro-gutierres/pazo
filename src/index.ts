import {
  markWhatsAppImportExhausted,
  processWhatsAppImport,
  processWhatsAppSyncRequests,
  purgeWhatsAppSignupData,
} from './channels/whatsapp-coexistence';
// Cloudflare Worker entry point: dispatch HTTP, queue and scheduled work.
import { stripeWebhook, processStripeInbox } from './billing/billing';
import { purgeExpiredSupportData } from './support/store';
import { purgeExpiredSimulationData } from './attendance/simulation';
import type { Env, QueueJob } from './shared/types';
import { resolvePortalHost } from './account/portal-host';
import { handleWorkspaceRoutes } from './account/workspace';
import { preflightApi } from './account/api-access';
import { handlePageRoutes } from './routes/pages';
import { handleOverviewRoutes } from './routes/overview';
import { handleAccountRoutes } from './routes/account';
import { handleTeamRoutes } from './routes/team';
import { handleClinicRoutes } from './routes/clinic';
import { handleWhatsAppConnectRoutes } from './routes/whatsapp-connect';
import { handleAgendaRoutes } from './routes/agenda';
import { handleConfigRoutes } from './routes/config';
import { handleCatalogRoutes } from './routes/catalog';
import { handleRuleRoutes } from './routes/rules';
import { handleMediaRoutes } from './routes/media';
import { handleInstagramConnect } from './routes/instagram-connect';
import { handleInstagramWebhook } from './routes/instagram-webhook';
import { serveInstagramMedia } from './channels/instagram';
import { handleWhatsAppWebhook } from './routes/whatsapp-webhook';
import { teamNotFoundHtml } from './views/team-auth';
import { DeferredWhatsAppReply, processJob } from './channels/pipeline';
import { runDayBeforeConfirmations } from './agenda/confirmations';
import {
  processIntegrationDeliveries,
  purgeIntegrationDeliveries,
  startIntegrationDeliveries,
} from './crm/integration-deliveries';
import { processFollowups, purgeFollowups } from './crm/followup-processing';
import { flushWhatsAppAlerts } from './channels/whatsapp-health';
import { createRequestLimiter } from './shared/limited-fetch';
import { htmlResponse, jsonResponse } from './shared/http';
export { runDayBeforeConfirmations } from './agenda/confirmations';

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    try {
      const url = new URL(request.url);
      const isSecure = url.protocol === 'https:';

      // Assets estáticos (/js/*, /css/*) servidos em qualquer host (incl. subdomínios e página 404)
      if (
        env.ASSETS &&
        (request.method === 'GET' || request.method === 'HEAD') &&
        (url.pathname.startsWith('/js/') || url.pathname.startsWith('/css/'))
      ) {
        return env.ASSETS.fetch(request);
      }

      if (url.pathname === '/api/webhooks/stripe') return stripeWebhook(request, env, ctx);
      const instagramWebhook = await handleInstagramWebhook(request, env, url);
      if (instagramWebhook) return instagramWebhook;
      const instagramMedia = await serveInstagramMedia(request, env, url);
      if (instagramMedia) return instagramMedia;

      const portal = await resolvePortalHost(url, env.DB, env);
      if (portal.kind === 'unknown_subdomain') {
        if (url.pathname.startsWith('/api/')) {
          return jsonResponse(
            { error: 'Portal de equipe não encontrado.', code: 'TEAM_NOT_FOUND' },
            404,
          );
        }
        return htmlResponse(teamNotFoundHtml(portal.slug, portal.baseDomain), 404);
      }

      const instagramConnect = await handleInstagramConnect(request, env, url, portal);
      if (instagramConnect) return instagramConnect;

      const teamRes = await handleTeamRoutes(request, env, url, isSecure, portal);
      if (teamRes) return teamRes;

      const overview = await handleOverviewRoutes(request, env, url, portal);
      if (overview) return overview;

      // APIs de Workspace (/api/workspaces, /api/workspace/*)
      const wsRes = await handleWorkspaceRoutes(request, env, url, portal);
      if (wsRes) return wsRes;

      const preflight = await preflightApi(request, env, url, ctx, portal);
      if (preflight) return preflight;

      const pageResponse = await handlePageRoutes(request, env, url, isSecure, portal);
      if (pageResponse) return pageResponse;

      const accountResponse = await handleAccountRoutes(request, env, url, isSecure, portal);
      if (accountResponse) return accountResponse;

      // -------------------------------------------------------------------------
      // APIS DE CONFIGURAÇÕES DA CLÍNICA & CONTA
      // -------------------------------------------------------------------------
      const clinicResponse = await handleClinicRoutes(request, env, url, isSecure, portal);
      if (clinicResponse) return clinicResponse;

      // -------------------------------------------------------------------------
      // APIS DE CONEXÃO E DIAGNÓSTICO DO WHATSAPP (META)
      // -------------------------------------------------------------------------
      const waConnectResponse = await handleWhatsAppConnectRoutes(
        request,
        env,
        url,
        isSecure,
        portal,
        ctx,
      );
      if (waConnectResponse) return waConnectResponse;

      const handleAgendaRoutesResult = await handleAgendaRoutes(request, env, url, ctx);
      if (handleAgendaRoutesResult) return handleAgendaRoutesResult;

      const catalog = await handleCatalogRoutes(request, env, url);
      if (catalog) return catalog;

      const rules = await handleRuleRoutes(request, env, url);
      if (rules) return rules;

      const handleConfigRoutesResult = await handleConfigRoutes(request, env, url);
      if (handleConfigRoutesResult) return handleConfigRoutesResult;

      const handleMediaRoutesResult = await handleMediaRoutes(request, env, url);
      if (handleMediaRoutesResult) return handleMediaRoutesResult;

      if (portal.kind === 'team') {
        return url.pathname.startsWith('/api/')
          ? jsonResponse({ error: 'Rota não encontrada.' }, 404)
          : htmlResponse(
              '<!DOCTYPE html><html lang="pt-BR"><body><h2>Página não encontrada</h2></body></html>',
              404,
            );
      }

      return await handleWhatsAppWebhook(request, env, url);
    } catch (err) {
      console.error('[UNHANDLED_WORKER_ERROR]', {
        url: request.url,
        method: request.method,
        error:
          err instanceof Error
            ? { message: err.message, stack: err.stack, name: err.name }
            : String(err),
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
    <button class="btn" onclick="location.reload()">Recarregar página</button>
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
    for (const msg of batch.messages) {
      if ('objectKey' in msg.body) {
        try {
          if ((await processWhatsAppImport(env, msg.body.objectKey)) === 'busy')
            msg.retry({ delaySeconds: 60 });
          else msg.ack();
        } catch {
          console.error('[WA_IMPORT_BATCH_FAILED]', { attempt: msg.attempts });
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
        console.error('[CHANNEL_JOB_FAILED]', {
          channel: msg.body.channel ?? 'whatsapp',
          kind: 'kind' in msg.body ? 'reply' : 'inbound',
          retry: msg.attempts,
          code: err instanceof Error ? err.name : 'UnknownError',
        });
        msg.retry({ delaySeconds: Math.min(30 * (msg.attempts || 1), 300) });
      }
    }
    if (batch.queue === 'pazo-inbox') startIntegrationDeliveries(env, ctx);
  },

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    if (_controller.cron === '* * * * *') {
      const limiter = createRequestLimiter();
      const hourly = new Date(_controller.scheduledTime).getUTCMinutes() === 0;
      const results = await Promise.allSettled([
        processStripeInbox(env),
        purgeExpiredSupportData(env.DB),
        processIntegrationDeliveries(env, { request: limiter.request }),
        hourly ? purgeIntegrationDeliveries(env.DB) : undefined,
        processFollowups(env, limiter),
        hourly ? purgeFollowups(env.DB, _controller.scheduledTime) : undefined,
        flushWhatsAppAlerts(env),
        purgeExpiredSimulationData(env.DB),
        processWhatsAppSyncRequests(env),
        hourly ? purgeWhatsAppSignupData(env) : undefined,
      ]);
      if (results[8].status === 'rejected' || results[9].status === 'rejected')
        console.error('[WA_SYNC_MAINTENANCE_FAILED]');
      if (results[6].status === 'rejected')
        console.error('[WHATSAPP_HEALTH] Falha na entrega dos alertas.');
      if (results[1].status === 'rejected') console.error('[SUPPORT] maintenance failed');
      if (results[7].status === 'rejected') console.error('[SIMULATION] maintenance failed');
      if (results[3].status === 'rejected')
        console.error('[INTEGRATION_DELIVERIES] Falha na limpeza do histórico.');
      if (results[5].status === 'rejected')
        console.error('[FOLLOWUP] Falha na limpeza do histórico.');
      if (results[0].status === 'rejected') throw results[0].reason;
      if (results[2].status === 'rejected') throw results[2].reason;
      if (results[4].status === 'rejected') throw results[4].reason;
      return;
    }
    console.log('[CRON] Executando rotina de confirmações automáticas de véspera às 20h...');
    const result = await runDayBeforeConfirmations(env);
    console.log('[CRON] Confirmações finalizadas:', JSON.stringify(result));
  },
} satisfies ExportedHandler<Env, QueueJob>;
