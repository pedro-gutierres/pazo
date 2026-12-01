// Tudo que fala com o WhatsApp (Meta): validar quem mandou, ler o que chegou, baixar mídias e enviar resposta.
import type { Env, InboundJob, WhatsAppReferral } from '../../shared/types';
import { readBounded } from '../../shared/http';
import { whatsappBsuid, whatsappContactPhone, whatsappRecipient } from './whatsapp-address';

// A Meta assina cada mensagem com o "app secret". Se a assinatura não bater,
// alguém está fingindo ser a Meta e a requisição é descartada.
export async function verifySignature(
  raw: ArrayBuffer,
  header: string | null,
  secrets: string,
): Promise<boolean> {
  if (!header || !header.startsWith('sha256=')) return false;
  const hex = header.slice(7);
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return false;
  const sig = new Uint8Array(hex.match(/.{2}/g)!.map((b) => parseInt(b, 16)));

  for (const secret of (secrets ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    // crypto.subtle.verify compara em tempo constante
    if (await crypto.subtle.verify('HMAC', key, sig, raw)) return true;
  }
  return false;
}

// Transforma o JSON da Meta numa lista simples de mensagens (texto, áudio ou imagem).
// Avisos de "entregue/lido" (statuses) são ignorados aqui de propósito.
const referralFields = [
  'source_url',
  'source_id',
  'source_type',
  'headline',
  'body',
  'media_type',
  'ctwa_clid',
] as const;

function readReferral(value: unknown): WhatsAppReferral | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const referral: WhatsAppReferral = {};
  const fields = value as Record<string, unknown>;
  for (const field of referralFields) {
    const item = fields[field];
    if (typeof item === 'string' && item.trim()) referral[field] = item;
  }
  if (Object.keys(referral).length) return referral;
}

interface WhatsAppWebhookContact {
  wa_id?: string;
  user_id?: string;
  parent_user_id?: string;
  profile?: {
    name?: string;
    username?: string;
  };
}

interface WhatsAppWebhookMessage {
  id?: string;
  from?: string;
  from_user_id?: string;
  from_parent_user_id?: string;
  type?: string;
  timestamp?: string | number;
  text?: { body?: string };
  audio?: { id?: string; mime_type?: string };
  voice?: { id?: string; mime_type?: string };
  image?: { id?: string; mime_type?: string; caption?: string };
  referral?: unknown;
}

interface WhatsAppWebhookPayload {
  object?: unknown;
  entry?: Array<{
    id?: unknown;
    changes?: Array<{
      field?: unknown;
      value?: {
        metadata?: { phone_number_id?: string };
        messages?: WhatsAppWebhookMessage[];
        contacts?: WhatsAppWebhookContact[];
      };
    }>;
  }>;
}

export function extractJobs(rawPayload: unknown): InboundJob[] {
  const jobs: InboundJob[] = [];
  if (!rawPayload || typeof rawPayload !== 'object') return jobs;
  const payload = rawPayload as WhatsAppWebhookPayload;
  if (payload.object !== 'whatsapp_business_account') return jobs;

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== 'messages') continue;
      const value = change.value;
      const phoneNumberId: string | undefined = value?.metadata?.phone_number_id;
      if (!phoneNumberId) continue;

      for (const m of value?.messages ?? []) {
        const phone = whatsappContactPhone(m.from);
        const userId = whatsappBsuid(m.from_user_id) ?? whatsappBsuid(m.from_parent_user_id);
        const address = phone ?? userId;
        if (!address || typeof m.id !== 'string' || !m.id.trim()) continue;
        const contact = (value?.contacts ?? []).find(
          (c) =>
            (phone && whatsappContactPhone(c?.wa_id) === phone) ||
            (userId && (c?.user_id === userId || c?.parent_user_id === userId)),
        );
        let text: string | null = null;
        let mediaId: string | undefined;
        let mimeType: string | undefined;

        if (m.type === 'text') {
          text = m.text?.body ?? null;
        } else if (m.type === 'audio' || m.type === 'voice') {
          const audioObj = m.audio ?? m.voice;
          mediaId = audioObj?.id;
          mimeType = audioObj?.mime_type;
        } else if (m.type === 'image') {
          mediaId = m.image?.id;
          mimeType = m.image?.mime_type;
          text = m.image?.caption ?? null;
        }

        const referral = readReferral(m.referral);
        const timestamp = Number(m.timestamp);
        jobs.push({
          phoneNumberId,
          ...(typeof entry.id === 'string' && /^\d{1,32}$/.test(entry.id)
            ? { wabaId: entry.id }
            : {}),
          from: phone ?? whatsappContactPhone(contact?.wa_id) ?? address,
          ...(userId ? { fromUserId: userId } : {}),
          contactName: contact?.profile?.name,
          ...(typeof contact?.profile?.username === 'string'
            ? { contactUsername: contact.profile.username.slice(0, 128) }
            : {}),
          waMessageId: m.id,
          type: m.type ?? 'unknown',
          text,
          ...(mediaId ? { mediaId } : {}),
          ...(mimeType ? { mimeType } : {}),
          ...(referral ? { referral } : {}),
          ...(Number.isSafeInteger(timestamp) && timestamp > 0 ? { timestamp } : {}),
        });
      }
    }
  }
  return jobs;
}

