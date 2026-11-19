import { instagramTransport } from '../channel-transport';
import { SECURITY_HEADERS } from '../http';
import { readBounded } from '../instagram';
import { connectedInstagramByExternalId } from '../repositories/instagram-accounts';
import type { Env, InstagramInboundJob } from '../types';

async function validVerifyToken(token: string | null, expected?: string) {
  if (!token || !expected) return false;
  const encoder = new TextEncoder();
  const [given, configured] = await Promise.all([token,expected].map(value=>crypto.subtle.digest('SHA-256',encoder.encode(value))));
  const expectedBytes = new Uint8Array(configured);
  return new Uint8Array(given).reduce((sum,byte,index)=>sum | (byte ^ expectedBytes[index]),0) === 0;
}

export async function handleInstagramWebhook(request: Request, env: Env, url: URL): Promise<Response | null> {
  if (url.pathname.replace(/\/+$/, '') !== '/webhook/instagram') return null;
  const reply = (body: string, status = 200) => new Response(body, {
    status, headers: { ...SECURITY_HEADERS, 'content-type': 'text/plain' },
  });
  if (request.method === 'GET') {
    const token = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');
    return url.searchParams.get('hub.mode') === 'subscribe' && challenge && await validVerifyToken(token,env.IG_VERIFY_TOKEN?.trim())
      ? reply(challenge) : reply('forbidden', 403);
  }
  if (request.method !== 'POST') return reply('method not allowed', 405);
  let raw: ArrayBuffer;
  try { raw = await readBounded(request.body, 4 * 1024 * 1024); }
  catch { return reply('invalid body', 413); }
  const secrets = [env.META_APP_SECRETS, env.META_APP_SECRET].filter(Boolean).join(',');
  if (!await instagramTransport.verifySignature(raw,request.headers.get('x-hub-signature-256'),secrets)) {
    return reply('invalid signature', 401);
  }

  let payload: unknown;
  try { payload = JSON.parse(new TextDecoder().decode(raw)); }
  catch { return reply('bad json', 400); }
  const jobs = instagramTransport.extractJobs(payload);
  const knownAccounts = new Map<string, Awaited<ReturnType<typeof connectedInstagramByExternalId>>>();
  const encoder = new TextEncoder();
  let batch: { body: InstagramInboundJob }[] = [];
  let bytes = 0;
  try {
    for (const job of jobs) {
      const accountId = job.externalAccountId;
      if (!knownAccounts.has(accountId)) knownAccounts.set(accountId,await connectedInstagramByExternalId(env.DB,accountId));
      const account = knownAccounts.get(accountId);
      if (!account?.connected_at || job.timestampMs < Date.parse(account.connected_at)) continue;
      const body: InstagramInboundJob = { ...job, tenantId: account.tenant_id, channelAccountId: account.id,
        connectionVersion: account.connection_version };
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
  return reply('ok');
}
