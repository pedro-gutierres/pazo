import { jsonResponse } from './http';

export const ASSISTANT_RESPONSE_HEADERS = { 'Cache-Control': 'no-store' };

export function assistantResponse(data: unknown, status = 200) {
  return jsonResponse(data, status, ASSISTANT_RESPONSE_HEADERS);
}

export function sameOriginRequest(request: Request) {
  const origin = request.headers.get('origin');
  return (
    (!origin || origin === new URL(request.url).origin) &&
    request.headers.get('sec-fetch-site') !== 'cross-site'
  );
}

export async function readAssistantBody(
  request: Request,
  maxBytes = 8192,
): Promise<Record<string, unknown> | Response> {
  if (!sameOriginRequest(request)) {
    return assistantResponse({ error: 'Origem da solicitação inválida.' }, 403);
  }
  if (
    request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json'
  ) {
    return assistantResponse({ error: 'Envie os dados em JSON.' }, 415);
  }
  if (Number(request.headers.get('content-length')) > maxBytes) {
    return assistantResponse({ error: 'Solicitação muito grande.' }, 413);
  }
  const reader = request.body?.getReader();
  if (!reader) return assistantResponse({ error: 'JSON inválido.' }, 400);
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
  try {
    let text = '';
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > maxBytes) {
        await reader.cancel();
        return assistantResponse({ error: 'Solicitação muito grande.' }, 413);
      }
      text += decoder.decode(value, { stream: true });
    }
    const data: unknown = JSON.parse(text + decoder.decode());
    if (data && typeof data === 'object' && !Array.isArray(data))
      return data as Record<string, unknown>;
  } catch {
    await reader.cancel().catch(() => undefined);
  } finally {
    reader.releaseLock();
  }
  return assistantResponse({ error: 'JSON inválido.' }, 400);
}

export const MAX_ASSISTANT_MESSAGE_LENGTH = 2_000;
export const ASSISTANT_REQUEST_LEASE_MS = 45_000;

export function isAssistantRequestId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(id);
}

export async function assistantDigest(bytes: BufferSource) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function assistantRequestPending() {
  return jsonResponse(
    {
      error: 'Sua mensagem está sendo processada. Tente novamente em alguns segundos.',
      code: 'REQUEST_PENDING',
    },
    409,
    { 'Cache-Control': 'no-store', 'Retry-After': '3' },
  );
}

export function assistantTemporarilyLimited(seconds: number) {
  return jsonResponse(
    { error: 'Aguarde um pouco e tente novamente.', code: 'SUPPORT_TEMPORARILY_LIMITED' },
    429,
    { 'Cache-Control': 'no-store', 'Retry-After': String(seconds) },
  );
}

export function assistantRequestMismatch() {
  return assistantResponse(
    { error: 'Identificador já usado para outra mensagem.', code: 'REQUEST_MISMATCH' },
    409,
  );
}

export function assistantUnavailable(messageSaved: boolean) {
  return assistantResponse(
    {
      error: 'A IA está indisponível no momento. Tente novamente em instantes.',
      code: 'AI_UNAVAILABLE',
      messageSaved,
    },
    502,
  );
}
