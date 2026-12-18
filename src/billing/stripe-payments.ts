import { AppError } from '../shared/errors';
import type { Env, Tenant } from '../shared/types';
import type { BillingInvoice, BillingPayments, SavedPaymentMethod } from './billing-contract';
import {
  StripeApiError,
  stripeCheckoutAvailable,
  type StripeCustomer,
  stripeId,
  type StripeInvoice,
  type StripePaymentMethod,
  stripeRequest,
  type StripeSetupIntent,
  type StripeSubscription,
  unixToIso,
} from './stripe-client';
import { noStore, stripeFormAccess } from './stripe-sessions';

// Cartões salvos e faturas da conta. Tudo mora na Stripe: o Pazo só mostra e encaminha.

const INVOICES_SHOWN = 6;

const customerPath = (tenant: Tenant) =>
  `/customers/${encodeURIComponent(tenant.stripe_customer_id ?? '')}`;

const subscriptionPath = (tenant: Tenant) =>
  `/subscriptions/${encodeURIComponent(tenant.stripe_subscription_id ?? '')}`;

const hasSubscription = (tenant: Tenant) =>
  Boolean(tenant.stripe_subscription_id && tenant.billing_status !== 'canceled');

/** Ainda virá uma cobrança automática: sem o principal, ela falharia. */
const willCharge = (tenant: Tenant) => hasSubscription(tenant) && !tenant.renewal_canceled_at;

/** O cartão da assinatura vale mais que o do cliente, como a própria Stripe decide. */
async function mainPaymentMethodId(env: Env, tenant: Tenant) {
  const [customer, subscription] = await Promise.all([
    stripeRequest<StripeCustomer>(env, customerPath(tenant)),
    hasSubscription(tenant)
      ? stripeRequest<StripeSubscription>(env, subscriptionPath(tenant))
      : null,
  ]);
  return (
    stripeId(subscription?.default_payment_method) ||
    stripeId(customer.invoice_settings?.default_payment_method)
  );
}

function savedMethod(
  method: StripePaymentMethod,
  mainId: string | null,
  charging: boolean,
): SavedPaymentMethod {
  const main = method.id === mainId;
  return {
    id: method.id,
    kind: method.type === 'card' || method.type === 'link' ? method.type : 'other',
    brand: method.card?.brand ?? null,
    last4: method.card?.last4 ?? null,
    exp_month: method.card?.exp_month ?? null,
    exp_year: method.card?.exp_year ?? null,
    main,
    removable: !charging || Boolean(mainId && !main),
  };
}

function stripePageUrl(value: unknown) {
  if (typeof value !== 'string' || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === 'https:' && url.hostname.endsWith('.stripe.com') ? url.href : null;
}

const invoiceStatuses: readonly string[] = ['paid', 'open', 'uncollectible'];

/** Rascunho, fatura anulada e fatura de valor zero não dizem nada a quem paga. */
function shownInvoice(invoice: StripeInvoice): BillingInvoice | null {
  const createdAt = unixToIso(invoice.created);
  if (!createdAt || !invoice.total || !invoiceStatuses.includes(invoice.status ?? '')) return null;
  return {
    id: invoice.id,
    created_at: createdAt,
    amount: invoice.total,
    status: invoice.status as BillingInvoice['status'],
    url: stripePageUrl(invoice.hosted_invoice_url),
  };
}

export async function getBillingPayments(env: Env, tenant: Tenant): Promise<BillingPayments> {
  if (!tenant.stripe_customer_id || !stripeCheckoutAvailable(env))
    return { methods: [], invoices: [] };
  try {
    const [methods, mainId, invoices] = await Promise.all([
      stripeRequest<{ data?: StripePaymentMethod[] }>(
        env,
        `${customerPath(tenant)}/payment_methods`,
        { limit: 100 },
      ),
      mainPaymentMethodId(env, tenant),
      stripeRequest<{ data?: StripeInvoice[] }>(env, '/invoices', {
        customer: tenant.stripe_customer_id,
        limit: INVOICES_SHOWN * 2,
      }),
    ]);
    return {
      methods: (methods.data ?? [])
        .map((method) => savedMethod(method, mainId, willCharge(tenant)))
        .sort((a, b) => Number(b.main) - Number(a.main)),
      invoices: (invoices.data ?? [])
        .map(shownInvoice)
        .filter((invoice) => invoice !== null)
        .slice(0, INVOICES_SHOWN),
    };
  } catch {
    throw new AppError(
      502,
      undefined,
      'Não foi possível abrir seus cartões e faturas. Tente novamente.',
      noStore,
    );
  }
}

/** Só passa cartão salvo nesta conta: a Stripe responde 404 para o de qualquer outra. */
async function requireOwnMethod(env: Env, tenant: Tenant, id: string) {
  if (tenant.stripe_customer_id && id.startsWith('pm_')) {
    try {
      return await stripeRequest<StripePaymentMethod>(
        env,
        `${customerPath(tenant)}/payment_methods/${encodeURIComponent(id)}`,
      );
    } catch (error) {
      if (!(error instanceof StripeApiError && error.status === 404)) throw error;
    }
  }
  throw new AppError(404, undefined, 'Esse cartão não está mais salvo. Atualize a página.');
}

async function useForNextCharges(env: Env, tenant: Tenant, methodId: string) {
  await stripeRequest(
    env,
    customerPath(tenant),
    { invoice_settings: { default_payment_method: methodId } },
    'POST',
  );
  if (hasSubscription(tenant))
    await stripeRequest(
      env,
      subscriptionPath(tenant),
      { default_payment_method: methodId },
      'POST',
    );
}

async function orExplain<T>(message: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(502, undefined, message);
  }
}

