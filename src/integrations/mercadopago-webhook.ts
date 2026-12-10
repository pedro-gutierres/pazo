// Mercado Pago: aviso recebido. Confere a assinatura (`x-signature`) antes de qualquer gravação
// e tira do aviso só o que serve para achar a order; a order em si é sempre relida no Mercado
// Pago com o token do vendedor.
import { verifyHmacSha256Hex } from './integration-crypto';

/** Avisos com `ts` mais distante que isso do relógio são recusados (repetição antiga). */
export const MP_SIGNATURE_MAX_AGE_MS = 30 * 60_000;

export interface MercadoPagoNotice {
  /** Chave do aviso para descartar repetições. */
  eventId: string;
  /** `deauthorized`: o vendedor desvinculou o Pazo da conta dele (tópico `mp-connect`). */
  kind: 'order' | 'deauthorized';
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
 * Lê o aviso já assinado. Interessam as orders (o link do Checkout Pro é uma order) e a
 * desvinculação da conta (`mp-connect`); outros tipos voltam `null` e são respondidos com 200
 * sem gravar nada.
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
  const type = text(payload.type) || text(query.get('type')) || text(query.get('topic'));
  if (type === 'mp-connect') return connectNotice(payload);
  if (type !== 'order') return null;
  const resourceId = text(data.id) || text(query.get('data.id'));
  const sellerId = text(payload.user_id);
  if (!/^ORD[0-9A-Z]{8,40}$/.test(resourceId) || !/^\d{1,20}$/.test(sellerId)) return null;
  const noticeId = text(payload.id);
  const action = text(payload.action).slice(0, 40) || 'order';
  return {
    eventId: noticeId ? `notice:${noticeId}:${action}` : `order:${resourceId}:${action}`,
    kind: 'order',
    resourceId,
    sellerId,
  };
}

/** Desvinculação da aplicação pelo vendedor; a autorização já chega pelo retorno do login. */
function connectNotice(payload: Record<string, unknown>): MercadoPagoNotice | null {
  const action = text(payload.action).slice(0, 40);
  const sellerId = text(payload.user_id);
  if (!/deauthoriz/i.test(action) || !/^\d{1,20}$/.test(sellerId)) return null;
  return {
    eventId: `mp-connect:${sellerId}:${action}`,
    kind: 'deauthorized',
    resourceId: sellerId,
    sellerId,
  };
}
