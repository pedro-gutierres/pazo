import { metaMediaUserAgent } from '../../shared/media';
import type { Env, InstagramAttachment, InstagramMessage } from '../../shared/types';
import { readBounded } from '../../shared/http';
import { logInfo, logWarn } from '../../shared/log';

export const instagramGraph = 'https://graph.facebook.com/v27.0';
export const instagramWindowMs = 24 * 60 * 60 * 1000;

export async function instagramGraphFailure(stage: string, response?: Response) {
  const payload = await response
    ?.json<{ error?: { code?: number; error_subcode?: number } }>()
    .catch(() => undefined);
  logWarn('INSTAGRAM_CONNECT_FAILED', {
    channel: 'instagram',
    details: {
      stage,
      http_status: response?.status,
      graph_code: typeof payload?.error?.code === 'number' ? payload.error.code : undefined,
      graph_subcode:
        typeof payload?.error?.error_subcode === 'number' ? payload.error.error_subcode : undefined,
    },
  });
}

export async function instagramGraphGet<T>(path: string, token: string, stage: string): Promise<T> {
  const response = await fetch(instagramGraph + path, {
    headers: { authorization: `Bearer ${token}` },
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    await instagramGraphFailure(stage, response);
    throw new Error('INSTAGRAM_GRAPH_REJECTED');
  }
  return response.json<T>();
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function instagramId(value: unknown): string | null {
  return typeof value === 'string' && /^\d{1,40}$/.test(value) ? value : null;
}

/**
 * Se a Página do Facebook vinculada foi compartilhada no login. Sem ela, a Meta pode não
 * entregar webhooks de `messages` (limitação temporária do Login Unificado).
 * - `shared`: o token tem pelo menos uma Página atribuída.
 * - `not_shared`: login pelo Facebook (`pages_show_list` concedida) sem nenhuma Página.
 * - `not_requested`: configuração compatível com o Login do Instagram, que não pede Página.
 * - `unknown`: a Meta não confirmou as permissões ou as Páginas.
 *
 * Tokens de usuário do sistema (BISU) não listam as Páginas em `granular_scopes`; as
 * Páginas escolhidas aparecem em `/me/assigned_pages`, como as contas do Instagram em
 * `/me/assigned_instagram_accounts`.
 */
export type InstagramLinkedPage = 'shared' | 'not_shared' | 'not_requested' | 'unknown';

async function instagramGrantedScopes(token: string, appId: string, appSecret: string) {
  const url = new URL(instagramGraph + '/debug_token');
  url.searchParams.set('input_token', token);
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${appId}|${appSecret}` },
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    await instagramGraphFailure('read_granted_scopes', response);
    return null;
  }
  const data = object((await response.json<{ data?: unknown }>()).data);
  const scopes = new Set<string>();
  if (Array.isArray(data?.scopes))
    for (const scope of data.scopes) if (typeof scope === 'string') scopes.add(scope);
  if (Array.isArray(data?.granular_scopes))
    for (const item of data.granular_scopes) {
      const scope = object(item)?.scope;
      if (typeof scope === 'string') scopes.add(scope);
    }
  return scopes.size ? scopes : null;
}

export async function instagramLinkedPage(
  token: string,
  appId: string,
  appSecret: string,
): Promise<InstagramLinkedPage> {
  try {
    const scopes = await instagramGrantedScopes(token, appId, appSecret);
    if (!scopes) return 'unknown';
    if (!scopes.has('pages_show_list')) return 'not_requested';
    const pages = await instagramGraphGet<{ data?: unknown[] }>(
      '/me/assigned_pages?fields=id&limit=1',
      token,
      'list_assigned_pages',
    );
    const shared =
      Array.isArray(pages.data) && pages.data.some((page) => instagramId(object(page)?.id));
    logInfo('INSTAGRAM_LINKED_PAGE', { channel: 'instagram', details: { shared } });
    return shared ? 'shared' : 'not_shared';
  } catch (error) {
    if (!(error instanceof Error && error.message === 'INSTAGRAM_GRAPH_REJECTED'))
      await instagramGraphFailure('read_linked_page');
    return 'unknown';
  }
}

export function instagramMediaType(mime: string): InstagramAttachment['type'] | null {
  if (['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(mime)) return 'image';
  if (
    [
      'audio/aac',
      'audio/mp4',
      'audio/wav',
      'audio/x-wav',
      'audio/x-m4a',
      'audio/mpeg',
      'audio/ogg',
    ].includes(mime)
  )
    return 'audio';
  return null;
}

export function instagramMediaLimit(type: InstagramAttachment['type']) {
  return (type === 'image' ? 5 : 10) * 1024 * 1024;
}

function metaMediaUrl(url: string) {
  if (!/^[\x21-\x7e]+$/.test(url)) return false;
  try {
    const parsed = new URL(url);
    // Domínios de mídia da Meta: o link do anexo pode redirecionar entre eles.
    const domains = ['fbcdn.net', 'cdninstagram.com', 'fbsbx.com', 'instagram.com', 'facebook.com'];
    return (
      parsed.protocol === 'https:' &&
      !parsed.port &&
      !parsed.username &&
      !parsed.password &&
      domains.some((domain) => parsed.hostname === domain || parsed.hostname.endsWith('.' + domain))
    );
  } catch {
    return false;
  }
}

function instagramAdReferral(value: unknown): InstagramMessage['referral'] {
  const referral = object(value);
  if (referral?.source !== 'ADS' || referral.type !== 'OPEN_THREAD') return;
  const rawId = referral.ad_id;
  const adId = instagramId(
    typeof rawId === 'number' && Number.isSafeInteger(rawId) ? String(rawId) : rawId,
  );
  if (!adId) return;
  const title = object(referral.ads_context_data)?.ad_title;
  return {
    adId,
    ...(typeof title === 'string' && title.trim() ? { title: title.trim().slice(0, 300) } : {}),
  };
}

function instagramAttachments(raw: unknown): InstagramAttachment[] {
  const attachments: InstagramAttachment[] = [];
  if (!Array.isArray(raw)) return attachments;
  for (const rawAttachment of raw.slice(0, 10)) {
    const attachment = object(rawAttachment);
    const url = object(attachment?.payload)?.url;
    if (
      (attachment?.type === 'image' || attachment?.type === 'audio') &&
      typeof url === 'string' &&
      url.length < 8000 &&
      metaMediaUrl(url)
    )
      attachments.push({ type: attachment.type, url });
  }
  return attachments;
}

export function extractInstagramJobs(payload: unknown): InstagramMessage[] {
  const root = object(payload);
  if (root?.object !== 'instagram' || !Array.isArray(root.entry)) return [];
  const jobs: InstagramMessage[] = [];
  for (const rawEntry of root.entry) {
    const entry = object(rawEntry);
    const account = instagramId(entry?.id);
    if (!account || !Array.isArray(entry?.messaging)) continue;
    for (const rawEvent of entry.messaging) {
      const event = object(rawEvent);
      const message = object(event?.message);
      const sender = instagramId(object(event?.sender)?.id);
      const recipient = instagramId(object(event?.recipient)?.id);
      const timestampMs = event?.timestamp;
      const mid = message?.mid;
      // Echo: a própria conta enviou ao contato (pelo app do Instagram ou pelo Pazo).
      const echo =
        message?.is_echo === true &&
        sender === account &&
        Boolean(recipient) &&
        recipient !== account;
      if (echo) {
        const echoText =
          typeof message?.text === 'string' && message.text.trim()
            ? message.text.slice(0, 10_000)
            : null;
        const hasMedia = Array.isArray(message?.attachments) && message.attachments.length > 0;
        if (
          !message?.is_deleted &&
          typeof mid === 'string' &&
          mid.trim() &&
          mid.length <= 512 &&
          typeof timestampMs === 'number' &&
          Number.isSafeInteger(timestampMs) &&
          timestampMs > 0 &&
          (echoText || hasMedia)
        ) {
          const echoAttachments = instagramAttachments(message?.attachments);
          jobs.push({
            channel: 'instagram',
            externalAccountId: account,
            externalContactId: recipient!,
            externalMessageId: mid,
            timestampMs,
            // Vídeo, post ou figurinha não são copiados: fica só o registro do envio.
            text:
              echoText ?? (echoAttachments.length ? null : 'Mídia enviada pelo app do Instagram'),
            attachments: echoAttachments,
            echo: true,
          });
        }
        continue;
      }
      if (
        !event ||
        !message ||
        !sender ||
        sender === account ||
        recipient !== account ||
        event.read ||
        event.delivery ||
        message.is_echo ||
        message.is_deleted ||
        message.is_self ||
        typeof mid !== 'string' ||
        !mid.trim() ||
        mid.length > 512 ||
        typeof timestampMs !== 'number' ||
        !Number.isSafeInteger(timestampMs) ||
        timestampMs <= 0
      )
        continue;
      const text =
        typeof message.text === 'string' && message.text.trim()
          ? message.text.slice(0, 10_000)
          : null;
      const attachments = instagramAttachments(message.attachments);
      const referral = instagramAdReferral(message.referral);
      if (text || attachments.length)
        jobs.push({
          channel: 'instagram',
          externalAccountId: account,
          externalContactId: sender,
          externalMessageId: mid,
          timestampMs,
          text,
          attachments,
          ...(referral ? { referral } : {}),
        });
    }
  }
  return jobs;
}

export function splitInstagramText(text: string): string[] {
  const encoder = new TextEncoder();
  const segments = new Intl.Segmenter('pt-BR', { granularity: 'grapheme' }).segment(text);
  const parts: string[] = [];
  let part = '';
  let size = 0;
  for (const { segment } of segments) {
    const chars = encoder.encode(segment).byteLength > 1000 ? Array.from(segment) : [segment];
    for (const char of chars) {
      const bytes = encoder.encode(char).byteLength;
      if (size + bytes > 1000) {
        parts.push(part);
        part = '';
        size = 0;
      }
      part += char;
      size += bytes;
    }
  }
  if (part) parts.push(part);
  return parts;
}

export class InstagramSendError extends Error {
  constructor(
    readonly definitelyUnsent: boolean,
    readonly retryable: boolean,
    readonly accountError = false,
  ) {
    super('A Meta não confirmou o envio pelo Instagram.');
  }
}

async function instagramSend(
  accountId: string,
  token: string,
  contactId: string,
  message: unknown,
): Promise<string> {
  const response = await fetch(`${instagramGraph}/${encodeURIComponent(accountId)}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ recipient: { id: contactId }, message }),
    signal: AbortSignal.timeout(12_000),
  });
  const result = await response
    .json<{ message_id?: string; error?: { code?: number; is_transient?: boolean } }>()
    .catch(() => null);
  if (response.ok && result?.message_id) return result.message_id;
  const code = result?.error?.code;
  const rejected = response.status >= 400 && response.status < 500;
  const accountError = code === 190 || code === 102 || response.status === 401;
  throw new InstagramSendError(
    rejected,
    rejected && !accountError && (response.status === 429 || result?.error?.is_transient === true),
    accountError,
  );
}

