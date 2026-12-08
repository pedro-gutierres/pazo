// Mercado Pago: aviso recebido. Confere a assinatura (`x-signature`) antes de qualquer gravação
// e tira do aviso só o que serve para achar o pagamento; o pagamento em si é sempre relido no
// Mercado Pago com o token do vendedor.
import { verifyHmacSha256Hex } from './integration-crypto';

/** Avisos com `ts` mais distante que isso do relógio são recusados (repetição antiga). */
export const MP_SIGNATURE_MAX_AGE_MS = 30 * 60_000;

export interface MercadoPagoNotice {
  /** Chave do aviso para descartar repetições. */
  eventId: string;
  kind: 'payment';
  resourceId: string;
  /** Conta do vendedor que recebeu o pagamento. */
  sellerId: string;
}

function signatureParts(header: string | null) {
  const parts = new Map<string, string>();
  for (const piece of (header ?? '').split(',')) {
    const [key, ...rest] = piece.split('=');
    if (key && rest.length) parts.set(key.trim(), rest.join('=').trim());
  }
  return { ts: parts.get('ts') ?? '', v1: parts.get('v1') ?? '' };
}

/**
 * Confere `x-signature` (HMAC-SHA256 de `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`) com
 * o segredo da aplicação, em tempo constante, e recusa `ts` velho ou do futuro.
 */
export async function verifyMercadoPagoSignature(input: {
  secret: string | undefined;
  signature: string | null;
  requestId: string | null;
  dataId: string | null;
  now: number;
}): Promise<boolean> {
  const { ts, v1 } = signatureParts(input.signature);
  if (!input.secret || !ts || !v1 || !/^\d{9,14}$/.test(ts)) return false;
  const tsMs = ts.length <= 10 ? Number(ts) * 1000 : Number(ts);
  if (Math.abs(input.now - tsMs) > MP_SIGNATURE_MAX_AGE_MS) return false;
  let manifest = '';
  if (input.dataId) manifest += `id:${input.dataId.toLowerCase()};`;
  if (input.requestId) manifest += `request-id:${input.requestId};`;
  manifest += `ts:${ts};`;
  return verifyHmacSha256Hex(input.secret, manifest, v1);
}

function text(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? String(value)
    : typeof value === 'string'
      ? value.trim()
      : '';
}

/**
 * Lê o aviso já assinado. Só pagamentos interessam (o link do Checkout Pro gera pagamentos);
 * outros tipos voltam `null` e são respondidos com 200 sem gravar nada.
 */
export function parseMercadoPagoNotice(
  body: unknown,
  query: URLSearchParams,
): MercadoPagoNotice | null {
  const payload = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const data = (payload.data && typeof payload.data === 'object' ? payload.data : {}) as Record<
    string,
    unknown
  >;
  const type = text(payload.type) || text(query.get('type'));
  if (type !== 'payment') return null;
  const resourceId = text(data.id) || text(query.get('data.id'));
  const sellerId = text(payload.user_id);
  if (!/^\d{1,24}$/.test(resourceId) || !/^\d{1,20}$/.test(sellerId)) return null;
  const noticeId = text(payload.id);
  const action = text(payload.action).slice(0, 40) || 'payment';
  return {
    eventId: noticeId ? `notice:${noticeId}` : `payment:${resourceId}:${action}`,
    kind: 'payment',
    resourceId,
    sellerId,
  };
}