export interface DownloadedWhatsAppMedia {
  bytes: ArrayBuffer;
  mimeType: string;
}

// Baixa mídia recebida via WhatsApp Cloud API (1: consulta URL temporária, 2: baixa bytes com Bearer token).
export async function fetchWhatsAppMedia(
  env: Env,
  token: string,
  mediaId: string,
  maxBytes: number,
) {
  const metaRes = await fetch(
    `https://graph.facebook.com/${env.GRAPH_VERSION}/${encodeURIComponent(mediaId)}`,
    {
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
      headers: { authorization: `Bearer ${token}` },
    },
  );
  if (!metaRes.ok) {
    throw new Error(`Meta media lookup ${metaRes.status}: ${(await metaRes.text()).slice(0, 300)}`);
  }

  const meta = (await metaRes.json()) as { url?: string; mime_type?: string; file_size?: number };
  if (!meta.url) {
    throw new Error('Meta media lookup não retornou URL temporária.');
  }
  if (typeof meta.file_size === 'number' && meta.file_size > maxBytes) {
    throw new Error(`Arquivo de mídia excede o limite (${meta.file_size} bytes).`);
  }

  const downloadUrl = new URL(meta.url);
  if (
    downloadUrl.protocol !== 'https:' ||
    !['lookaside.fbsbx.com', 'lookaside.facebook.com'].includes(downloadUrl.hostname) ||
    downloadUrl.username ||
    downloadUrl.password ||
    downloadUrl.port
  )
    throw new Error('Meta media URL inválida.');
  const binRes = await fetch(downloadUrl, {
    signal: AbortSignal.timeout(15_000),
    redirect: 'error',
    headers: { authorization: `Bearer ${token}` },
  });
  if (!binRes.ok) {
    throw new Error(`Meta media download ${binRes.status}`);
  }

  const contentLength = binRes.headers.get('content-length');
  const length = contentLength === null ? null : Number(contentLength);
  if ((length !== null && (!Number.isSafeInteger(length) || length > maxBytes)) || !binRes.body) {
    await binRes.body?.cancel();
    throw new Error('Arquivo de mídia excede o limite ou está indisponível.');
  }
  return {
    stream: binRes.body,
    contentLength: length,
    fileSize: meta.file_size,
    mimeType: meta.mime_type || binRes.headers.get('content-type') || 'application/octet-stream',
  };
}

export async function downloadWhatsAppMedia(
  env: Env,
  token: string,
  mediaId: string,
  maxBytes = 10 * 1024 * 1024,
): Promise<DownloadedWhatsAppMedia> {
  const { stream, mimeType } = await fetchWhatsAppMedia(env, token, mediaId, maxBytes);
  try {
    return { bytes: await readBounded(stream, maxBytes), mimeType };
  } catch {
    throw new Error('Arquivo de mídia excede o limite.');
  }
}

// Converte ArrayBuffer para Base64 em blocos para evitar estouro de pilha em arquivos grandes.
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

export class WhatsAppSendError extends Error {
  constructor(
    readonly definitelyUnsent: boolean,
    readonly retryable: boolean,
    message: string,
    readonly metaCode?: number,
    readonly metaStatus?: number,
  ) {
    super(message);
  }
}

export function isWhatsAppAccountError(code?: number, status?: number) {
  return status === 401 || [10, 190, 200, 131031, 133010].includes(code ?? 0);
}

