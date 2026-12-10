// Mercado Pago: link de pagamento (Checkout Pro pela API de Orders, aceita Pix e cartão) e
// leitura de uma order. O adaptador só fala com o serviço: valores entram e saem em centavos e o
// resto do Pazo nunca vê o formato do Mercado Pago.
import { integrationFetch, IntegrationHttpError } from './integration-http';
import type { IntegrationRuntime } from './integration-provider';
import { MP_API } from './mercadopago-oauth';

/** Categoria do item na lista do Mercado Pago (`/item_categories`). */
export type MercadoPagoCategory = 'services' | 'others';

export interface MercadoPagoItem {
  title: string;
  description?: string | null;
  quantity: number;
  unitCents: number;
}

/** O que ajuda o Mercado Pago a aprovar: itens, categoria, cadastro do comprador e plataforma. */
export interface MercadoPagoOrderDetails {
  /** Itens que somam o valor cobrado; se não somarem, vai um item só com o nome da cobrança. */
  items: MercadoPagoItem[];
  categoryId: MercadoPagoCategory;
  /** Quando o comprador apareceu no negócio (ISO-8601). */
  registeredAt?: string | null;
  /** Identificação do Pazo no Programa de Parcerias do Mercado Pago. */
  platformId?: string | null;
}

/** Para onde o comprador volta depois de pagar pelo link. */
export interface MercadoPagoReturnUrls {
  success: string;
  failure: string;
  pending: string;
}

export interface MercadoPagoLinkInput {
  /** Cobrança do Pazo: volta em `external_reference` e serve de chave de idempotência. */
  chargeId: string;
  title: string;
  amountCents: number;
  expiresAt: number;
  maxInstallments: number;
  details: MercadoPagoOrderDetails;
  /** Nome que aparece na fatura do cartão (já no formato de `mercadoPagoStatementDescriptor`). */
  statementDescriptor: string | null;
  returnUrls: MercadoPagoReturnUrls;
}

export interface MercadoPagoLink {
  /** Id da order no Mercado Pago (`ORD…`). */
  orderId: string;
  url: string;
}

export interface MercadoPagoPixInput {
  /** Cobrança do Pazo: volta em `external_reference` e serve de chave de idempotência. */
  chargeId: string;
  title: string;
  amountCents: number;
  /** E-mail que o próprio cliente passou (o Mercado Pago exige no Pix direto). */
  payerEmail: string;
  /** Nome que o cliente deu no pedido; vira nome e sobrenome do pagador (ajuda a análise). */
  payerName?: string | null;
  expiresAt: number;
  details: MercadoPagoOrderDetails;
}

export interface MercadoPagoPix {
  /** Id da order no Mercado Pago (`ORD…`). */
  orderId: string;
  /** Código Pix copia e cola. */
  code: string;
}

/** Validade do Pix direto: o Mercado Pago não aceita menos de 30 minutos. */
export const MP_PIX_MINUTES = 30;

export type MercadoPagoPaymentState = 'approved' | 'pending' | 'refused' | 'reversed';

export interface MercadoPagoPayment {
  orderId: string;
  /** Pagamento aprovado dentro da order (ou a própria order, sem ele). */
  paymentRef: string;
  chargeRef: string | null;
  state: MercadoPagoPaymentState;
  /** Quanto foi pago de fato. */
  amountCents: number | null;
  currency: string | null;
  /** Conta que recebeu (o vendedor ligado). */
  collectorId: string | null;
}

interface OrderPaymentBody {
  id?: string;
  status?: string;
  payment_method?: { qr_code?: string };
}

interface OrderBody {
  id?: string;
  status?: string;
  status_detail?: string;
  external_reference?: string | null;
  total_paid_amount?: string | number;
  currency?: string;
  user_id?: string | number;
  checkout_url?: string;
  transactions?: { payments?: OrderPaymentBody[] };
}

/** Valor em reais no formato da API de Orders (texto com duas casas). */
function reais(cents: number): string {
  return (Math.round(cents) / 100).toFixed(2);
}

function cents(amount: unknown): number | null {
  const value = typeof amount === 'string' ? Number(amount) : amount;
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 100) : null;
}

/** Tamanho que cabe na fatura do cartão em todas as bandeiras. */
const STATEMENT_DESCRIPTOR_MAX = 13;

/** Nome do negócio para a fatura do cartão: sem acento, em maiúsculas e curto. */
export function mercadoPagoStatementDescriptor(name: string): string | null {
  const clean = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, STATEMENT_DESCRIPTOR_MAX)
    .trim();
  return clean || null;
}

function validItem(item: MercadoPagoItem) {
  return (
    item.title.trim() !== '' &&
    Number.isSafeInteger(item.quantity) &&
    item.quantity > 0 &&
    Number.isSafeInteger(item.unitCents) &&
    item.unitCents > 0
  );
}

/**
 * Itens da order. O Mercado Pago exige que somem o valor total: se os itens recebidos não
 * somam (sinal, desconto) vai um item só com o nome da cobrança.
 */
function orderItems(title: string, amountCents: number, details: MercadoPagoOrderDetails) {
  const given = details.items.filter(validItem);
  const sum = given.reduce((total, item) => total + item.quantity * item.unitCents, 0);
  const items: MercadoPagoItem[] =
    given.length && sum === amountCents
      ? given
      : [{ title, description: title, quantity: 1, unitCents: amountCents }];
  return items.map((item) => ({
    title: item.title.trim().slice(0, 150),
    description: (item.description?.trim() || title).slice(0, 250),
    category_id: details.categoryId,
    quantity: item.quantity,
    unit_price: reais(item.unitCents),
  }));
}

