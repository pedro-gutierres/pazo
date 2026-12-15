import type { Env } from '../shared/types';
import { authenticateAccount, type RequestPortalContext } from '../account';
import { requireSession } from '../app/workspace/workspace-session';
import { getInstagramAttachmentForTenant, getMessageMediaForTenant } from '../channels';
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
    await authenticateAccount(request, env, portal);
    return jsonResponse(
      {
        server_time: new Date().toISOString(),
        timezone: 'America/Sao_Paulo',
      },
      200,
      { 'cache-control': 'no-cache' },
    );
  }

  // Entrega segura e isolada por negócio de fotos/áudios armazenados no R2 (com suporte a Range e download)
  if (url.pathname === '/api/media' && request.method === 'GET') {
    const auth = await requireSession(request, env, portal);

    const msgId = parseInt(url.searchParams.get('msg_id') || '0', 10);
    if (!msgId) {
      return jsonResponse({ error: 'msg_id obrigatório' }, 400);
    }

    const attachment = url.searchParams.get('attachment');
    if (attachment !== null && !/^[0-9]$/.test(attachment))
      return jsonResponse({ error: 'Anexo inválido.' }, 400);
    const rawConversationId = url.searchParams.get('conversation_id')?.trim() || undefined;
    const rawAccountId = url.searchParams.get('channel_account_id');
    let channelAccountId: number | undefined;
    if (rawAccountId !== null) {
      const parsed = Number(rawAccountId);
      if (!Number.isSafeInteger(parsed) || parsed < 1) {
        return jsonResponse({ error: 'Mídia não encontrada.' }, 404);
      }
      channelAccountId = parsed;
    }
    const scope =
      rawConversationId || channelAccountId !== undefined
        ? { conversationId: rawConversationId, channelAccountId }
        : undefined;
    const record =
      attachment === null
        ? await getMessageMediaForTenant(env.DB, auth.session.tenantId, msgId, scope)
        : await getInstagramAttachmentForTenant(
            env.DB,
            auth.session.tenantId,
            msgId,
            Number(attachment),
            scope,
          );
    if (!record?.media_key) {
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