export function setMainPaymentMethod(env: Env, tenant: Tenant, id: string) {
  return orExplain('Não foi possível trocar o cartão principal. Tente novamente.', async () => {
    const method = await requireOwnMethod(env, tenant, id);
    await useForNextCharges(env, tenant, method.id);
    return { success: true as const };
  });
}

export function removePaymentMethod(env: Env, tenant: Tenant, id: string) {
  return orExplain('Não foi possível remover o cartão. Tente novamente.', async () => {
    const method = await requireOwnMethod(env, tenant, id);
    const mainId = await mainPaymentMethodId(env, tenant);
    if (!savedMethod(method, mainId, willCharge(tenant)).removable)
      throw new AppError(
        409,
        undefined,
        'Esse cartão paga a sua renovação. Escolha outro como principal antes de remover.',
      );
    await stripeRequest(
      env,
      `/payment_methods/${encodeURIComponent(method.id)}/detach`,
      undefined,
      'POST',
    );
    return { success: true as const };
  });
}

export async function startPaymentMethodSetup(env: Env, tenant: Tenant, userId?: number) {
  if (!tenant.stripe_customer_id) {
    throw new AppError(
      404,
      undefined,
      'Ainda não há cobranças vinculadas a este negócio.',
      noStore,
    );
  }
  const targetUserId = userId || tenant.owner_user_id;
  const setupIntent = await stripeRequest<StripeSetupIntent>(
    env,
    '/setup_intents',
    {
      customer: tenant.stripe_customer_id,
      usage: 'off_session',
      metadata: { tenant_id: tenant.id, user_id: targetUserId ? String(targetUserId) : '' },
    },
    'POST',
  );
  if (!setupIntent.id) throw new Error('INVALID_TRANSACTION');
  return {
    setupIntentId: setupIntent.id,
    ...stripeFormAccess(env, setupIntent.client_secret),
  };
}

export async function confirmPaymentMethod(
  env: Env,
  tenant: Tenant,
  setupIntentId: string,
): Promise<{ success: true }> {
  if (!tenant.stripe_customer_id || !setupIntentId.startsWith('seti_')) {
    throw new AppError(400, undefined, 'Atualização de pagamento inválida.');
  }
  const setupIntent = await stripeRequest<StripeSetupIntent>(
    env,
    `/setup_intents/${encodeURIComponent(setupIntentId)}`,
    undefined,
    'GET',
  );
  const pmId = stripeId(setupIntent?.payment_method);
  if (
    setupIntent?.status !== 'succeeded' ||
    stripeId(setupIntent?.customer) !== tenant.stripe_customer_id ||
    !pmId
  ) {
    throw new AppError(
      409,
      undefined,
      'A confirmação do meio de pagamento ainda não foi concluída.',
    );
  }
  await useForNextCharges(env, tenant, pmId);
  return { success: true };
}