export const sendInstagramText = (
  _env: Env,
  accountId: string,
  token: string,
  contactId: string,
  text: string,
) => instagramSend(accountId, token, contactId, { text });

export const sendInstagramMedia = (
  accountId: string,
  token: string,
  contactId: string,
  type: InstagramAttachment['type'],
  url: string,
) => instagramSend(accountId, token, contactId, { attachment: { type, payload: { url } } });

export async function getInstagramContact(token: string, id: string) {
  try {
    const response = await fetch(
      `${instagramGraph}/${encodeURIComponent(id)}?fields=name,username`,
      {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(4000),
      },
    );
    if (response.ok) {
      const profile = await response.json<{ username?: string; name?: string }>();
      return {
        username: typeof profile.username === 'string' ? profile.username.slice(0, 100) : null,
        name: typeof profile.name === 'string' ? profile.name.slice(0, 160) : null,
      };
    }
    // O nome é opcional, mas a recusa da Meta fica no log para dar para entender.
    const failure = await response
      .json<{ error?: { code?: number; error_subcode?: number } }>()
      .catch(() => null);
    logWarn('INSTAGRAM_PROFILE_UNAVAILABLE', {
      channel: 'instagram',
      details: {
        status: response.status,
        code: failure?.error?.code ?? 0,
        subcode: failure?.error?.error_subcode ?? 0,
      },
    });
  } catch (error) {
    logWarn('INSTAGRAM_PROFILE_UNAVAILABLE', { channel: 'instagram', error });
  }
  return { username: null, name: null };
}