async function rejectedMessage(response: Response, beforeSend = false) {
  const { status } = response;
  const data = (await response.json().catch(() => null)) as MetaGraphErrorPayload | null;
  const code = data?.error?.code;
  const accountError = isWhatsAppAccountError(code, status);
  return new WhatsAppSendError(
    beforeSend || (status >= 400 && status < 500),
    !accountError && (beforeSend || status === 429),
    `WhatsApp respondeu ${status}.`,
    code,
    status,
  );
}

// Envia uma mensagem de texto pelo número da clínica.
export async function sendTypingIndicator(
  env: Env,
  phoneNumberId: string,
  token: string,
  messageId: string,
) {
  const response = await fetch(
    `https://graph.facebook.com/${env.GRAPH_VERSION}/${phoneNumberId}/messages`,
    {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(2000),
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: messageId,
        typing_indicator: { type: 'text' },
      }),
    },
  );
  return response.ok;
}

export async function sendText(
  env: Env,
  phoneNumberId: string,
  token: string,
  to: string,
  body: string,
): Promise<string | null> {
  const res = await fetch(
    `https://graph.facebook.com/${env.GRAPH_VERSION}/${phoneNumberId}/messages`,
    {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        ...whatsappRecipient(to),
        type: 'text',
        text: { body },
      }),
    },
  );
  if (!res.ok) throw await rejectedMessage(res);
  const data = (await res.json()) as { messages?: { id: string }[] };
  return data.messages?.[0]?.id ?? null;
}

export async function sendAudio(
  env: Env,
  phoneNumberId: string,
  token: string,
  to: string,
  bytes: Uint8Array<ArrayBuffer>,
) {
  const form = new FormData();
  form.set('messaging_product', 'whatsapp');
  form.set('file', new Blob([bytes], { type: 'audio/mpeg' }), 'reply.mp3');
  let media: { id?: string };
  try {
    const uploaded = await fetch(
      `https://graph.facebook.com/${env.GRAPH_VERSION}/${phoneNumberId}/media`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: form,
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!uploaded.ok) throw await rejectedMessage(uploaded, true);
    media = (await uploaded.json()) as { id?: string };
  } catch (error) {
    if (error instanceof WhatsAppSendError) throw error;
    throw new WhatsAppSendError(true, true, 'Falha ao preparar áudio para envio.', undefined, 503);
  }
  if (!media.id)
    throw new WhatsAppSendError(true, true, 'O WhatsApp não aceitou o arquivo de áudio.');
  const sent = await fetch(
    `https://graph.facebook.com/${env.GRAPH_VERSION}/${phoneNumberId}/messages`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        ...whatsappRecipient(to),
        type: 'audio',
        audio: { id: media.id },
      }),
    },
  );
  if (!sent.ok) throw await rejectedMessage(sent);
  return ((await sent.json()) as { messages?: { id: string }[] }).messages?.[0]?.id ?? null;
}

// -----------------------------------------------------------------------------
// META EMBEDDED SIGNUP & DIAGNÓSTICO DE CONEXÃO WHATSAPP CLOUD API
// -----------------------------------------------------------------------------
interface MetaGraphErrorPayload {
  error?: { message?: string; type?: string; code?: number; error_subcode?: number };
}

async function parseMetaError(res: Response, fallbackPrefix: string): Promise<string> {
  const text = await res.text();
  try {
    const parsed = JSON.parse(text) as MetaGraphErrorPayload;
    if (parsed?.error?.message) {
      return `${fallbackPrefix} (${res.status}): ${parsed.error.message}`;
    }
  } catch {}
  return `${fallbackPrefix} (${res.status}): ${text.slice(0, 300)}`;
}

