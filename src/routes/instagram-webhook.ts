import { instagramTransport } from '../channels';
import { SECURITY_HEADERS, readBounded, verifyWebhookToken } from '../shared/http';
import { connectedInstagramByExternalId } from '../channels';
import type { Env, InstagramInboundJob } from '../shared/types';

// Diagnóstico temporário: descreve o formato do payload da Meta sem expor conteúdo.
function metaEventShape(payload: unknown) {
  const root = payload as { object?: unknown; entry?: unknown } | null;
  const entries = Array.isArray(root?.entry) ? root.entry : [];
  return {
    object: typeof root?.object === 'string' ? root.object : null,
    entryCount: entries.length,
    entries: entries.slice(0, 5).map((rawEntry) => {
      const entry = (rawEntry ?? {}) as Record<string, unknown>;
      const messaging = Array.isArray(entry.messaging) ? entry.messaging : [];
      const changes = Array.isArray(entry.changes) ? entry.changes : [];
      return {
        entryKeys: Object.keys(entry),
        messagingCount: messaging.length,
        events: messaging.slice(0, 5).map((rawEvent) => {
          const event = (rawEvent ?? {}) as Record<string, unknown>;
          const message = (event.message ?? null) as Record<string, unknown> | null;
          const sender = (event.sender ?? {}) as Record<string, unknown>;
          const recipient = (event.recipient ?? {}) as Record<string, unknown>;
          return {
            eventKeys: Object.keys(event),
            messageKeys: message ? Object.keys(message) : null,
            senderIsEntry: sender.id === entry.id,
            recipientIsEntry: recipient.id === entry.id,
            echo: message?.is_echo === true,
          };
        }),
        changeFields: changes.map((rawChange) =>
          String((rawChange as { field?: unknown } | null)?.field ?? ''),
        ),
      };
    }),
  };
}

export async function handleInstagramWebhook(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response | null> {
  if (url.pathname.replace(/\/+$/, '') !== '/webhook/instagram') return null;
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
  console.info('[INSTAGRAM_WEBHOOK_SHAPE]', metaEventShape(payload));
  const jobs = instagramTransport.extractJobs(payload);
  const knownAccounts = new Map<
    string,
    Awaited<ReturnType<typeof connectedInstagramByExternalId>>
  >();
  const encoder = new TextEncoder();
  let batch: { body: InstagramInboundJob }[] = [];
  let bytes = 0;
  let unknownAccount = 0;
  let beforeConnection = 0;
  try {
    for (const job of jobs) {
      const accountId = job.externalAccountId;
      if (!knownAccounts.has(accountId))
        knownAccounts.set(accountId, await connectedInstagramByExternalId(env.DB, accountId));
      const account = knownAccounts.get(accountId);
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
        tenantId: account.tenant_id,
        channelAccountId: account.id,
        connectionVersion: account.connection_version,
      };
      const size = encoder.encode(JSON.stringify(body)).byteLength + 200;
      if (batch.length === 100 || bytes + size > 250_000) {
        await env.INBOX.sendBatch(batch);
        batch = [];
        bytes = 0;
      }
      batch.push({ body });
      bytes += size;
    }
    if (batch.length) await env.INBOX.sendBatch(batch);
  } catch {
    console.warn('[INSTAGRAM_WEBHOOK_ENQUEUE_FAILED]');
    return reply('temporarily unavailable', 503);
  }
  console.info('[INSTAGRAM_WEBHOOK_RECEIVED]', {
    parsed: jobs.length,
    unknownAccount,
    beforeConnection,
    queued: jobs.length - unknownAccount - beforeConnection,
  });
  return reply('ok');
}
