import type { CheckoutConfirmation, CheckoutInput, CheckoutReply } from './billing-contract';
import type { Env, Tenant } from '../shared/types';
import { AppError } from '../shared/errors';
import {
  stripeCheckoutAvailable,
  stripeRequest,
  type StripeBillingPortalSession,
  type StripeSetupIntent,
  stripeEnvironment,
  stripeId,
  type StripeCheckoutSession,
  StripeApiError,
} from './stripe-client';
import { syncCheckoutSession } from './stripe-session-sync';
import { getBillingTenantById } from './plans-repo';
import { effectivePlan, publishedOffers, storedTier } from './plans';
import { type Selection, preview } from './plan-preview';
import { openChange, type PlanChange, saveChange, applyPlanChange } from './plan-changes';
import { openMigration } from './offer-migrations';
import {
  attachCheckoutIntentTransactionId,
  findPendingCheckoutIntentForAccount,
  findUserEmailById,
  insertPendingCheckoutIntent,
  markPendingCheckoutIntentFailed,
  markUnassignedCheckoutIntentFailed,
} from './stripe-checkout-repo';

function stripePortalUrl(value: unknown) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      url.hostname === 'billing.stripe.com'
    ) {
      return url.href;
    }
  } catch {
    /* Ignore invalid URLs. */
  }
  return null;
}

const noStore = { 'Cache-Control': 'no-store' };

/** O que a tela precisa para montar o formulário seguro da Stripe. */
function stripeFormAccess(env: Env, clientSecret: string | null | undefined) {
  const publishableKey = env.STRIPE_PUBLISHABLE_KEY;
  if (!clientSecret || !publishableKey) throw new Error('INVALID_TRANSACTION');
  return { clientSecret, publishableKey, environment: stripeEnvironment(env) };
}

export async function openStripePortal(
  env: Env,
  tenant: Tenant,
  url: URL,
): Promise<{ url: string }> {
  if (!tenant.stripe_customer_id) {
    throw new AppError(
      404,
      undefined,
      'Ainda não há cobranças vinculadas a este negócio.',
      noStore,
    );
  }
  if (!stripeCheckoutAvailable(env)) {
    throw new AppError(
      503,
      undefined,
      'O portal de cobrança está temporariamente indisponível.',
      noStore,
    );
  }
  try {
    const session = await stripeRequest<StripeBillingPortalSession>(
      env,
      '/billing_portal/sessions',
      {
        customer: tenant.stripe_customer_id,
        return_url: `${url.origin}/inbox?w=${encodeURIComponent(tenant.slug || tenant.id)}&tab=plan#plan`,
      },
      'POST',
    );
    const portalUrl = stripePortalUrl(session?.url);
    if (portalUrl) return { url: portalUrl };
  } catch {
    /* Report retryable error without leaking details. */
  }
  throw new AppError(
    502,
    undefined,
    'Não foi possível abrir o gerenciamento de cobrança na Stripe. Tente novamente.',
    noStore,
  );
}

export async function confirmCheckout(
  env: Env,
  tenant: Tenant,
  sessionId: string,
): Promise<CheckoutConfirmation> {
  if (!sessionId.startsWith('cs_')) {
    throw new AppError(400, undefined, 'Sessão de checkout inválida.');
  }
  const status = await syncCheckoutSession(env, tenant, sessionId);
  const updated = (await getBillingTenantById(env.DB, tenant.id))!;
  return {
    ...status,
    plan: effectivePlan(updated),
    ends_at: updated.subscription_ends_at ?? null,
  };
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
  await stripeRequest(
    env,
    `/customers/${encodeURIComponent(tenant.stripe_customer_id)}`,
    {
      invoice_settings: { default_payment_method: pmId },
    },
    'POST',
  );
  if (tenant.stripe_subscription_id && tenant.billing_status !== 'canceled') {
    await stripeRequest(
      env,
      `/subscriptions/${encodeURIComponent(tenant.stripe_subscription_id)}`,
      {
        default_payment_method: pmId,
      },
      'POST',
    );
  }
  return { success: true };
}

/** Confere se a troca pode acontecer e calcula a cobrança mostrada antes do pagamento. */
export async function previewCheckout(env: Env, tenant: Tenant, body: CheckoutInput) {
  if (body.plan === 'free') {
    throw new AppError(400, undefined, 'Escolha o plano mensal ou anual na página Plano.');
  }

  const plans = await publishedOffers(env.DB);
  const offer = Object.hasOwn(plans, body.plan) ? plans[body.plan] : null;
  if (!offer) throw new AppError(409, undefined, 'Esta oferta saiu do catálogo.');
  if (body.offer_id && body.offer_id !== offer.id) {
    throw new AppError(
      409,
      undefined,
      'A oferta mudou. Reabra o pagamento para conferir o preço e as cotas.',
    );
  }

  const choice: Selection = { offer, cycle: body.cycle };
  if (await openChange(env, tenant.id)) throw new Error('BILLING_BUSY');
  const migration = await openMigration(env, tenant.id);
  if (migration && ['offered', 'accepted', 'review'].includes(migration.status)) {
    throw new AppError(409, undefined, 'Confira a mudança de oferta na página Plano.');
  }
  if (
    effectivePlan(tenant) === offer.plan_id &&
    (tenant.plan_offer_id || `${tenant.plan_tier}-v1`) === offer.id &&
    tenant.billing_cycle === choice.cycle
  ) {
    throw new AppError(409, undefined, 'Esse já é seu plano atual.');
  }

  return { choice, summary: await preview(env, tenant, choice) };
}

