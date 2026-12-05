// Log estruturado do backend: um objeto JSON por linha, que o Workers Logs da Cloudflare
// indexa por campo. Use só identificadores, números, booleanos e códigos curtos; nunca texto de
// mensagem, telefone, e-mail, nome de contato ou token.

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** Valor extra aceito no log: número, booleano ou código curto (sem espaço, `@` ou `+`). */
export type LogValue = number | boolean | string | null | undefined;

export interface LogFields {
  trace_id?: string | null;
  request_id?: string | null;
  tenant_id?: string | null;
  conversation_id?: string | null;
  channel?: string | null;
  queue?: string | null;
  attempt?: number;
  duration_ms?: number;
  error?: unknown;
  /** Campos extras, achatados no objeto final. Não substituem os campos acima. */
  details?: Record<string, LogValue>;
}

export type LogContext = Pick<
  LogFields,
  'trace_id' | 'request_id' | 'tenant_id' | 'conversation_id' | 'channel'
>;

export function createTraceId(): string {
  return crypto.randomUUID();
}

export function resolveRequestId(request: Request): string {
  const cfRay = request.headers.get('cf-ray')?.trim();
  if (cfRay && cfRay.length <= LOG_CODE_LIMIT && CODE_PATTERN.test(cfRay)) return cfRay;
  return crypto.randomUUID();
}

export interface LoggedError {
  name: string;
  code?: string;
  message: string;
}

export const LOG_ERROR_MESSAGE_LIMIT = 300;
export const LOG_CODE_LIMIT = 128;
const CODE_PATTERN = /^[A-Za-z0-9_.:/-]+$/;
const REDACTED = '[redacted]';

/** Mantém o texto só quando ele parece um código ou identificador; senão, oculta. */
function code(value: string): string {
  return value.length <= LOG_CODE_LIMIT && CODE_PATTERN.test(value) ? value : REDACTED;
}

function value(raw: LogValue): number | boolean | string | null | undefined {
  if (typeof raw === 'string') return code(raw);
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  return raw;
}

export function normalizeLogError(error: unknown): LoggedError {
  const truncate = (text: string) => text.slice(0, LOG_ERROR_MESSAGE_LIMIT);
  if (error instanceof Error) {
    const raw = (error as { code?: unknown }).code;
    const errorCode =
      typeof raw === 'string' || typeof raw === 'number' ? code(String(raw)) : undefined;
    return {
      name: code(error.name || 'Error'),
      ...(errorCode ? { code: errorCode } : {}),
      message: truncate(error.message),
    };
  }
  return { name: 'NonError', message: truncate(String(error)) };
}

const RESERVED_KEYS = new Set([
  'level',
  'event',
  'trace_id',
  'request_id',
  'tenant_id',
  'conversation_id',
  'channel',
  'queue',
  'attempt',
  'duration_ms',
  'error',
]);

export function formatLog(level: LogLevel, event: Uppercase<string>, fields: LogFields = {}) {
  const { error, details, ...core } = fields;
  const entry: Record<string, unknown> = { level, event: code(event) };
  for (const [key, raw] of Object.entries(core)) {
    const normalized = value(raw as LogValue);
    if (normalized !== undefined) entry[key] = normalized;
  }
  if (error !== undefined) entry.error = normalizeLogError(error);
  for (const [key, raw] of Object.entries(details ?? {})) {
    const normalized = value(raw);
    if (normalized !== undefined && !RESERVED_KEYS.has(key)) entry[key] = normalized;
  }
  return JSON.stringify(entry);
}

export function log(level: LogLevel, event: Uppercase<string>, fields?: LogFields): void {
  const line = formatLog(level, event, fields);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const logInfo = (event: Uppercase<string>, fields?: LogFields) => log('info', event, fields);
export const logWarn = (event: Uppercase<string>, fields?: LogFields) => log('warn', event, fields);
export const logError = (event: Uppercase<string>, fields?: LogFields) =>
  log('error', event, fields);

/** Cria um logger com contexto fixo (`trace_id`, `request_id`, `tenant_id`, etc.). */
export function withLogContext(base: LogContext) {
  const merge = (fields?: LogFields): LogFields => ({
    ...base,
    ...fields,
    details: fields?.details,
  });
  return {
    info: (event: Uppercase<string>, fields?: LogFields) => logInfo(event, merge(fields)),
    warn: (event: Uppercase<string>, fields?: LogFields) => logWarn(event, merge(fields)),
    error: (event: Uppercase<string>, fields?: LogFields) => logError(event, merge(fields)),
  };
}