type GraphAttachment = {
  mime_type?: string;
  image_data?: { url?: string };
  audio_data?: { url?: string };
  file_url?: string;
};

/**
 * Links dos anexos de uma mensagem pela API da Meta, com o token da conta. Serve quando o link
 * do webhook não entrega o arquivo (a Meta devolve uma página no lugar da mídia).
 */
export async function getInstagramAttachments(token: string, messageId: string) {
  try {
    const response = await fetch(
      `${instagramGraph}/${encodeURIComponent(messageId)}?fields=attachments`,
      { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(6000) },
    );
    if (!response.ok) return [];
    const data = await response.json<{ attachments?: { data?: GraphAttachment[] } }>();
    const result: InstagramAttachment[] = [];
    for (const item of data.attachments?.data ?? []) {
      const audio =
        item.audio_data?.url ?? (item.mime_type?.startsWith('audio/') ? item.file_url : undefined);
      const url = item.image_data?.url ?? audio;
      if (typeof url === 'string' && url.length < 8000 && metaMediaUrl(url))
        result.push({ type: item.image_data?.url ? 'image' : 'audio', url });
    }
    return result;
  } catch {
    return [];
  }
}

/** Reconhece o tipo pelos primeiros bytes quando a Meta não manda um content-type útil. */
export function sniffInstagramMime(bytes: ArrayBuffer): string | null {
  const b = new Uint8Array(bytes.slice(0, 12));
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png';
  if (ascii(0, 4) === 'GIF8') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'audio/wav';
  if (ascii(4, 8) === 'ftyp') return 'audio/mp4';
  if (ascii(0, 4) === 'OggS') return 'audio/ogg';
  if (ascii(0, 3) === 'ID3' || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0))
    return 'audio/mpeg';
  return null;
}

