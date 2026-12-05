import type { Env } from '../shared/types';
import { whatsappTransport } from '../channels';
import { receiveWhatsAppCoexistence } from '../channels';
import { readBounded, SECURITY_HEADERS, verifyWebhookToken } from '../shared/http';
import { createTraceId, logInfo, logWarn, resolveRequestId } from '../shared/log';

export async function handleWhatsAppWebhook(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response> {
  const webhookPath = url.pathname.replace(/\/+$/, '');
  if (webhookPath !== '/webhook') {
    return new Response('not found', { status: 404, headers: SECURITY_HEADERS });
  }

  // 1) Verificação inicial da Meta
  if (request.method === 'GET') {
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');
    if (
      mode === 'subscribe' &&
      challenge &&
      (await verifyWebhookToken(token, env.WA_VERIFY_TOKEN))
    ) {
      return new Response(challenge, {
        status: 200,
        headers: { 'content-type': 'text/plain', ...SECURITY_HEADERS },
      });
    }
    return new Response('forbidden', { status: 403, headers: SECURITY_HEADERS });
  }

  // 2) Mensagens oficiais recebidas da Meta
  if (request.method === 'POST') {
    let raw: ArrayBuffer;
    try {
      raw = await readBounded(request.body, 8 * 1024 * 1024);
    } catch {
      return new Response('invalid body', { status: 413, headers: SECURITY_HEADERS });
    }

    const ok = await whatsappTransport.verifySignature(
      raw,
      request.headers.get('x-hub-signature-256'),
      [env.META_APP_SECRET, env.META_APP_SECRETS].filter(Boolean).join(','),
    );
    if (!ok) return new Response('invalid signature', { status: 401, headers: SECURITY_HEADERS });

    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return new Response('bad json', { status: 400, headers: SECURITY_HEADERS });
    }

    const startedAt = Date.now();
    const traceId = createTraceId();
    const requestId = resolveRequestId(request);
    try {
      await receiveWhatsAppCoexistence(env, payload);
      const jobs = whatsappTransport.extractJobs(payload);
      for (let start = 0; start < jobs.length; start += 20) {
        await env.INBOX.sendBatch(
          jobs
            .slice(start, start + 20)
            .map((job) => ({ body: { ...job, channel: 'whatsapp' as const, traceId } })),
        );
      }
      if (jobs.length > 0) {
        logInfo('WA_WEBHOOK_RECEIVED', {
          trace_id: traceId,
          request_id: requestId,
          channel: 'whatsapp',
          duration_ms: Date.now() - startedAt,
          details: { queued: jobs.length },
        });
      }
    } catch (error) {
      logWarn('WA_WEBHOOK_PROCESSING_FAILED', {
        trace_id: traceId,
        request_id: requestId,
        channel: 'whatsapp',
        duration_ms: Date.now() - startedAt,
        error,
      });
      return new Response('temporarily unavailable', { status: 503, headers: SECURITY_HEADERS });
    }
    return new Response('ok', { status: 200, headers: SECURITY_HEADERS });
  }

  return new Response('method not allowed', { status: 405, headers: SECURITY_HEADERS });
}
