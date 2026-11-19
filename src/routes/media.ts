import type { Env } from '../types';
import { authenticateAccount, requireSession } from '../api-auth';
import { getMessageMediaForTenant } from '../db';
import { mimeToExtension } from '../media';
import { jsonResponse } from '../http';

export async function handleMediaRoutes(request: Request, env: Env, url: URL): Promise<Response | null> {
    // -------------------------------------------------------------------------
    // APIS DO ATENDIMENTO WHATSAPP MULTI-CHAT (AUTENTICADAS)
    // -------------------------------------------------------------------------
    if (url.pathname === "/api/time") {
      const auth = await authenticateAccount(request, env);
      if ("response" in auth) return auth.response;
      return jsonResponse(
        {
          server_time: new Date().toISOString(),
          timezone: "America/Sao_Paulo",
        },
        200,
        { "cache-control": "no-cache" }
      );
    }

    // Entrega segura e isolada por clínica de fotos/áudios armazenados no R2 (com suporte a Range e download)
    if (url.pathname === "/api/media" && request.method === "GET") {
      const auth = await requireSession(request, env);
      if ("response" in auth) return auth.response;

      const msgId = parseInt(url.searchParams.get("msg_id") || "0", 10);
      if (!msgId) {
        return jsonResponse({ error: "msg_id obrigatório" }, 400);
      }

      const record = await getMessageMediaForTenant(env.DB, auth.session.tenantId, msgId);
      if (!record || !record.media_key) {
        return jsonResponse({ error: "Mídia não encontrada." }, 404);
      }
      if (!env.MEDIA_BUCKET) {
        return jsonResponse({ error: "Armazenamento de mídia (R2) indisponível." }, 503);
      }

      const rangeHeader = request.headers.get("range");
      const obj = await env.MEDIA_BUCKET.get(
        record.media_key,
        rangeHeader ? { range: request.headers } : undefined
      );
      if (!obj) {
        return jsonResponse({ error: "Mídia expirada (retenção de 30 dias)." }, 410);
      }

      const contentType = record.media_mime || obj.httpMetadata?.contentType || "application/octet-stream";
      const ext = mimeToExtension(contentType);
      const isDownload = url.searchParams.get("download") === "1";

      const headers = new Headers();
      headers.set("Content-Type", contentType);
      headers.set("Accept-Ranges", "bytes");
      headers.set("Cache-Control", "private, max-age=3600");
      headers.set("X-Content-Type-Options", "nosniff");
      if (isDownload) {
        headers.set("Content-Disposition", `attachment; filename="pazo-midia-${msgId}.${ext}"`);
      }

      const rangeInfo = obj.range as { offset?: number; length?: number } | undefined;
      if (rangeHeader && rangeInfo && typeof rangeInfo.offset === "number" && typeof rangeInfo.length === "number") {
        const start = rangeInfo.offset;
        const end = start + rangeInfo.length - 1;
        headers.set("Content-Range", `bytes ${start}-${end}/${obj.size}`);
        headers.set("Content-Length", String(rangeInfo.length));
        return new Response(obj.body, { status: 206, headers });
      }

      headers.set("Content-Length", String(obj.size));
      return new Response(obj.body, { status: 200, headers });
    }

  return null;
}
