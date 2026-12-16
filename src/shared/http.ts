import { getDotPath, safeParse, type BaseIssue, type BaseSchema, type InferOutput } from 'valibot';
import { AppError } from './errors';

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' https://connect.facebook.net https://js.stripe.com",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: data:",
  "connect-src 'self' https://api.stripe.com https://r.stripe.com https://m.stripe.network https://q.stripe.com https://graph.facebook.com https://www.facebook.com https://web.facebook.com",
  'frame-src https://js.stripe.com https://hooks.stripe.com https://checkout.stripe.com https://www.facebook.com https://web.facebook.com https://business.facebook.com',
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'Permissions-Policy':
    'camera=(), geolocation=(), microphone=(self), payment=(self "https://js.stripe.com")',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

export function htmlResponse(
  html: string,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      ...SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

export function escapeHtml(value: unknown): string {
  if (value == null) return '';
  return String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!,
  );
}

/**
 * Serializa JSON com segurança para inclusão em `<script type="application/json">`,
 * escapando caracteres capazes de encerrar a tag ou quebrar parsing em HTML/JS.
 */
export function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Comparação em tempo constante via SHA-256 + XOR completo.
 * Evita vazamento tanto do conteúdo quanto do tamanho dos segredos comparados.
 */
export async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(a)),
    crypto.subtle.digest('SHA-256', encoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

export async function verifyWebhookToken(
  given: string | null | undefined,
  expected?: string,
): Promise<boolean> {
  const actual = given?.trim();
  const configured = expected?.trim();
  if (!actual || !configured) return false;
  return timingSafeEqual(actual, configured);
}

class BodyTooLargeError extends RangeError {}

export async function parseMultipartBytes(
  bytes: ArrayBuffer,
  contentType: string,
): Promise<FormData> {
  return new Response(bytes, { headers: { 'content-type': contentType } }).formData();
}

export async function readBounded(
  body: ReadableStream<Uint8Array> | null,
  max: number,
): Promise<ArrayBuffer> {
  const reader = body?.getReader();
  if (!reader) return new ArrayBuffer(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel().catch(() => undefined);
        throw new BodyTooLargeError('Conteúdo maior que o limite permitido.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

const objectSchemaTypes = new Set([
  'object',
  'loose_object',
  'strict_object',
  'object_with_rest',
  'record',
]);

type SchemaShape = {
  type: string;
  wrapped?: SchemaShape;
  entries?: Record<string, SchemaShape>;
  item?: SchemaShape;
};

/**
 * Os esquemas de objeto do Valibot aceitam listas (`[]` vale como `{}`), em qualquer nível.
 * Devolve o caminho do primeiro campo que deveria ser objeto e veio como lista.
 */
function listInPlaceOfObject(schema: SchemaShape, input: unknown, path: string[]): string[] | null {
  if (schema.wrapped)
    return input == null ? null : listInPlaceOfObject(schema.wrapped, input, path);
  if (objectSchemaTypes.has(schema.type)) {
    if (Array.isArray(input)) return path;
    if (!input || typeof input !== 'object') return null;
    for (const [key, entry] of Object.entries(schema.entries ?? {})) {
      if (!Object.hasOwn(input, key)) continue;
      const found = listInPlaceOfObject(entry, (input as Record<string, unknown>)[key], [
        ...path,
        key,
      ]);
      if (found) return found;
    }
  } else if (schema.type === 'array' && schema.item && Array.isArray(input)) {
    for (const [index, value] of input.entries()) {
      const found = listInPlaceOfObject(schema.item, value, [...path, String(index)]);
      if (found) return found;
    }
  }
  return null;
}

function invalidBody(field: string | null | undefined) {
  const message =
    field && /^[\p{L}\p{N}_.-]{1,120}$/u.test(field)
      ? `Confira o campo “${field}”.`
      : 'O corpo da requisição tem formato inválido.';
  return new AppError(400, 'INVALID_BODY', message);
}

async function readBodyBytes(request: Request, maxBytes: number) {
  try {
    return await readBounded(request.body, maxBytes);
  } catch (error) {
    if (error instanceof BodyTooLargeError)
      throw new AppError(413, 'BODY_TOO_LARGE', error.message);
    throw error;
  }
}

function parseJsonBody<Schema extends BaseSchema<unknown, unknown, BaseIssue<unknown>>>(
  bytes: ArrayBuffer,
  schema: Schema,
): InferOutput<Schema> {
  let input: unknown;
  try {
    input = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes));
  } catch {
    throw new AppError(400, 'INVALID_JSON', 'Envie um corpo com JSON válido.');
  }

  const list = listInPlaceOfObject(schema as unknown as SchemaShape, input, []);
  if (list) throw invalidBody(list.join('.'));
  const result = safeParse(schema, input, { abortEarly: true });
  if (result.success) return result.output;
  throw invalidBody(getDotPath(result.issues[0]));
}

export async function readJsonBody<Schema extends BaseSchema<unknown, unknown, BaseIssue<unknown>>>(
  request: Request,
  schema: Schema,
  maxBytes: number,
): Promise<InferOutput<Schema>> {
  return parseJsonBody(await readBodyBytes(request, maxBytes), schema);
}

/**
 * Para rotas em que o corpo é opcional (ex.: o ID pode vir na URL). Sem corpo ou com corpo
 * vazio, devolve `undefined`. O navegador pode enviar um corpo vazio em vez de nenhum corpo,
 * e no Worker isso chega como um fluxo de zero bytes, não como `null`.
 */
export async function readOptionalJsonBody<
  Schema extends BaseSchema<unknown, unknown, BaseIssue<unknown>>,
>(request: Request, schema: Schema, maxBytes: number): Promise<InferOutput<Schema> | undefined> {
  const bytes = await readBodyBytes(request, maxBytes);
  return bytes.byteLength ? parseJsonBody(bytes, schema) : undefined;
}

// A Meta assina cada mensagem com o "app secret". Se a assinatura não bater,
// alguém está fingindo ser a Meta e a requisição é descartada.
export async function verifyMetaSignature(
  raw: ArrayBuffer,
  header: string | null,
  secrets: string,
): Promise<boolean> {
  if (!header?.startsWith('sha256=')) return false;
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
