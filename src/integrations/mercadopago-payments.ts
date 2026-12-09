// Mercado Pago: link de pagamento (Checkout Pro, aceita Pix e cartão) e leitura de um pagamento.
// O adaptador só fala com o serviço: valores entram e saem em centavos e o resto do Pazo nunca
// vê o formato do Mercado Pago.
import { integrationFetch, IntegrationHttpError } from './integration-http';
import type { IntegrationRuntime } from './integration-provider';
import { MP_API } from './mercadopago-oauth';

export interface MercadoPagoLinkInput {
  /** Cobrança do Pazo: volta em `external_reference` e serve de chave de idempotência. */
  chargeId: string;
  title: string;
  amountCents: number;
  expiresAt: number;
  maxInstallments: number;
  notificationUrl: string;
}

export interface MercadoPagoLink {
  preferenceId: string;
  url: string;
}

export type MercadoPagoPaymentState = 'approved' | 'pending' | 'refused' | 'reversed';

export interface MercadoPagoPayment {
  paymentId: string;
  chargeRef: string | null;
  state: MercadoPagoPaymentState;
  amountCents: number | null;
  currency: string | null;
  /** Conta que recebeu (o vendedor ligado). */
  collectorId: string | null;
}

interface PreferenceBody {
  id?: string;
  init_point?: string;
  sandbox_init_point?: string;
}

interface PaymentBody {
  id?: number | string;
  status?: string;
  external_reference?: string | null;
  transaction_amount?: number;
  currency_id?: string;
  collector_id?: number | string;
}

/** Data no formato que o Mercado Pago aceita (ISO-8601 com fuso). */
function mpDate(ms: number): string {
  return new Date(ms).toISOString().replace('Z', '+00:00');
}

function reais(cents: number): number {
  return Math.round(cents) / 100;
}

function cents(amount: unknown): number | null {
  return typeof amount === 'number' && Number.isFinite(amount) ? Math.round(amount * 100) : null;
}

/** Cria o link do Checkout Pro. A mesma cobrança repetida devolve o mesmo link. */
export async function createMercadoPagoLink(
  runtime: IntegrationRuntime,
  token: string,
  input: MercadoPagoLinkInput,
): Promise<MercadoPagoLink> {
  const now = runtime.now();
  const { data } = await integrationFetch<PreferenceBody>(runtime, {
    provider: 'mercadopago',
    operation: 'create_preference',
    method: 'POST',
    url: `${MP_API}/checkout/preferences`,
    bearer: token,
    idempotencyKey: `pref-${input.chargeId}-${input.expiresAt}`,
    json: {
      items: [
        {
          id: input.chargeId,
          title: input.title.slice(0, 250),
          quantity: 1,
          currency_id: 'BRL',
          unit_price: reais(input.amountCents),
        },
      ],
      external_reference: input.chargeId,
      notification_url: input.notificationUrl,
      expires: true,
      expiration_date_from: mpDate(now - 60_000),
      expiration_date_to: mpDate(input.expiresAt),
      date_of_expiration: mpDate(input.expiresAt),
      payment_methods: {
        installments: Math.max(1, Math.min(12, Math.round(input.maxInstallments))),
        excluded_payment_types: [{ id: 'ticket' }],
      },
    },
  });
  // Token de teste (login com `test_token`) só paga no checkout de testes; o normal recusa.
  const url = token.startsWith('TEST-') ? data?.sandbox_init_point : data?.init_point;
  if (!data?.id || typeof url !== 'string' || !url.startsWith('https://'))
    throw new IntegrationHttpError('INVALID_RESPONSE', 200);
  return { preferenceId: data.id, url };
}

function paymentState(status: string | undefined): MercadoPagoPaymentState {
  if (status === 'approved') return 'approved';
  if (status === 'refunded' || status === 'charged_back') return 'reversed';
  if (status === 'rejected' || status === 'cancelled') return 'refused';
  return 'pending';
}

/** Lê o pagamento direto no Mercado Pago (o aviso recebido nunca é tomado como verdade). */
export async function getMercadoPagoPayment(
  runtime: IntegrationRuntime,
  token: string,
  paymentId: string,
): Promise<MercadoPagoPayment> {
  const { data } = await integrationFetch<PaymentBody>(runtime, {
    provider: 'mercadopago',
    operation: 'get_payment',
    url: `${MP_API}/v1/payments/${encodeURIComponent(paymentId)}`,
    bearer: token,
  });
  if (!data || data.id == null) throw new IntegrationHttpError('INVALID_RESPONSE', 200);
  return {
    paymentId: String(data.id),
    chargeRef: typeof data.external_reference === 'string' ? data.external_reference : null,
    state: paymentState(data.status),
    amountCents: cents(data.transaction_amount),
    currency: data.currency_id ?? null,
    collectorId: data.collector_id == null ? null : String(data.collector_id),
  };
}
