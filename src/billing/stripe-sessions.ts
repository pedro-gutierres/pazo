import type { Env, Tenant } from '../shared/types';
import { jsonResponse } from '../shared/http';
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
import { getTenantById } from '../account';
import { effectivePlan, publishedOffers, storedTier, type BillingCycle } from './plans';
import { type Selection, preview } from './plan-preview';
import { openChange, type PlanChange, saveChange, applyPlanChange } from './plan-changes';
import { openMigration } from './offer-migrations';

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

export async function openStripePortal(env: Env, tenant: Tenant, url: URL) {
  const headers = { 'Cache-Control': 'no-store' };
  if (!tenant.stripe_customer_id)
    return jsonResponse(
      { error: 'Ainda não há cobranças vinculadas a este negócio.' },
      404,
      headers,
    );
  if (!stripeCheckoutAvailable(env))
    return jsonResponse(
      { error: 'O portal de cobrança está temporariamente indisponível.' },
      503,
      headers,
    );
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
    if (portalUrl) return jsonResponse({ url: portalUrl }, 200, headers);
  } catch {
    /* Report retryable error without leaking details. */
  }
  return jsonResponse(
    { error: 'Não foi possível abrir o gerenciamento de cobrança na Stripe. Tente novamente.' },
    502,
    headers,
  );
}

export async function confirmCheckout(env: Env, tenant: Tenant, body: Record<string, unknown>) {
  if (typeof body.session_id !== 'string' || !body.session_id.startsWith('cs_')) {
    return jsonResponse({ error: 'Sessão de checkout inválida.' }, 400);
  }
  const status = await syncCheckoutSession(env, tenant, body.session_id);
  const updated = (await getTenantById(env.DB, tenant.id))!;
  return jsonResponse(
    {
      ...status,
      plan: effectivePlan(updated),
      ends_at: updated.subscription_ends_at ?? null,
    },
    200,
    { 'Cache-Control': 'no-store' },
  );
}

