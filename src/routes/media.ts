import type { Env } from '../shared/types';
import { authenticateAccount, requireSession } from '../account/api-auth';
import type { RequestPortalContext } from '../account/portal-host';
import { getMessageMediaForTenant } from '../db';
import { mimeToExtension } from '../shared/media';
import { jsonResponse } from '../shared/http';

export async function handleMediaRoutes(
  request: Request,
  env: Env,
  url: URL,
  portal?: RequestPortalContext,
): Promise<Response | null> {
  // -------------------------------------------------------------------------
  // APIS DO ATENDIMENTO WHATSAPP MULTI-CHAT (AUTENTICADAS)
  // -------------------------------------------------------------------------
  if (url.pathname === '/api/time') {
    const auth = await authenticateAccount(request, env, portal);
    if ('response' in auth) return auth.response;
    return jsonResponse(
      {
        server_time: new Date().toISOString(),
        timezone: 'America/Sao_Paulo',
      },
      200,
      { 'cache-control': 'no-cache' },
    );
  }

  // Entrega segura e isolada por clínica de fotos/áudios armazenados no R2 (com suporte a Range e download)
  if (url.pathname === '/api/media' && request.method === 'GET') {
    const auth = await requireSession(request, env, portal);
    if ('response' in auth) return auth.response;

    const msgId = parseInt(url.searchParams.get('msg_id') || '0', 10);
    if (!msgId) {
      return jsonResponse({ error: 'msg_id obrigatório' }, 400);
    }

    const attachment = url.searchParams.get('attachment');
    if (attachment !== null && !/^[0-9]$/.test(attachment))
      return jsonResponse({ error: 'Anexo inválido.' }, 400);
    const record =
      attachment === null
        ? await getMessageMediaForTenant(env.DB, auth.session.tenantId, msgId)
        : await env.DB.prepare(`SELECT a.media_key,a.media_mime FROM message_attachments a JOIN messages m ON m.id=a.message_id
          WHERE m.tenant_id=?1 AND m.channel='instagram' AND m.id=?2 AND a.position=?3`)
            .bind(auth.session.tenantId, msgId, Number(attachment))
            .first<{ media_key: string; media_mime: string }>();
    if (!record || !record.media_key) {
      return jsonResponse({ error: 'Mídia não encontrada.' }, 404);
    }
    if (!env.MEDIA_BUCKET) {
      return jsonResponse({ error: 'Armazenamento de mídia (R2) indisponível.' }, 503);
    }

    const rangeHeader = request.headers.get('range');
    const obj = await env.MEDIA_BUCKET.get(
      record.media_key,
      rangeHeader ? { range: request.headers } : undefined,
    );
    if (!obj) {
      return jsonResponse({ error: 'Mídia expirada (retenção de 30 dias).' }, 410);
    }

    const contentType =
      record.media_mime || obj.httpMetadata?.contentType || 'application/octet-stream';
    const ext = mimeToExtension(contentType);
    const isDownload =
      url.searchParams.get('download') === '1' ||
      !/^(image\/(jpeg|png|webp|gif)|audio\/[a-z0-9.+-]+)(?:;|$)/i.test(contentType);

    const headers = new Headers();
    headers.set('Content-Type', contentType);
    headers.set('Accept-Ranges', 'bytes');
    headers.set('Cache-Control', 'private, max-age=3600');
    headers.set('X-Content-Type-Options', 'nosniff');
    if (isDownload) {
      headers.set('Content-Disposition', `attachment; filename="pazo-midia-${msgId}.${ext}"`);
    }

    const rangeInfo = obj.range as { offset?: number; length?: number } | undefined;
    if (
      rangeHeader &&
      rangeInfo &&
      typeof rangeInfo.offset === 'number' &&
      typeof rangeInfo.length === 'number'
    ) {
      const start = rangeInfo.offset;
      const end = start + rangeInfo.length - 1;
      headers.set('Content-Range', `bytes ${start}-${end}/${obj.size}`);
      headers.set('Content-Length', String(rangeInfo.length));
      return new Response(obj.body, { status: 206, headers });
    }

    headers.set('Content-Length', String(obj.size));
    return new Response(obj.body, { status: 200, headers });
  }

  return null;
}