export async function startCheckout(
  env: Env,
  tenant: Tenant,
  body: CheckoutInput,
  url: URL,
  userId?: number,
): Promise<CheckoutReply> {
  const { choice, summary } = await previewCheckout(env, tenant, body);
  const { offer } = choice;
  const tier = storedTier(offer.plan_id);
  if (summary.scheduled) {
    if (body.fingerprint !== summary.fingerprint) {
      throw new AppError(409, undefined, 'As condições mudaram. Confira a prévia novamente.');
    }
    const targetUserId = userId || tenant.owner_user_id;
    const change: PlanChange = {
      id: crypto.randomUUID(),
      tenant_id: tenant.id,
      user_id: targetUserId,
      subscription_id: tenant.stripe_subscription_id!,
      plan_tier: tier,
      billing_cycle: choice.cycle,
      price_id: summary.priceId,
      auto_renew: 1,
      effective_at: summary.effective_at!,
      status: 'prepared',
      offer_id: offer.id,
      expected_amount: summary.next_amount,
    };
    await saveChange(env, change);
    await applyPlanChange(env, change, tenant);
    return { scheduled: true, effective_at: change.effective_at };
  }

  const targetUserId = userId || tenant.owner_user_id;
  const existing = await findPendingCheckoutIntentForAccount(
    env.DB,
    tenant.id,
    targetUserId ?? null,
  );

  const checkoutResult = (session: { id: string; client_secret: string }) => ({
    sessionId: session.id,
    ...stripeFormAccess(env, session.client_secret),
  });

  if (existing) {
    if (!existing.transaction_id) throw new Error('BILLING_BUSY');
    const session = await stripeRequest<StripeCheckoutSession>(
      env,
      `/checkout/sessions/${encodeURIComponent(existing.transaction_id)}`,
      {
        expand: ['line_items'],
      },
      'GET',
    );
    if (session.status !== 'expired') {
      if (session.status === 'complete' || session.payment_status === 'paid') {
        throw new Error('CHECKOUT_PROCESSING');
      }
      const lineItem = session.line_items?.data?.[0];
      const existingPrice = stripeId(lineItem?.price);
      if (
        session.status === 'open' &&
        session.client_secret &&
        existing.offer_id === offer.id &&
        existing.billing_cycle === choice.cycle &&
        existing.auto_renew === 1 &&
        existingPrice === summary.priceId &&
        (lineItem?.quantity ?? 1) === 1
      ) {
        return checkoutResult({ id: session.id, client_secret: session.client_secret });
      }
      const expired = await stripeRequest<StripeCheckoutSession>(
        env,
        `/checkout/sessions/${encodeURIComponent(existing.transaction_id)}/expire`,
        undefined,
        'POST',
      );
      if (expired.status !== 'expired') throw new Error('CHECKOUT_PROCESSING');
    }
    await markPendingCheckoutIntentFailed(env.DB, existing.id);
  }

  const id = crypto.randomUUID();
  await insertPendingCheckoutIntent(env.DB, {
    id,
    tenantId: tenant.id,
    cycle: choice.cycle,
    planTier: tier,
    offerId: offer.id,
    priceId: summary.priceId,
    expectedAmount: summary.amount,
    userId: targetUserId ?? null,
  });

  const ownerEmail = targetUserId ? await findUserEmailById(env.DB, targetUserId) : null;
  const meta = {
    tenant_id: tenant.id,
    user_id: targetUserId ? String(targetUserId) : '',
    checkout_intent: id,
    offer_id: offer.id,
    billing_cycle: choice.cycle,
  };

  let session: { id?: string; client_secret?: string } | null;
  try {
    session = await stripeRequest<{ id?: string; client_secret?: string }>(
      env,
      '/checkout/sessions',
      {
        mode: 'subscription',
        ui_mode: 'elements',
        line_items: [{ price: summary.priceId, quantity: 1 }],
        ...(tenant.stripe_customer_id
          ? { customer: tenant.stripe_customer_id }
          : ownerEmail || tenant.contact_email
            ? { customer_email: ownerEmail || tenant.contact_email }
            : {}),
        return_url: `${url.origin}/inbox?w=${encodeURIComponent(tenant.slug || tenant.id)}&checkout_session_id={CHECKOUT_SESSION_ID}#plan`,
        locale: 'pt-BR',
        client_reference_id: id,
        metadata: meta,
        subscription_data: { metadata: meta },
      },
      'POST',
      { idempotencyKey: `checkout:${id}` },
    );
  } catch (error) {
    if (error instanceof StripeApiError && [400, 401, 403, 404, 422].includes(error.status)) {
      await markUnassignedCheckoutIntentFailed(env.DB, id);
    }
    throw error;
  }

  if (
    !session ||
    typeof session.id !== 'string' ||
    !session.id.startsWith('cs_') ||
    typeof session.client_secret !== 'string'
  ) {
    throw new Error('INVALID_TRANSACTION');
  }
  await attachCheckoutIntentTransactionId(env.DB, id, session.id);
  return checkoutResult({ id: session.id, client_secret: session.client_secret });
}
