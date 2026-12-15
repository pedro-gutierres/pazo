import { channelCapabilities } from '../channels';
import {
  instagramEchoDelaySeconds,
  instagramTransport,
  instagramUnsentDelaySeconds,
  loadSignedInstagramMedia,
  resolveInboundConnection,
} from '../channels';
import { SECURITY_HEADERS, readBounded, verifyWebhookToken } from '../shared/http';
import type { Env, InstagramInboundJob } from '../shared/types';
import { createTraceId, logInfo, logWarn, resolveRequestId } from '../shared/log';

export async function handleInstagramWebhook(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response | null> {
  if (!channelCapabilities('instagram').webhookPaths.includes(url.pathname.replace(/\/+$/, '')))
    return null;
  const reply = (body: string, status = 200) =>
    new Response(body, {
      status,
      headers: { ...SECURITY_HEADERS, 'content-type': 'text/plain' },
    });
  if (request.method === 'GET') {
    const token = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');
    return url.searchParams.get('hub.mode') === 'subscribe' &&
      challenge &&
      (await verifyWebhookToken(token, env.IG_VERIFY_TOKEN))
      ? reply(challenge)
      : reply('forbidden', 403);
  }
  if (request.method !== 'POST') return reply('method not allowed', 405);
  let raw: ArrayBuffer;
  try {
    raw = await readBounded(request.body, 4 * 1024 * 1024);
  } catch {
    return reply('invalid body', 413);
  }
  const secrets = [env.META_APP_SECRETS, env.META_APP_SECRET].filter(Boolean).join(',');
  if (
    !(await instagramTransport.verifySignature(
      raw,
      request.headers.get('x-hub-signature-256'),
      secrets,
    ))
  ) {
    return reply('invalid signature', 401);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return reply('bad json', 400);
  }
  const startedAt = Date.now();
  const traceId = createTraceId();
  const requestId = resolveRequestId(request);
  const jobs = instagramTransport.extractJobs(payload);
  const knownAccounts = new Map<string, Awaited<ReturnType<typeof resolveInboundConnection>>>();
  const encoder = new TextEncoder();
  let batch: { body: InstagramInboundJob; delaySeconds?: number }[] = [];
  let bytes = 0;
  let unknownAccount = 0;
  let beforeConnection = 0;
  try {
    for (const job of jobs) {
      const accountId = job.externalAccountId;
      if (!knownAccounts.has(accountId))
        knownAccounts.set(
          accountId,
          await resolveInboundConnection(env.DB, {
            channel: 'instagram',
            externalAccountId: accountId,
          }),
        );
      const connection = knownAccounts.get(accountId);
      const account = connection?.channel === 'instagram' ? connection.instagram : null;
      if (!account?.connected_at) {
        unknownAccount++;
        continue;
      }
      if (job.timestampMs < Date.parse(account.connected_at)) {
        beforeConnection++;
        continue;
      }
      const body: InstagramInboundJob = {
        ...job,
        tenantId: connection!.tenantId,
        channelAccountId: connection!.channelAccountId,
        connectionVersion: connection!.connectionVersion,
        traceId,
      };
      const size = encoder.encode(JSON.stringify(body)).byteLength + 200;
      if (batch.length === 100 || bytes + size > 250_000) {
        await env.INBOX.sendBatch(batch);
        batch = [];
        bytes = 0;
      }
      // O echo espera o Pazo gravar o que ele mesmo enviou; assim só sobra o que a equipe mandou pelo app.
      // A mensagem apagada espera a original ser gravada, para ter o que apagar.
      const delaySeconds = job.echo
        ? instagramEchoDelaySeconds
        : job.unsent
          ? instagramUnsentDelaySeconds
          : undefined;
      batch.push(delaySeconds ? { body, delaySeconds } : { body });
      bytes += size;
    }
    if (batch.length) await env.INBOX.sendBatch(batch);
  } catch (error) {
    logWarn('INSTAGRAM_WEBHOOK_ENQUEUE_FAILED', {
      trace_id: traceId,
      request_id: requestId,
      channel: 'instagram',
      queue: 'pazo-inbox',
      duration_ms: Date.now() - startedAt,
      error,
    });
    return reply('temporarily unavailable', 503);
  }
  logInfo('INSTAGRAM_WEBHOOK_RECEIVED', {
    trace_id: traceId,
    request_id: requestId,
    channel: 'instagram',
    duration_ms: Date.now() - startedAt,
    details: {
      parsed: jobs.length,
      unknown_account: unknownAccount,
      before_connection: beforeConnection,
      queued: jobs.length - unknownAccount - beforeConnection,
    },
  });
  return reply('ok');
}

export async function handleInstagramMedia(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response | null> {
  const media = await loadSignedInstagramMedia(env, url, request.method);
  if (!media) return null;
  if (!media.found) return new Response(null, { status: 404, headers: SECURITY_HEADERS });
  return new Response(media.body, {
    headers: {
      ...SECURITY_HEADERS,
      'content-type': media.contentType,
      'content-length': String(media.size),
      'cache-control': 'private, no-store',
    },
  });
}
