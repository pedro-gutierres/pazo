const TRUSTED_HTML = Symbol.for('pazo.trustedHtml');

export interface TrustedHtml {
  readonly [TRUSTED_HTML]: true;
  readonly value: string;
}

export type HtmlPart =
  | TrustedHtml
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly HtmlPart[];

export function isTrustedHtml(value: unknown): value is TrustedHtml {
  return Boolean(
    value &&
      typeof value === 'object' &&
      TRUSTED_HTML in value &&
      (value as TrustedHtml)[TRUSTED_HTML] === true,
  );
}

/**
 * Escapa texto para HTML. No painel, delega à implementação única de `window.pazoData.escapeHtml`
 * (definida em `data.js`) para evitar duplicar a função nos bundles; em páginas públicas ou testes
 * isolados sem `data.js`, utiliza escape caractere a caractere equivalente.
 */
function escapeHtmlValue(value: unknown): string {
  if (value == null) return '';
  const shared = (globalThis as { pazoData?: { escapeHtml?: (input: unknown) => string } }).pazoData
    ?.escapeHtml;
  if (typeof shared === 'function') return shared(value);
  const text = String(value);
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '&') out += '&amp;';
    else if (ch === '<') out += '&lt;';
    else if (ch === '>') out += '&gt;';
    else if (ch === '"') out += '&quot;';
    else if (ch === "'") out += '&#39;';
    else out += ch;
  }
  return out;
}

/**
 * Marca HTML estático já confiável (ex.: ícones SVG literais).
 * Nunca passe strings dinâmicas ou entradas de usuário para `raw()`.
 */
export function raw(trustedMarkup: string): TrustedHtml {
  return { [TRUSTED_HTML]: true, value: trustedMarkup };
}

function serializePart(part: HtmlPart): string {
  if (part === null || part === undefined || part === false || part === true) return '';
  if (isTrustedHtml(part)) return part.value;
  if (Array.isArray(part)) return part.map(serializePart).join('');
  return escapeHtmlValue(part);
}

/**
 * Tagged template auto-escapado para composição segura de HTML no cliente.
 * Interpolações primitivas são sempre escapadas; apenas fragmentos criados por
 * `html\`...\`` ou `raw(...)` são inseridos como marcação HTML.
 */
export function html(strings: TemplateStringsArray, ...values: HtmlPart[]): TrustedHtml {
  let out = strings[0] ?? '';
  for (let i = 0; i < values.length; i++) {
    out += serializePart(values[i]) + (strings[i + 1] ?? '');
  }
  return { [TRUSTED_HTML]: true, value: out };
}

export function joinHtml(parts: readonly HtmlPart[], separator: HtmlPart = ''): TrustedHtml {
  const sep = serializePart(separator);
  return { [TRUSTED_HTML]: true, value: parts.map(serializePart).join(sep) };
}

export function emptyHtml(): TrustedHtml {
  return { [TRUSTED_HTML]: true, value: '' };
}

/**
 * Único ponto autorizado no cliente para substituir conteúdo HTML de um elemento DOM.
 */
export function renderHtml(target: Element | null | undefined, fragment: TrustedHtml): void {
  if (!target) return;
  target.innerHTML = fragment.value;
}

/**
 * Único ponto autorizado no cliente para anexar markup seguro ao final de um elemento DOM.
 */
export function appendHtml(target: Element | null | undefined, fragment: TrustedHtml): void {
  if (!target) return;
  target.insertAdjacentHTML('beforeend', fragment.value);
}
