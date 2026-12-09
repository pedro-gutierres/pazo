// Chamada HTTP comum dos adaptadores: tempo-limite, novas tentativas só quando repetir é
// seguro, chave de idempotência e log sem segredo (nunca URL com query, corpo ou token).
import { logWarn } from '../shared/log';

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type IntegrationHttpErrorCode =
  | 'TIMEOUT'
  | 'NETWORK'
  | 'UNAUTHORIZED'
  | 'RATE_LIMITED'
  | 'CLIENT_ERROR'
  | 'SERVER_ERROR'
  | 'INVALID_RESPONSE';

export class IntegrationHttpError extends Error {
  constructor(
    readonly code: IntegrationHttpErrorCode,
    readonly status: number | null,
    readonly body: unknown = null,
  ) {
    super(`INTEGRATION_HTTP_${code}`);
    this.name = 'IntegrationHttpError';
  }
}

export interface IntegrationRequest {
  /** Serviço e operação, só para o log (ex.: `mercadopago`, `create_order`). */
  provider: string;
  operation: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  /** Corpo JSON (vira `content-type: application/json`). */
  json?: unknown;
  /** Corpo de formulário (troca de código e renovação de token). */
  form?: Record<string, string>;
  bearer?: string;
  /** Torna seguro repetir um POST: o serviço descarta a segunda criação. */
  idempotencyKey?: string;
  timeoutMs?: number;
  /** Novas tentativas além da primeira (padrão 2) quando repetir é seguro. */
  retries?: number;
}

export interface IntegrationResponse<T> {
  status: number;
  data: T;
  headers: Headers;
}

export interface IntegrationHttpRuntime {
  fetch: FetchLike;
  sleep?: (ms: number) => Promise<void>;
}

const MAX_BODY_CHARS = 2_000_000;
const RETRY_DELAYS_MS = [300, 900, 2700];

function safeToRepeat(request: IntegrationRequest): boolean {
  const method = request.method ?? 'GET';
  return method === 'GET' || method === 'PUT' || method === 'DELETE' || !!request.idempotencyKey;
}

function buildInit(request: IntegrationRequest): RequestInit {
  const headers: Record<string, string> = { accept: 'application/json', ...request.headers };
  let body: string | undefined;
  if (request.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(request.json);
  } else if (request.form) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(request.form).toString();
  }
  if (request.bearer) headers.authorization = `Bearer ${request.bearer}`;
  if (request.idempotencyKey) headers['x-idempotency-key'] = request.idempotencyKey;
  return {
    method: request.method ?? 'GET',
    headers,
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(request.timeoutMs ?? 10_000),
  };
}

function parseBody(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const SAFE_CODE = /^[A-Za-z0-9_.-]{1,60}$/;

/**
 * O código curto que o serviço devolve no erro (ex.: `invalid_payer`), para o registro dizer o
 * motivo sem guardar mensagens nem dados do cliente. `null` quando não há um código seguro.
 */
export function providerErrorCode(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const value = body as {
    errors?: Array<{ code?: unknown }>;
    error?: unknown;
    transactions?: { payments?: Array<{ status_detail?: unknown }> };
  };
  const candidates = [
    value.errors?.[0]?.code,
    value.error,
    value.transactions?.payments?.[0]?.status_detail,
  ];
  for (const candidate of candidates)
    if (typeof candidate === 'string' && SAFE_CODE.test(candidate)) return candidate;
  return null;
}

/**
 * A mensagem curta do erro em forma de código (ex.: `Invalid_users_involved`), que o registro
 * aceita, só quando não traz e-mail nem números longos que possam identificar alguém.
 */
export function providerErrorMessage(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const value = body as {
    errors?: Array<{ message?: unknown; details?: unknown }>;
    message?: unknown;
  };
  const first = value.errors?.[0];
  const details = Array.isArray(first?.details) ? first.details : [];
  for (const candidate of [first?.message, ...details, value.message]) {
    if (typeof candidate !== 'string') continue;
    const text = candidate.trim().slice(0, 160);
    if (!text || text.includes('@') || /\d{6,}/.test(text)) continue;
    const slug = text
      .replace(/\s+/g, '_')
      .replace(/[^A-Za-z0-9_.:/-]/g, '')
      .slice(0, 120);
    if (slug) return slug;
  }
  return null;
}

function errorFor(status: number, body: unknown): IntegrationHttpError {
  if (status === 401) return new IntegrationHttpError('UNAUTHORIZED', status, body);
  if (status === 429) return new IntegrationHttpError('RATE_LIMITED', status, body);
  if (status >= 500) return new IntegrationHttpError('SERVER_ERROR', status, body);
  return new IntegrationHttpError('CLIENT_ERROR', status, body);
}

function retryable(error: IntegrationHttpError): boolean {
  return ['TIMEOUT', 'NETWORK', 'RATE_LIMITED', 'SERVER_ERROR'].includes(error.code);
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'invalid';
  }
}

async function attempt<T>(
  runtime: IntegrationHttpRuntime,
  request: IntegrationRequest,
): Promise<IntegrationResponse<T>> {
  let response: Response;
  try {
    response = await runtime.fetch(request.url, buildInit(request));
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    throw new IntegrationHttpError(
      name === 'TimeoutError' || name === 'AbortError' ? 'TIMEOUT' : 'NETWORK',
      null,
    );
  }
  const text = await response.text();
  if (text.length > MAX_BODY_CHARS) {
    throw new IntegrationHttpError('INVALID_RESPONSE', response.status);
  }
  const data = parseBody(text);
  if (response.status >= 300) throw errorFor(response.status, data);
  return { status: response.status, data: data as T, headers: response.headers };
}

/** Chama o serviço e devolve o corpo já lido; falha com `IntegrationHttpError`. */
export async function integrationFetch<T = unknown>(
  runtime: IntegrationHttpRuntime,
  request: IntegrationRequest,
): Promise<IntegrationResponse<T>> {
  const retries = safeToRepeat(request) ? (request.retries ?? 2) : 0;
  const sleep = runtime.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  for (let index = 0; ; index++) {
    try {
      return await attempt<T>(runtime, request);
    } catch (error) {
      const failure =
        error instanceof IntegrationHttpError
          ? error
          : new IntegrationHttpError('INVALID_RESPONSE', null);
      const again = index < retries && retryable(failure);
      logWarn('INTEGRATION_HTTP_FAILED', {
        attempt: index + 1,
        details: {
          provider: request.provider,
          operation: request.operation,
          host: hostOf(request.url),
          status: failure.status,
          code: failure.code,
          provider_code: providerErrorCode(failure.body),
          provider_message: providerErrorMessage(failure.body),
          will_retry: again,
        },
      });
      if (!again) throw failure;
      await sleep(RETRY_DELAYS_MS[index] ?? 2700);
    }
  }
}
