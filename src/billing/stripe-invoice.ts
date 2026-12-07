import type { Env, Tenant } from '../shared/types';
import {
  type StripeSubscription,
  type StripeInvoice,
  stripeRequest,
  invoiceSubscriptionId,
  stripeId,
  type StripeInvoiceLine,
  invoiceLinePriceId,
  invoiceLineQuantity,
  unixToIso,
} from './stripe-client';
import {
  eventError,
  eventReceived,
  type CheckoutIntentRow,
  type StripeEventOutcome,
} from './stripe-event-contract';
import { offerForPrice } from './plans';
import { review } from './stripe-risk';
import {
  findOverlappingBillingPaymentTransactionId,
  findScheduledPlanChangeNearDate,
} from './stripe-checkout-repo';

export type VerifyPaidInvoiceResult =
  | { kind: 'outcome'; outcome: StripeEventOutcome }
  | {
      kind: 'verified';
      paidEnd: string | null;
      paidStart: string | null;
      paidPlan: Awaited<ReturnType<typeof offerForPrice>>;
      paidPriceId: string | null;
      transactionId: string | null;
      paidAmount: number | null;
      invoice: StripeInvoice | null;
    };

export async function verifyPaidInvoice({
  env,
  tenant,
  sub,
  subCustomerId,
  intent,
  knownPriceId,
  targetInvoiceId,
  requiresPayment,
  sessionMatchesIntent,
  shouldVerifyPaidInvoice,
}: {
  env: Env;
  tenant: Tenant;
  sub: StripeSubscription;
  subCustomerId: string;
  intent: CheckoutIntentRow | null;
  knownPriceId: string | null;
  targetInvoiceId?: string | null;
  requiresPayment: boolean;
  sessionMatchesIntent: boolean;
  shouldVerifyPaidInvoice: boolean;
}): Promise<VerifyPaidInvoiceResult> {
  let paidEnd: string | null = null;
  let paidStart: string | null = null;
  let paidPlan: Awaited<ReturnType<typeof offerForPrice>> = null;
  let paidPriceId: string | null = null;
  let transactionId: string | null = null;
  let paidAmount: number | null = null;
  let invoice: StripeInvoice | null = null;

  if (shouldVerifyPaidInvoice) {
    if (!env.STRIPE_SECRET_KEY) {
      return {
        kind: 'outcome',
        outcome: eventError('Conferência de pagamento indisponível.', 503),
      };
    }
    try {
      if (targetInvoiceId) {
        invoice = await stripeRequest<StripeInvoice>(
          env,
          `/invoices/${encodeURIComponent(targetInvoiceId)}`,
          undefined,
          'GET',
          { timeoutMs: 1500 },
        );
      } else {
        const list = await stripeRequest<{ data: StripeInvoice[] }>(
          env,
          '/invoices',
          { subscription: sub.id, status: 'paid', limit: 10 },
          'GET',
          { timeoutMs: 1500 },
        );
        invoice =
          list?.data?.find(
            (item) =>
              item.status === 'paid' &&
              Array.isArray(item.lines?.data) &&
              item.lines.data.length > 0,
          ) ?? null;
      }

      if (
        invoice?.status === 'paid' &&
        invoiceSubscriptionId(invoice) === sub.id &&
        stripeId(invoice.customer) === subCustomerId
      ) {
        const lines: StripeInvoiceLine[] = Array.isArray(invoice.lines?.data)
          ? invoice.lines.data
          : [];
        const line =
          lines.length === 1
            ? lines[0]
            : lines.find((entry) => invoiceLinePriceId(entry) === knownPriceId) || lines[0];
        const linePriceId = invoiceLinePriceId(line);
        const receiptPlan =
          line && invoiceLineQuantity(line) === 1 && linePriceId
            ? await offerForPrice(env, linePriceId)
            : null;
        const startUnix = line?.period?.start ?? invoice.period_start;
        const endUnix = line?.period?.end ?? invoice.period_end;
        const startIso = unixToIso(startUnix);
        const endIso = unixToIso(endUnix);

        if (
          receiptPlan &&
          linePriceId &&
          startIso &&
          endIso &&
          Date.parse(startIso) < Date.parse(endIso) &&
          Date.parse(startIso) <= Date.now() + 60000 &&
          (tenant.stripe_subscription_id === sub.id ||
            (sessionMatchesIntent && linePriceId === knownPriceId))
        ) {
          const initial = tenant.stripe_subscription_id !== sub.id;
          const scheduled = await findScheduledPlanChangeNearDate(env.DB, sub.id, startIso);
          const expectedPrice = initial
            ? intent?.price_id
            : scheduled?.price_id || tenant.plan_price_id;
          const maximum = initial
            ? intent?.expected_amount
            : (scheduled?.expected_amount ?? receiptPlan[receiptPlan.cycle]);
          const amount = invoice.amount_paid != null ? Number(invoice.amount_paid) : null;
          const currency =
            typeof invoice.currency === 'string' ? invoice.currency.toLowerCase() : '';
          const original = await findOverlappingBillingPaymentTransactionId(
            env.DB,
            sub.id,
            startIso,
            endIso,
          );

          if (
            (original && original !== invoice.id) ||
            (expectedPrice && expectedPrice !== linePriceId) ||
            (amount !== null &&
              (!Number.isSafeInteger(amount) ||
                amount < 0 ||
                currency !== 'brl' ||
                (maximum !== null && maximum !== undefined && amount > maximum) ||
                (scheduled?.expected_amount != null && amount !== scheduled.expected_amount))) ||
            ((intent?.offer_id || scheduled?.expected_amount != null) && amount === null)
          ) {
            await review(
              env,
              tenant.id,
              invoice.id,
              original && original !== invoice.id ? 'duplicate_payment' : 'unexpected_payment',
            );
            if (requiresPayment) {
              return { kind: 'outcome', outcome: eventReceived({ review: true }) };
            }
          } else {
            paidEnd = endIso;
            paidStart = startIso;
            paidPlan = receiptPlan;
            paidPriceId = linePriceId;
            transactionId = invoice.id;
            paidAmount = amount;
          }
        }
      }
    } catch {
      return {
        kind: 'outcome',
        outcome: eventError(
          'Não foi possível conferir o pagamento. A notificação deve ser reenviada.',
          502,
        ),
      };
    }
  }

  if (requiresPayment && !paidEnd) {
    if (invoice?.status === 'paid' && invoice.billing_reason === 'subscription_update') {
      return { kind: 'outcome', outcome: eventReceived() };
    }
    return {
      kind: 'outcome',
      outcome: eventError(
        'A confirmação ainda não está disponível na consulta de pagamentos. A notificação deve ser reenviada.',
        502,
      ),
    };
  }

  return {
    kind: 'verified',
    paidEnd,
    paidStart,
    paidPlan,
    paidPriceId,
    transactionId,
    paidAmount,
    invoice,
  };
}
