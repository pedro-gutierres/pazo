// Cloudflare Worker entry point: dispatch HTTP, queue and scheduled work.
import { paddleWebhook, processPaddleInbox } from './billing';
import { purgeExpiredSupportData } from './support-chat';
import type { Env, QueueJob } from './types';
import { handleTemplateRoutes } from './workspace-templates';
import { handleWorkspaceRoutes } from './workspace';
import { preflightApi } from './api-access';
import { handlePageRoutes } from './routes/pages';
import { handleAgencyRoutes } from './routes/agency';
import { handleAccountRoutes } from './routes/account';
import { handleClinicRoutes } from './routes/clinic';
import { handleWhatsAppConnectRoutes } from './routes/whatsapp-connect';
import { handleAgendaRoutes } from './routes/agenda';
import { handleConfigRoutes } from './routes/config';
import { handleMediaRoutes } from './routes/media';
import { handleInstagramConnect } from './routes/instagram-connect';
import { handleInstagramWebhook } from './routes/instagram-webhook';
import { serveInstagramMedia } from './instagram';
import { handleWhatsAppWebhook } from './routes/whatsapp-webhook';
import { DeferredWhatsAppReply, processJob } from './whatsapp-processing';
import { runDayBeforeConfirmations } from './confirmations';
import { processIntegrationDeliveries, purgeIntegrationDeliveries, startIntegrationDeliveries } from './integration-deliveries';
import { processFollowups, purgeFollowups } from './followup-processing';
import { flushWhatsAppAlerts } from './whatsapp-health';
import { createRequestLimiter } from './limited-fetch';
export { runDayBeforeConfirmations } from './confirmations';

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const isSecure = url.protocol === "https:";
    if (url.pathname === '/api/webhooks/paddle') return paddleWebhook(request, env, ctx);
    const instagramWebhook = await handleInstagramWebhook(request,env,url);
    if (instagramWebhook) return instagramWebhook;
    const instagramMedia = await serveInstagramMedia(request,env,url);
    if (instagramMedia) return instagramMedia;
    const instagramConnect = await handleInstagramConnect(request,env,url);
    if (instagramConnect) return instagramConnect;
    const agency = await handleAgencyRoutes(request,env,url);
    if (agency) return agency;
    // APIs de Workspace (/api/workspaces, /api/workspace/*)
    const wsRes = await handleWorkspaceRoutes(request, env, url);
    if (wsRes) return wsRes;
    const templatesResponse = await handleTemplateRoutes(request, env, url);
    if (templatesResponse) return templatesResponse;
    const preflight = await preflightApi(request, env, url, ctx);
    if (preflight) return preflight;

    const pageResponse = await handlePageRoutes(request, env, url, isSecure);
    if (pageResponse) return pageResponse;

    const accountResponse = await handleAccountRoutes(request, env, url, isSecure);
    if (accountResponse) return accountResponse;

    // -------------------------------------------------------------------------
    // APIS DE CONFIGURAÇÕES DA CLÍNICA & EQUIPE
    // -------------------------------------------------------------------------
    const clinicResponse = await handleClinicRoutes(request, env, url, isSecure);
    if (clinicResponse) return clinicResponse;

    // -------------------------------------------------------------------------
    // APIS DE CONEXÃO E DIAGNÓSTICO DO WHATSAPP (META)
    // -------------------------------------------------------------------------
    const waConnectResponse = await handleWhatsAppConnectRoutes(request, env, url, isSecure);
    if (waConnectResponse) return waConnectResponse;

    const handleAgendaRoutesResult = await handleAgendaRoutes(request, env, url, ctx);
    if (handleAgendaRoutesResult) return handleAgendaRoutesResult;

    const handleConfigRoutesResult = await handleConfigRoutes(request, env, url);
    if (handleConfigRoutesResult) return handleConfigRoutesResult;

    const handleMediaRoutesResult = await handleMediaRoutes(request, env, url);
    if (handleMediaRoutesResult) return handleMediaRoutesResult;

    // -------------------------------------------------------------------------
    // FALLBACK EXPLÍCITO PARA ASSETS ESTÁTICOS (/js/*) E WEBHOOK DA META
    // -------------------------------------------------------------------------
    if (env.ASSETS && (request.method === "GET" || request.method === "HEAD") && (url.pathname.startsWith("/js/") || url.pathname.startsWith("/css/"))) {
      return env.ASSETS.fetch(request);
    }

    return handleWhatsAppWebhook(request, env, url);
  },

  async queue(batch: MessageBatch<QueueJob>, env: Env, ctx?: ExecutionContext): Promise<void> {
    for (const msg of batch.messages) {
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
    startIntegrationDeliveries(env, ctx);
  },

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    if (_controller.cron === '* * * * *') {
      const limiter = createRequestLimiter();
      const hourly = new Date(_controller.scheduledTime).getUTCMinutes() === 0;
      const results = await Promise.allSettled([processPaddleInbox(env), purgeExpiredSupportData(env.DB),
        processIntegrationDeliveries(env,{ request:limiter.request }),
        hourly ? purgeIntegrationDeliveries(env.DB) : undefined,
        processFollowups(env,limiter),hourly ? purgeFollowups(env.DB,_controller.scheduledTime) : undefined, flushWhatsAppAlerts(env)]);
      if (results[6].status === 'rejected') console.error('[WHATSAPP_HEALTH] Falha na entrega dos alertas.');
      if (results[1].status === 'rejected') console.error('[SUPPORT] maintenance failed');
      if (results[3].status === 'rejected') console.error('[INTEGRATION_DELIVERIES] Falha na limpeza do histórico.');
      if (results[5].status === 'rejected') console.error('[FOLLOWUP] Falha na limpeza do histórico.');
      if (results[0].status === 'rejected') throw results[0].reason;
      if (results[2].status === 'rejected') throw results[2].reason;
      if (results[4].status === 'rejected') throw results[4].reason;
      return;
    }
    console.log("[CRON] Executando rotina de confirmações automáticas de véspera às 20h...");
    const result = await runDayBeforeConfirmations(env);
    console.log("[CRON] Confirmações finalizadas:", JSON.stringify(result));
  },
} satisfies ExportedHandler<Env, QueueJob>;