/** Baixa o anexo seguindo até 3 redirecionamentos, todos dentro dos domínios de mídia da Meta. */
export async function downloadInstagramMedia(
  attachment: InstagramAttachment,
  token?: string | null,
) {
  const limit = instagramMediaLimit(attachment.type);
  let url = attachment.url;
  for (let hop = 0; hop <= 3; hop++) {
    if (!metaMediaUrl(url)) {
      // Só o domínio vai para o log; o resto do link traz assinatura temporária.
      let host = 'invalid';
      try {
        host = new URL(url).hostname;
      } catch {}
      throw new Error(`${hop ? 'redirect_origin' : 'origin'}:${host}`.slice(0, 80));
    }
    // O servidor de mídia (lookaside) exige o token da conta, como no WhatsApp; sem ele a Meta
    // redireciona para a página de login. O token vai só para esses hosts, nunca para a CDN.
    const host = new URL(url).hostname;
    const lookaside = host === 'lookaside.fbsbx.com' || host === 'lookaside.facebook.com';
    // Sem User-Agent (o fetch do Worker não manda um), a Meta redireciona para
    // www.facebook.com/unsupportedbrowser em vez de entregar o arquivo.
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(9000),
      headers: {
        'user-agent': metaMediaUserAgent,
        ...(lookaside && token ? { authorization: `Bearer ${token}` } : {}),
      },
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) throw new Error(`redirect_${response.status}`);
      url = new URL(location, url).toString();
      continue;
    }
    if (!response.ok || Number(response.headers.get('content-length')) > limit) {
      await response.body?.cancel();
      throw new Error(response.ok ? 'too_large' : `status_${response.status}`);
    }
    const header =
      (response.headers.get('content-type') || '').split(';')[0]?.trim().toLowerCase() ?? '';
    const bytes = await readBounded(response.body, limit);
    const mimeType = instagramMediaType(header) ? header : sniffInstagramMime(bytes);
    if (!mimeType || instagramMediaType(mimeType) !== attachment.type)
      throw new Error(`type_${header || 'none'}@${new URL(url).hostname}`.slice(0, 80));
    return { bytes, mimeType };
  }
  throw new Error('too_many_redirects');
}

export function hexBytes(buffer: ArrayBuffer) {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const encoder = new TextEncoder();
const mediaPath = '/instagram/media';

async function mediaKey(env: Env) {
  const secret = env.TOKEN_ENCRYPTION_KEY?.trim() || env.AUTH_SECRET?.trim();
  if (!secret) throw new Error('Assinatura de mídia indisponível.');
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

function mediaPayload(key: string, expires: number) {
  return encoder.encode(`instagram-outbound-media\n${key}\n${expires}`);
}

export async function instagramMediaUrl(env: Env, origin: string, key: string) {
  const expires = Math.floor(Date.now() / 1000) + 300;
  const signature = await crypto.subtle.sign(
    'HMAC',
    await mediaKey(env),
    mediaPayload(key, expires),
  );
  const url = new URL(mediaPath, origin);
  url.search = new URLSearchParams({
    key,
    expires: String(expires),
    signature: hexBytes(signature),
  }).toString();
  return url.toString();
}

export type SignedInstagramMediaResult =
  | { found: false }
  | { found: true; body: ReadableStream | null; contentType: string; size: number };

export async function loadSignedInstagramMedia(
  env: Env,
  url: URL,
  method: string,
): Promise<SignedInstagramMediaResult | null> {
  if (url.pathname !== mediaPath) return null;
  if (!['GET', 'HEAD'].includes(method) || !env.MEDIA_BUCKET) return { found: false };
  const key = url.searchParams.get('key') || '';
  const expires = Number(url.searchParams.get('expires'));
  const signature = url.searchParams.get('signature') || '';
  if (
    !/^tenants\/[^/]+\/\d{4}-\d{2}\/ig-out-[\da-f-]+$/.test(key) ||
    !/^[0-9a-f]{64}$/.test(signature) ||
    !Number.isSafeInteger(expires) ||
    expires <= Date.now() / 1000
  )
    return { found: false };
  if (
    !(await crypto.subtle.verify(
      'HMAC',
      await mediaKey(env),
      Uint8Array.from(signature.match(/../g)!, (byte) => parseInt(byte, 16)),
      mediaPayload(key, expires),
    ))
  )
    return { found: false };
  const file = await env.MEDIA_BUCKET.get(key);
  if (!file) return { found: false };
  if (method === 'HEAD') await file.body.cancel();
  return {
    found: true,
    body: method === 'HEAD' ? null : file.body,
    contentType: file.httpMetadata?.contentType || 'application/octet-stream',
    size: file.size,
  };
}