export async function exchangeMetaOAuthCode(
  env: Env,
  appId: string,
  appSecret: string,
  code: string,
): Promise<string> {
  const graphVersion = env.GRAPH_VERSION || 'v26.0';
  const params = new URLSearchParams({
    client_id: appId,
    client_secret: appSecret,
    code,
  });

  const res = await fetch(`https://graph.facebook.com/${graphVersion}/oauth/access_token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
    signal: AbortSignal.timeout(8000),
    redirect: 'error',
  });

  if (!res.ok) {
    throw new Error(await parseMetaError(res, 'Falha na troca do código OAuth com a Meta'));
  }

  const data = (await res.json()) as { access_token?: string };
  const token = data.access_token?.trim();
  if (!token) {
    throw new Error('A Meta não retornou access_token válido na troca OAuth.');
  }
  return token;
}

export async function inspectMetaWhatsAppToken(
  env: Env,
  appId: string,
  appSecret: string,
  token: string,
): Promise<string[] | null> {
  const query = new URLSearchParams({ input_token: token });
  const response = await fetch(
    `https://graph.facebook.com/${env.GRAPH_VERSION || 'v26.0'}/debug_token?${query}`,
    {
      headers: { authorization: `Bearer ${appId}|${appSecret}` },
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    },
  );
  if (!response.ok) throw new Error('META_TOKEN_INSPECTION_FAILED');
  const { data } = (await response.json()) as {
    data?: {
      app_id?: string;
      is_valid?: boolean;
      scopes?: string[];
      granular_scopes?: { scope: string; target_ids?: string[] }[];
    };
  };
  if (!data?.is_valid || data.app_id !== appId) return null;
  const grants = data.granular_scopes ?? [];
  const scopes = new Set([...(data.scopes ?? []), ...grants.map((grant) => grant.scope)]);
  if (!scopes.has('whatsapp_business_management') || !scopes.has('whatsapp_business_messaging'))
    return null;
  return [
    ...new Set(
      grants
        .filter((grant) => grant.scope === 'whatsapp_business_management')
        .flatMap((grant) => grant.target_ids ?? [])
        .filter((id) => /^\d{1,32}$/.test(id)),
    ),
  ];
}

export interface MetaPhoneNumberInfo {
  id: string;
  display_phone_number?: string;
  verified_name?: string;
  quality_rating?: string;
  code_verification_status?: string;
  name_status?: string;
  platform_type?: string;
  is_on_biz_app?: boolean;
  status?: string;
}

export async function wabaHasPhoneNumber(env: Env, token: string, wabaId: string, phoneId: string) {
  const endpoint = `https://graph.facebook.com/${env.GRAPH_VERSION || 'v26.0'}/${wabaId}/phone_numbers`;
  const query = new URLSearchParams({ fields: 'id', limit: '100' });
  for (let page = 0; page < 10; page++) {
    const response = await fetch(`${endpoint}?${query}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error('META_WABA_LOOKUP_FAILED');
    const { data, paging } = (await response.json()) as {
      data?: { id: string }[];
      paging?: { next?: string; cursors?: { after?: string } };
    };
    if (data?.some((number) => number.id === phoneId)) return true;
    if (!paging?.next) return false;
    if (!paging.cursors?.after) throw new Error('META_WABA_CURSOR_MISSING');
    query.set('after', paging.cursors.after);
  }
  throw new Error('META_WABA_LOOKUP_LIMIT');
}

export async function fetchMetaPhoneNumberInfo(
  env: Env,
  token: string,
  phoneNumberId: string,
  onboarding = false,
): Promise<MetaPhoneNumberInfo> {
  const graphVersion = env.GRAPH_VERSION || 'v26.0';
  const res = await fetch(
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(phoneNumberId)}?fields=id,display_phone_number,verified_name,quality_rating,code_verification_status,name_status,platform_type${onboarding ? ',is_on_biz_app,status' : ''}`,
    { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) },
  );
  if (!res.ok) {
    throw await rejectedMessage(res);
  }
  return (await res.json()) as MetaPhoneNumberInfo;
}

export async function subscribeAppToWaba(env: Env, token: string, wabaId: string) {
  return whatsappGraphPost(env, token, wabaId, 'subscribed_apps');
}

export async function registerWhatsAppNumber(
  env: Env,
  token: string,
  phoneId: string,
  pin: string,
) {
  return whatsappGraphPost(env, token, phoneId, 'register', { messaging_product: 'whatsapp', pin });
}

export async function whatsappGraphPost(
  env: Env,
  token: string,
  id: string,
  edge: 'register' | 'subscribed_apps' | 'smb_app_data' | 'messages',
  body?: Record<string, unknown>,
) {
  try {
    const response = await fetch(
      `https://graph.facebook.com/${env.GRAPH_VERSION || 'v26.0'}/${encodeURIComponent(id)}/${edge}`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(8000),
        redirect: 'error',
      },
    );
    return {
      ok: response.ok,
      status: response.status,
      data: (await response.json().catch(() => null)) as {
        success?: boolean;
        request_id?: string;
        messages?: { id?: string }[];
        error?: { code?: number };
      } | null,
    };
  } catch (error) {
    console.error('[WHATSAPP_GRAPH_REQUEST_FAILED]', {
      edge,
      error: error instanceof Error ? error.message : String(error),
    });
    return { ok: false, status: 503, data: null };
  }
}