export async function startPaymentMethodSetup(env: Env, tenant: Tenant, userId?: number) {
  if (!tenant.stripe_customer_id) {
    return jsonResponse({ error: 'Ainda não há cobranças vinculadas a este negócio.' }, 404, {
      'Cache-Control': 'no-store',
    });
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
  return jsonResponse(
    {
      setupIntentId: setupIntent.id,
      clientSecret: setupIntent.client_secret,
      publishableKey: env.STRIPE_PUBLISHABLE_KEY,
      environment: stripeEnvironment(env),
    },
    200,
    { 'Cache-Control': 'no-store' },
  );
}

export async function confirmPaymentMethod(
  env: Env,
  tenant: Tenant,
  body: Record<string, unknown>,
) {
  if (
    !tenant.stripe_customer_id ||
    typeof body.setup_intent_id !== 'string' ||
    !body.setup_intent_id.startsWith('seti_')
  ) {
    return jsonResponse({ error: 'Atualização de pagamento inválida.' }, 400);
  }
  const setupIntent = await stripeRequest<StripeSetupIntent>(
    env,
    `/setup_intents/${encodeURIComponent(body.setup_intent_id)}`,
    undefined,
    'GET',
  );
  const pmId = stripeId(setupIntent?.payment_method);
  if (
    setupIntent?.status !== 'succeeded' ||
    stripeId(setupIntent?.customer) !== tenant.stripe_customer_id ||
    !pmId
  ) {
    return jsonResponse(
      { error: 'A confirmação do meio de pagamento ainda não foi concluída.' },
      409,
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
  return jsonResponse({ success: true }, 200, { 'Cache-Control': 'no-store' });
}

export async function previewOrStartCheckout(
  env: Env,
  tenant: Tenant,
  body: Record<string, unknown>,
  url: URL,
  userId?: number,
) {
  if (
    typeof body.plan !== 'string' ||
    body.plan === 'free' ||
    (body.cycle !== 'monthly' && body.cycle !== 'yearly')
  ) {
    return jsonResponse({ error: 'Escolha o plano mensal ou anual na página Plano.' }, 400);
  }

  const plans = await publishedOffers(env.DB);
  const offer = Object.hasOwn(plans, body.plan) ? plans[body.plan] : null;
  if (!offer) return jsonResponse({ error: 'Esta oferta saiu do catálogo.' }, 409);
  if (typeof body.offer_id === 'string' && body.offer_id && body.offer_id !== offer.id) {
    return jsonResponse(
      { error: 'A oferta mudou. Reabra o pagamento para conferir o preço e as cotas.' },
      409,
    );
  }

  const choice: Selection = { offer, cycle: body.cycle };
  const tier = storedTier(offer.plan_id);
  if (await openChange(env, tenant.id)) throw new Error('BILLING_BUSY');
  const migration = await openMigration(env, tenant.id);
  if (migration && ['offered', 'accepted', 'review'].includes(migration.status)) {
    return jsonResponse({ error: 'Confira a mudança de oferta na página Plano.' }, 409);
  }
  if (
    effectivePlan(tenant) === offer.plan_id &&
    (tenant.plan_offer_id || `${tenant.plan_tier}-v1`) === offer.id &&
    tenant.billing_cycle === choice.cycle
  ) {
    return jsonResponse({ error: 'Esse já é seu plano atual.' }, 409);
  }

  const summary = await preview(env, tenant, choice);
  if (url.pathname === '/api/billing/preview') return jsonResponse(summary);

  if (summary.scheduled) {
    if (body.fingerprint !== summary.fingerprint) {
      return jsonResponse({ error: 'As condições mudaram. Confira a prévia novamente.' }, 409);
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
    return jsonResponse({ success: true, scheduled: true, effective_at: change.effective_at });
  }

  const targetUserId = userId || tenant.owner_user_id;
  const existing = await env.DB.prepare(
    "SELECT id,transaction_id,offer_id,billing_cycle,auto_renew FROM checkout_intents WHERE ((?2 IS NOT NULL AND user_id=?2) OR tenant_id=?1) AND status='pending'",
  )
    .bind(tenant.id, targetUserId ?? null)
    .first<{
      id: string;
      transaction_id: string | null;
      offer_id: string | null;
      billing_cycle: BillingCycle;
      auto_renew: number;
    }>();

  const checkoutResult = (session: { id: string; client_secret: string }) =>
    jsonResponse(
      {
        sessionId: session.id,
        clientSecret: session.client_secret,
        publishableKey: env.STRIPE_PUBLISHABLE_KEY,
        environment: stripeEnvironment(env),
      },
      200,
      { 'Cache-Control': 'no-store' },
    );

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
    await env.DB.prepare(
      "UPDATE checkout_intents SET status='failed' WHERE id=?1 AND status='pending'",
    )
      .bind(existing.id)
      .run();
  }

  const id = crypto.randomUUID();
  await env.DB.prepare(
    'INSERT INTO checkout_intents(id,tenant_id,billing_cycle,plan_tier,auto_renew,offer_id,price_id,expected_amount,user_id) VALUES (?1,?2,?3,?4,1,?5,?6,?7,?8)',
  )
    .bind(
      id,
      tenant.id,
      choice.cycle,
      tier,
      offer.id,
      summary.priceId,
      summary.amount,
      targetUserId ?? null,
    )
    .run();

  const ownerEmail = targetUserId
    ? await env.DB.prepare('SELECT email FROM users WHERE id=?1')
        .bind(targetUserId)
        .first<string>('email')
    : null;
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
      await env.DB.prepare(
        "UPDATE checkout_intents SET status='failed' WHERE id=?1 AND transaction_id IS NULL AND status='pending'",
      )
        .bind(id)
        .run();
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
  await env.DB.prepare('UPDATE checkout_intents SET transaction_id=?2 WHERE id=?1')
    .bind(id, session.id)
    .run();
  return checkoutResult({ id: session.id, client_secret: session.client_secret });
}