function additionalInfo(details: MercadoPagoOrderDetails) {
  return details.registeredAt
    ? { additional_info: { 'payer.registration_date': details.registeredAt } }
    : {};
}

function platformHeaders(details: MercadoPagoOrderDetails) {
  const platformId = details.platformId?.trim();
  return platformId ? { headers: { 'X-Platform-Id': platformId } } : {};
}

/** Validade da order como duração ISO-8601 (ex.: `PT30M`), arredondada para cima. */
function duration(ms: number): string {
  return `PT${Math.max(1, Math.ceil(ms / 60_000))}M`;
}

/** Cria a order do Checkout Pro e devolve o link. A mesma cobrança repetida devolve a mesma order. */
export async function createMercadoPagoLink(
  runtime: IntegrationRuntime,
  token: string,
  input: MercadoPagoLinkInput,
): Promise<MercadoPagoLink> {
  const amount = reais(input.amountCents);
  const title = input.title.slice(0, 150);
  const { data } = await integrationFetch<OrderBody>(runtime, {
    provider: 'mercadopago',
    operation: 'create_order',
    method: 'POST',
    url: `${MP_API}/v1/orders`,
    bearer: token,
    idempotencyKey: `order-${input.chargeId}-${input.expiresAt}`,
    ...platformHeaders(input.details),
    json: {
      type: 'online',
      processing_mode: 'manual',
      total_amount: amount,
      external_reference: input.chargeId,
      description: title,
      expiration_time: duration(input.expiresAt - runtime.now()),
      items: orderItems(title, input.amountCents, input.details),
      config: {
        payment_method: {
          not_allowed_types: ['ticket'],
          max_installments: Math.max(1, Math.min(12, Math.round(input.maxInstallments))),
        },
        ...(input.statementDescriptor ? { statement_descriptor: input.statementDescriptor } : {}),
        online: {
          success_url: input.returnUrls.success,
          failure_url: input.returnUrls.failure,
          pending_url: input.returnUrls.pending,
          auto_return: 'approved',
        },
      },
      ...additionalInfo(input.details),
    },
  });
  if (
    typeof data?.id !== 'string' ||
    typeof data.checkout_url !== 'string' ||
    !data.checkout_url.startsWith('https://')
  )
    throw new IntegrationHttpError('INVALID_RESPONSE', 200);
  return { orderId: data.id, url: data.checkout_url };
}

function payerOf(input: MercadoPagoPixInput) {
  const [first, ...rest] = (input.payerName ?? '').trim().split(/\s+/).filter(Boolean);
  const lastName = rest.join(' ').slice(0, 60);
  return {
    email: input.payerEmail,
    ...(first ? { first_name: first.slice(0, 60) } : {}),
    ...(lastName ? { last_name: lastName } : {}),
  };
}

/** Cria a order com Pix direto e devolve o copia e cola. A mesma cobrança repetida devolve a mesma order. */
export async function createMercadoPagoPix(
  runtime: IntegrationRuntime,
  token: string,
  input: MercadoPagoPixInput,
): Promise<MercadoPagoPix> {
  const amount = reais(input.amountCents);
  const { data } = await integrationFetch<OrderBody>(runtime, {
    provider: 'mercadopago',
    operation: 'create_pix',
    method: 'POST',
    url: `${MP_API}/v1/orders`,
    bearer: token,
    idempotencyKey: `pix-${input.chargeId}-${input.expiresAt}`,
    ...platformHeaders(input.details),
    json: {
      type: 'online',
      processing_mode: 'automatic',
      total_amount: amount,
      external_reference: input.chargeId,
      description: input.title.slice(0, 150),
      payer: payerOf(input),
      items: orderItems(input.title.slice(0, 150), input.amountCents, input.details),
      ...additionalInfo(input.details),
      transactions: {
        payments: [
          {
            amount,
            payment_method: { id: 'pix', type: 'bank_transfer' },
            expiration_time: `PT${MP_PIX_MINUTES}M`,
          },
        ],
      },
    },
  });
  const code = data?.transactions?.payments?.[0]?.payment_method?.qr_code;
  if (typeof data?.id !== 'string' || typeof code !== 'string' || !code.startsWith('000201'))
    throw new IntegrationHttpError('INVALID_RESPONSE', 200);
  return { orderId: data.id, code };
}

function orderState(order: OrderBody): MercadoPagoPaymentState {
  if (order.status === 'processed')
    return order.status_detail === 'partially_refunded' ? 'reversed' : 'approved';
  if (order.status === 'refunded') return 'reversed';
  if (order.status === 'failed' || order.status === 'canceled' || order.status === 'expired')
    return 'refused';
  return 'pending';
}

/** Lê a order direto no Mercado Pago (o aviso recebido nunca é tomado como verdade). */
export async function getMercadoPagoPayment(
  runtime: IntegrationRuntime,
  token: string,
  orderId: string,
): Promise<MercadoPagoPayment> {
  const { data } = await integrationFetch<OrderBody>(runtime, {
    provider: 'mercadopago',
    operation: 'get_order',
    url: `${MP_API}/v1/orders/${encodeURIComponent(orderId)}`,
    bearer: token,
  });
  if (typeof data?.id !== 'string') throw new IntegrationHttpError('INVALID_RESPONSE', 200);
  const paid = data.transactions?.payments?.find((payment) => payment.status === 'processed');
  return {
    orderId: data.id,
    paymentRef: typeof paid?.id === 'string' && paid.id ? paid.id : data.id,
    chargeRef: typeof data.external_reference === 'string' ? data.external_reference : null,
    state: orderState(data),
    amountCents: cents(data.total_paid_amount),
    currency: data.currency ?? null,
    collectorId: data.user_id == null ? null : String(data.user_id),
  };
}
