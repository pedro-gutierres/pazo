import { AppError } from './errors';
import { jsonResponse } from './http';

export const ASSISTANT_RESPONSE_HEADERS = { 'Cache-Control': 'no-store' };

export function assistantResponse(data: unknown, status = 200) {
  return jsonResponse(data, status, ASSISTANT_RESPONSE_HEADERS);
}

export function assistantError(
  status: number,
  message: string,
  code?: string,
  extra?: Record<string, unknown>,
) {
  return new AppError(status, code, message, ASSISTANT_RESPONSE_HEADERS, extra);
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
): Promise<Record<string, unknown>> {
  if (!sameOriginRequest(request)) {
    throw assistantError(403, 'Origem da solicitação inválida.');
  }
  if (
    request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json'
  ) {
    throw assistantError(415, 'Envie os dados em JSON.');
  }
  if (Number(request.headers.get('content-length')) > maxBytes) {
    throw assistantError(413, 'Solicitação muito grande.');
  }
  const reader = request.body?.getReader();
  if (!reader) throw assistantError(400, 'JSON inválido.');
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
        throw assistantError(413, 'Solicitação muito grande.');
      }
      text += decoder.decode(value, { stream: true });
    }
    const data: unknown = JSON.parse(text + decoder.decode());
    if (data && typeof data === 'object' && !Array.isArray(data))
      return data as Record<string, unknown>;
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof AppError) throw error;
  } finally {
    reader.releaseLock();
  }
  throw assistantError(400, 'JSON inválido.');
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
  return new AppError(
    409,
    'REQUEST_PENDING',
    'Sua mensagem está sendo processada. Tente novamente em alguns segundos.',
    { 'Cache-Control': 'no-store', 'Retry-After': '3' },
  );
}

export function assistantTemporarilyLimited(seconds: number) {
  return new AppError(429, 'SUPPORT_TEMPORARILY_LIMITED', 'Aguarde um pouco e tente novamente.', {
    'Cache-Control': 'no-store',
    'Retry-After': String(seconds),
  });
}

export function assistantRequestMismatch() {
  return assistantError(409, 'Identificador já usado para outra mensagem.', 'REQUEST_MISMATCH');
}

export function assistantUnavailable(messageSaved: boolean) {
  return assistantError(
    502,
    'A IA está indisponível no momento. Tente novamente em instantes.',
    'AI_UNAVAILABLE',
    { messageSaved },
  );
}
