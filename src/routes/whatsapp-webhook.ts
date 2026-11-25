import type { Env } from '../shared/types';
import { whatsappTransport } from '../channels/transport';
import { SECURITY_HEADERS } from '../shared/http';

const { verifySignature, extractJobs } = whatsappTransport;

export async function handleWhatsAppWebhook(request: Request, env: Env, url: URL): Promise<Response> {
    const webhookPath = url.pathname.replace(/\/+$/, "");
    if (webhookPath !== "/webhook") {
      return new Response("not found", { status: 404, headers: SECURITY_HEADERS });
    }

    // 1) Verificação inicial da Meta
    if (request.method === "GET") {
      const mode = url.searchParams.get("hub.mode");
      const token = url.searchParams.get("hub.verify_token")?.trim();
      const challenge = url.searchParams.get("hub.challenge");
      const expectedToken = env.WA_VERIFY_TOKEN?.trim();
      if (mode === "subscribe" && token && expectedToken && token === expectedToken && challenge) {
        return new Response(challenge, { status: 200, headers: { "content-type": "text/plain", ...SECURITY_HEADERS } });
      }
      return new Response("forbidden", { status: 403, headers: SECURITY_HEADERS });
    }

    // 2) Mensagens oficiais recebidas da Meta
    if (request.method === "POST") {
      const raw = await request.arrayBuffer();

      const ok = await verifySignature(raw, request.headers.get("x-hub-signature-256"), env.META_APP_SECRETS);
      if (!ok) return new Response("invalid signature", { status: 401, headers: SECURITY_HEADERS });

      let payload: unknown;
      try {
        payload = JSON.parse(new TextDecoder().decode(raw));
      } catch {
        return new Response("bad json", { status: 400, headers: SECURITY_HEADERS });
      }

      const jobs = extractJobs(payload);
      if (jobs.length) {
        await env.INBOX.sendBatch(jobs.map((job) => ({ body: { ...job, channel: 'whatsapp' as const } })));
      }
      return new Response("ok", { status: 200, headers: SECURITY_HEADERS });
    }

    return new Response("method not allowed", { status: 405, headers: SECURITY_HEADERS });
}
