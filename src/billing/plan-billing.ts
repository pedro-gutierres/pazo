import type { Env, Tenant } from '../shared/types';
import { getTenantById } from '../db';
import { jsonResponse } from '../shared/http';
import {
  PLANS,
  activeOffer,
  effectivePlan,
  getOffer,
  isPaidPlan,
  offerPriceId,
  planUsage,
  priceIdFor,
  publishedOffers,
  storedTier,
  type BillingCycle,
  type PlanOffer,
  type PlanTier,
} from './plans';
import {
  StripeApiError,
  ownedSubscription,
  stripeCheckoutAvailable,
  stripeEnvironment,
  stripeId,
  stripeRequest,
  subscriptionItem,
  subscriptionPeriod,
  withBillingLock,
  type StripeBillingPortalSession,
  type StripeCheckoutSession,
  type StripePrice,
  type StripeSetupIntent,
  type StripeSubscription,
  type StripeSubscriptionSchedule,
} from './stripe-client';
import { syncCheckoutSession } from './billing';
import {
  acceptMigration,
  migrationSummary,
  openMigration,
  previewMigration,
  reconcileOfferMigrations,
} from './offer-migrations';

export { stripeCheckoutAvailable };

export async function billingEnabled(env: Env, plans?: Record<string, PlanOffer>) {
  if (!stripeCheckoutAvailable(env)) return false;
  const paid = Object.values(plans || (await publishedOffers(env.DB))).filter(
    (offer) => offer.plan_id !== 'free',
  );
  const prices = await Promise.all(
    paid.flatMap((offer) =>
      (['monthly', 'yearly'] as const).map((cycle) => offerPriceId(env, offer, cycle)),
    ),
  );
  return paid.length > 0 && prices.every(Boolean);
}

type Selection = { offer: PlanOffer; cycle: BillingCycle };
type PlanChange = {
  id: string;
  tenant_id: string;
  user_id?: number | null;
  subscription_id: string;
  stripe_schedule_id?: string | null;
  plan_tier: PlanTier;
  billing_cycle: BillingCycle;
  price_id: string | null;
  auto_renew: number;
  effective_at: string;
  status: string;
  offer_id?: string | null;
  expected_amount?: number | null;
  undo_requested?: number;
};

async function openChange(env: Env, tenantId: string, userId?: number | null) {
  return env.DB.prepare(
    "SELECT * FROM plan_changes WHERE ((?2 IS NOT NULL AND user_id=?2) OR tenant_id=?1) AND status IN ('prepared','applied')",
  )
    .bind(tenantId, userId ?? null)
    .first<PlanChange>();
}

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

async function releaseScheduleIfPresent(
  env: Env,
  sub: Pick<StripeSubscription, 'schedule'> | null | undefined,
  fallbackScheduleId?: string | null,
) {
  const scheduleId = stripeId(sub?.schedule) || fallbackScheduleId || null;
  if (!scheduleId) return null;
  const currentSchedule =
    typeof sub?.schedule === 'object' && sub.schedule?.status
      ? sub.schedule
      : await stripeRequest<StripeSubscriptionSchedule>(
          env,
          `/subscription_schedules/${encodeURIComponent(scheduleId)}`,
          undefined,
          'GET',
        );
  if (['active', 'not_started'].includes(currentSchedule?.status || '')) {
    await stripeRequest(
      env,
      `/subscription_schedules/${encodeURIComponent(scheduleId)}/release`,
      undefined,
      'POST',
    );
  }
  return scheduleId;
}

async function undoChange(env: Env, tenant: Tenant, change: PlanChange) {
  const sub = await ownedSubscription(env, tenant);
  if (sub.cancel_at_period_end) return finishRenewalCancellation(env, tenant, sub);
  const period = subscriptionPeriod(sub);
  const periodEndMs = period.end ? period.end * 1000 : 0;
  if (
    !tenant.plan_price_id ||
    sub.status !== 'active' ||
    Math.abs(periodEndMs - Date.parse(change.effective_at)) > 60000 ||
    Date.parse(change.effective_at) <= Date.now() + 1800000
  ) {
    throw new Error('RENEWAL_LOCKED');
  }
  await releaseScheduleIfPresent(env, sub, change.stripe_schedule_id);
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE plan_changes SET status='superseded' WHERE id=?1 AND status='applied'",
    ).bind(change.id),
    env.DB.prepare(
      "UPDATE plan_offer_migrations SET status='offered',accepted_at=NULL,accepted_by=NULL WHERE tenant_id=?1 AND status='accepted' AND target_offer_id=?2",
    ).bind(tenant.id, change.offer_id ?? null),
  ]);
}

async function finishRenewalCancellation(
  env: Env,
  tenant: Tenant,
  sub: Awaited<ReturnType<typeof ownedSubscription>>,
) {
  const end = Date.parse(tenant.subscription_ends_at || '');
  const period = subscriptionPeriod(sub);
  const subEndMs = period.end ? period.end * 1000 : end;
  if (!sub.cancel_at_period_end || !Number.isFinite(end) || Math.abs(subEndMs - end) > 120000) {
    throw new Error('RENEWAL_LOCKED');
  }
  const effectiveIso = tenant.subscription_ends_at || new Date(subEndMs).toISOString();
  const targetUserId =
    tenant.owner_user_id ||
    (await env.DB.prepare('SELECT owner_user_id FROM tenants WHERE id=?1')
      .bind(tenant.id)
      .first<number>('owner_user_id'));
  await env.DB.batch([
    env.DB.prepare('UPDATE tenants SET auto_renew=0,renewal_canceled_at=?2 WHERE id=?1').bind(
      tenant.id,
      effectiveIso,
    ),
    ...(targetUserId
      ? [
          env.DB.prepare('UPDATE users SET auto_renew=0,renewal_canceled_at=?2 WHERE id=?1').bind(
            targetUserId,
            effectiveIso,
          ),
        ]
      : []),
  ]);

  const paidPrice =
    tenant.plan_price_id ||
    (isPaidPlan(tenant.plan_tier) && ['monthly', 'yearly'].includes(tenant.billing_cycle || '')
      ? priceIdFor(env, tenant.plan_tier, tenant.billing_cycle === 'yearly' ? 'yearly' : 'monthly')
      : null);
  const item = subscriptionItem(sub);
  if (!paidPrice || !item || (item.quantity ?? 1) !== 1) throw new Error('RENEWAL_LOCKED');
  try {
    await releaseScheduleIfPresent(env, sub);
    if (stripeId(item.price) !== paidPrice) {
      const updated = await stripeRequest<StripeSubscription>(
        env,
        `/subscriptions/${encodeURIComponent(sub.id)}`,
        {
          items: [{ id: item.id, price: paidPrice, quantity: 1 }],
          proration_behavior: 'none',
          cancel_at_period_end: true,
        },
        'POST',
      );
      const updatedItem = subscriptionItem(updated);
      if (
        !updatedItem ||
        stripeId(updatedItem.price) !== paidPrice ||
        !updated.cancel_at_period_end
      ) {
        throw new Error('UNSAFE_CANCELLATION');
      }
    }
  } catch (error) {
    throw new Error('UNSAFE_CANCELLATION', { cause: error });
  }
  await env.DB.prepare(
    "UPDATE plan_changes SET status='superseded' WHERE tenant_id=?1 AND subscription_id=?2 AND status IN ('prepared','applied')",
  )
    .bind(tenant.id, sub.id)
    .run();
  await env.DB.prepare(
    "UPDATE plan_offer_migrations SET status='canceled' WHERE tenant_id=?1 AND subscription_id=?2 AND status IN ('accepted','offered','notice_pending','deferred')",
  )
    .bind(tenant.id, sub.id)
    .run();
}

function canSelectFree(tenant: Tenant) {
  const hasPaidPeriod = Date.parse(tenant.subscription_ends_at || '') > Date.now();
  return !hasPaidPeriod && (!tenant.stripe_subscription_id || tenant.billing_status === 'canceled');
}

export async function checkedPrice(env: Env, choice: Selection, priceId?: string) {
  const id = priceId || (await offerPriceId(env, choice.offer, choice.cycle));
  if (!id) throw new Error('PRICE_MISMATCH');
  const price = await stripeRequest<StripePrice>(
    env,
    `/prices/${encodeURIComponent(id)}`,
    undefined,
    'GET',
  );
  if (
    price.id !== id ||
    price.active !== true ||
    String(price.currency || '').toLowerCase() !== 'brl' ||
    Number(price.unit_amount) !== choice.offer[choice.cycle] ||
    price.recurring?.interval !== (choice.cycle === 'monthly' ? 'month' : 'year') ||
    (price.recurring?.interval_count ?? 1) !== 1 ||
    price.recurring?.trial_period_days ||
    price.billing_scheme === 'tiered'
  ) {
    throw new Error('PRICE_MISMATCH');
  }
  return id;
}

export async function preview(env: Env, tenant: Tenant, choice: Selection) {
  const priceId = await checkedPrice(env, choice);
  const hasExisting = Boolean(
    tenant.stripe_subscription_id &&
      (tenant.billing_status !== 'canceled' ||
        Date.parse(tenant.subscription_ends_at || '') > Date.now()),
  );
  let effectiveAt: string | null = null;
  let nextAmount: number | null = null;
  if (hasExisting) {
    const sub = await ownedSubscription(env, tenant);
    effectiveAt = tenant.subscription_ends_at || null;
    if (sub.status === 'active' && !effectiveAt) throw new Error('CHECKOUT_PROCESSING');
    if (sub.cancel_at_period_end) throw new Error('RENEWAL_DISABLED');
    const period = subscriptionPeriod(sub);
    const subEndMs = period.end ? period.end * 1000 : 0;
    if (
      sub.status !== 'active' ||
      !effectiveAt ||
      Date.parse(effectiveAt) <= Date.now() + 1800000 ||
      Math.abs(subEndMs - Date.parse(effectiveAt)) > 120000
    ) {
      throw new Error('RENEWAL_LOCKED');
    }
    nextAmount = choice.offer[choice.cycle];
    if (!Number.isSafeInteger(nextAmount) || nextAmount <= 0) throw new Error('UNSAFE_PREVIEW');
  }
  const summary = {
    plan: choice.offer.plan_id,
    offer_id: choice.offer.id,
    cycle: choice.cycle,
    autoRenew: true,
    priceId,
    amount: choice.offer[choice.cycle],
    next_amount: nextAmount,
    currency: 'BRL',
    scheduled: hasExisting,
    effective_at: effectiveAt,
  };
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(
      JSON.stringify({
        ...summary,
        tenant: tenant.id,
        subscription: tenant.stripe_subscription_id,
      }),
    ),
  );
  return {
    ...summary,
    fingerprint: Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join(
      '',
    ),
  };
}

export async function applyPlanChange(env: Env, change: PlanChange, tenant: Tenant) {
  const sub = await ownedSubscription(env, tenant);
  if (sub.id !== change.subscription_id || sub.status !== 'active')
    throw new Error('RENEWAL_LOCKED');
  let scheduleId: string | null = change.stripe_schedule_id ?? null;

  if (change.plan_tier === 'free') {
    if (!sub.cancel_at_period_end) {
      await stripeRequest(
        env,
        `/subscriptions/${encodeURIComponent(sub.id)}`,
        { cancel_at_period_end: true },
        'POST',
      );
    }
  } else {
    const period = subscriptionPeriod(sub);
    const subEndMs = period.end ? period.end * 1000 : 0;
    const item = subscriptionItem(sub);
    const currentPriceId = stripeId(item?.price);
    if (
      !period.start ||
      !period.end ||
      !currentPriceId ||
      Date.parse(change.effective_at) <= Date.now() + 1800000 ||
      sub.cancel_at_period_end ||
      Math.abs(subEndMs - Date.parse(change.effective_at)) > 120000
    ) {
      throw new Error('RENEWAL_LOCKED');
    }
    if (change.offer_id) {
      const offer = await getOffer(env.DB, change.offer_id);
      if (!offer) throw new Error('PRICE_MISMATCH');
      const quote = await preview(env, tenant, { offer, cycle: change.billing_cycle });
      if (quote.priceId !== change.price_id || quote.next_amount !== change.expected_amount)
        throw new Error('UNSAFE_PREVIEW');
    }

    scheduleId = stripeId(sub.schedule) || scheduleId;
    if (!scheduleId) {
      const created = await stripeRequest<StripeSubscriptionSchedule>(
        env,
        '/subscription_schedules',
        { from_subscription: sub.id },
        'POST',
      );
      scheduleId = created.id ?? null;
    }
    if (!scheduleId) throw new Error('UNEXPECTED_PLAN_CHANGE');

    const updated = await stripeRequest<StripeSubscriptionSchedule>(
      env,
      `/subscription_schedules/${encodeURIComponent(scheduleId)}`,
      {
        end_behavior: 'release',
        phases: [
          {
            items: [{ price: currentPriceId, quantity: 1 }],
            start_date: period.start,
            end_date: period.end,
            proration_behavior: 'none',
          },
          {
            items: [{ price: change.price_id, quantity: 1 }],
            iterations: 1,
            proration_behavior: 'none',
          },
        ],
      },
      'POST',
    );
    const nextPhasePrice = stripeId(updated?.phases?.[1]?.items?.[0]?.price);
    if (nextPhasePrice !== change.price_id) throw new Error('UNEXPECTED_PLAN_CHANGE');
  }

  const targetUserId =
    change.user_id ||
    tenant.owner_user_id ||
    (await env.DB.prepare('SELECT owner_user_id FROM tenants WHERE id=?1')
      .bind(tenant.id)
      .first<number>('owner_user_id'));
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE plan_changes SET status='applied',stripe_schedule_id=COALESCE(?2,stripe_schedule_id) WHERE id=?1 AND status='prepared'",
    ).bind(change.id, scheduleId),
    env.DB.prepare('UPDATE tenants SET auto_renew=?2,renewal_canceled_at=?3 WHERE id=?1').bind(
      tenant.id,
      change.auto_renew,
      change.plan_tier === 'free' ? change.effective_at : null,
    ),
    ...(targetUserId
      ? [
          env.DB.prepare('UPDATE users SET auto_renew=?2,renewal_canceled_at=?3 WHERE id=?1').bind(
            targetUserId,
            change.auto_renew,
            change.plan_tier === 'free' ? change.effective_at : null,
          ),
        ]
      : []),
  ]);
}

export async function handleBilling(
  request: Request,
  env: Env,
  tenant: Tenant,
  canManageBilling: boolean,
  userId?: number,
) {
  if (!canManageBilling)
    return jsonResponse({ error: 'Apenas o titular pode acessar o Plano.' }, 403);
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === '/api/billing' && request.method === 'GET') {
    const change = await openChange(env, tenant.id, userId);
    const pending =
      change?.plan_tier === 'free' && Date.parse(change.effective_at) <= Date.now() ? null : change;
    const offer = pending?.offer_id ? await getOffer(env.DB, pending.offer_id) : null;
    const plans = await publishedOffers(env.DB);
    const current = activeOffer(tenant);
    const usage = await planUsage(env, tenant, userId);
    const [migration, review] = await Promise.all([
      migrationSummary(env, tenant.id),
      env.DB.prepare(
        'SELECT 1 FROM billing_reviews WHERE tenant_id=?1 AND resolved_at IS NULL LIMIT 1',
      )
        .bind(tenant.id)
        .first(),
    ]);
    const cancelingChange = Boolean(
      tenant.renewal_canceled_at && pending && isPaidPlan(pending.plan_tier),
    );
    const available = stripeCheckoutAvailable(env);
    return jsonResponse(
      {
        enabled: await billingEnabled(env, plans),
        can_open_portal: available && Boolean(tenant.stripe_customer_id),
        can_manage_payment_method: available && Boolean(tenant.stripe_customer_id),
        publishable_key: available ? env.STRIPE_PUBLISHABLE_KEY : null,
        environment: stripeEnvironment(env),
        plans,
        plan: effectivePlan(tenant),
        current_offer: current,
        paid_plan: tenant.plan_tier,
        status: tenant.billing_status ?? null,
        usage,
        billing_cycle: tenant.billing_cycle ?? null,
        migration,
        review: Boolean(review),
        next_charge_at: tenant.billing_next_at ?? tenant.subscription_ends_at ?? null,
        can_select_free: canSelectFree(tenant),
        selected: Boolean(tenant.plan_tier || tenant.commercial_status === 'free'),
        ends_at: tenant.subscription_ends_at ?? null,
        auto_renew: Boolean(
          tenant.stripe_subscription_id &&
            ['active', 'past_due'].includes(tenant.billing_status || '') &&
            !tenant.renewal_canceled_at &&
            (tenant.auto_renew || pending?.status === 'applied'),
        ),
        renewal_canceled: Boolean(
          tenant.renewal_canceled_at || tenant.billing_status === 'canceled',
        ),
        canceling_change: cancelingChange,
        has_subscription: Boolean(tenant.stripe_subscription_id),
        pending: pending
          ? {
              plan: offer?.plan_id || pending.plan_tier,
              name: offer?.name || PLANS[pending.plan_tier].name,
              cycle: pending.billing_cycle,
              effective_at: pending.effective_at,
              status: pending.undo_requested ? 'undoing' : pending.status,
              amount: pending.expected_amount ?? null,
            }
          : null,
      },
      200,
      { 'Cache-Control': 'no-store' },
    );
  }

  if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return jsonResponse({ error: 'Envie os dados em JSON.' }, 415);
  }
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonResponse({ error: 'JSON inválido.' }, 400);
  }
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return jsonResponse({ error: 'Dados inválidos.' }, 400);
  }
  const body = rawBody as Record<string, unknown>;

  if (path === '/api/billing/portal') {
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

  if (path === '/api/billing/free') {
    const unavailable = () =>
      jsonResponse(
        { code: 'FREE_UNAVAILABLE', error: 'O Free fica disponível após o fim do plano pago.' },
        409,
      );
    if (!canSelectFree(tenant)) return unavailable();
    try {
      return await withBillingLock(env, tenant.id, async () => {
        const targetUserId =
          userId ||
          tenant.owner_user_id ||
          (await env.DB.prepare('SELECT owner_user_id FROM tenants WHERE id=?1')
            .bind(tenant.id)
            .first<number>('owner_user_id'));
        const updated =
          await env.DB.prepare(`UPDATE tenants SET plan_tier='free',plan_offer_id=NULL,auto_renew=0 WHERE id=?1
          AND NOT COALESCE(julianday(subscription_ends_at)>julianday('now'),0)
          AND (stripe_subscription_id IS NULL OR billing_status='canceled')`)
            .bind(tenant.id)
            .run();
        if (targetUserId) {
          await env.DB.prepare(`UPDATE users SET plan_tier='free',plan_offer_id=NULL,commercial_status='free',auto_renew=0 WHERE id=?1
            AND NOT COALESCE(julianday(subscription_ends_at)>julianday('now'),0)
            AND (stripe_subscription_id IS NULL OR billing_status='canceled')`)
            .bind(targetUserId)
            .run();
        }
        return updated.meta.changes ? jsonResponse({ success: true }) : unavailable();
      });
    } catch {
      return jsonResponse({ error: 'Há uma alteração em processamento. Aguarde.' }, 409);
    }
  }

  const requiresCatalog = path === '/api/billing/checkout' || path === '/api/billing/preview';
  if (!(requiresCatalog ? await billingEnabled(env) : stripeCheckoutAvailable(env))) {
    return jsonResponse({ error: 'O pagamento está temporariamente indisponível.' }, 503);
  }

  try {
    return await withBillingLock(env, tenant.id, async () => {
      tenant = (await getTenantById(env.DB, tenant.id))!;

      if (path === '/api/billing/confirm') {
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

      if (path === '/api/billing/payment-method') {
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

      if (path === '/api/billing/payment-method/confirm') {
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

      if (
        [
          '/api/billing/accept-offer',
          '/api/billing/preview-offer',
          '/api/billing/checkout',
          '/api/billing/preview',
        ].includes(path) &&
        (await env.DB.prepare(
          'SELECT 1 FROM billing_reviews WHERE tenant_id=?1 AND resolved_at IS NULL LIMIT 1',
        )
          .bind(tenant.id)
          .first())
      ) {
        return jsonResponse(
          {
            error:
              'Há uma alteração de cobrança em análise. Confira os detalhes na Stripe ou fale com o suporte.',
          },
          409,
        );
      }

      if (path === '/api/billing/accept-offer') {
        if (
          !userId ||
          typeof body.id !== 'string' ||
          typeof body.offer_id !== 'string' ||
          typeof body.fingerprint !== 'string'
        ) {
          return jsonResponse({ error: 'Oferta inválida.' }, 400);
        }
        return await acceptMigration(env, tenant, body.id, userId, body.offer_id, body.fingerprint);
      }
      if (path === '/api/billing/preview-offer') {
        if (typeof body.id !== 'string') return jsonResponse({ error: 'Oferta inválida.' }, 400);
        return await previewMigration(env, tenant, body.id);
      }
      if (path === '/api/billing/undo-change') {
        const change = await openChange(env, tenant.id, userId);
        if (!change || change.status !== 'applied' || change.plan_tier === 'free')
          throw new Error('RENEWAL_LOCKED');
        await env.DB.prepare('UPDATE plan_changes SET undo_requested=1 WHERE id=?1')
          .bind(change.id)
          .run();
        await undoChange(env, tenant, change);
        return jsonResponse({ success: true });
      }
      if (path === '/api/billing/renewal') {
        if (typeof body.enabled !== 'boolean')
          return jsonResponse({ error: 'Informe o estado da renovação.' }, 400);
        if (!isPaidPlan(effectivePlan(tenant))) throw new Error('RENEWAL_LOCKED');
        const pending = await openChange(env, tenant.id, userId);
        if (pending?.status === 'prepared') throw new Error('BILLING_BUSY');
        const sub = await ownedSubscription(env, tenant);
        if (sub.status !== 'active' || Date.parse(tenant.subscription_ends_at || '') <= Date.now())
          throw new Error('RENEWAL_LOCKED');
        const canceled = Boolean(sub.cancel_at_period_end);
        if (!body.enabled) {
          const scheduled = canceled
            ? sub
            : await stripeRequest<StripeSubscription>(
                env,
                `/subscriptions/${encodeURIComponent(sub.id)}`,
                {
                  cancel_at_period_end: true,
                },
                'POST',
              );
          await finishRenewalCancellation(env, tenant, scheduled);
          return jsonResponse({ success: true });
        }
        const keepChange = Boolean(!canceled && pending && pending.plan_tier !== 'free');
        if (canceled) {
          await finishRenewalCancellation(env, tenant, sub);
          const updated = await stripeRequest<StripeSubscription>(
            env,
            `/subscriptions/${encodeURIComponent(sub.id)}`,
            {
              cancel_at_period_end: false,
            },
            'POST',
          );
          const updatedPeriod = subscriptionPeriod(updated);
          if (
            updated.cancel_at_period_end ||
            Math.abs(
              (updatedPeriod.end ? updatedPeriod.end * 1000 : 0) -
                Date.parse(tenant.subscription_ends_at || ''),
            ) > 120000
          ) {
            throw new Error('RENEWAL_LOCKED');
          }
        }
        const targetUserId =
          userId ||
          tenant.owner_user_id ||
          (await env.DB.prepare('SELECT owner_user_id FROM tenants WHERE id=?1')
            .bind(tenant.id)
            .first<number>('owner_user_id'));
        await env.DB.batch([
          env.DB.prepare(
            'UPDATE tenants SET auto_renew=1,renewal_canceled_at=NULL WHERE id=?1',
          ).bind(tenant.id),
          ...(targetUserId
            ? [
                env.DB.prepare(
                  'UPDATE users SET auto_renew=1,renewal_canceled_at=NULL WHERE id=?1',
                ).bind(targetUserId),
              ]
            : []),
          keepChange
            ? env.DB.prepare(
                "UPDATE plan_changes SET auto_renew=1 WHERE ((?2 IS NOT NULL AND user_id=?2) OR tenant_id=?1) AND status='applied'",
              ).bind(tenant.id, targetUserId ?? null)
            : env.DB.prepare(
                "UPDATE plan_changes SET status='superseded' WHERE ((?2 IS NOT NULL AND user_id=?2) OR tenant_id=?1) AND status='applied'",
              ).bind(tenant.id, targetUserId ?? null),
        ]);
        return jsonResponse({ success: true });
      }

      if (!['/api/billing/checkout', '/api/billing/preview'].includes(path))
        return jsonResponse({ error: 'Rota não encontrada.' }, 404);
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
      if (path === '/api/billing/preview') return jsonResponse(summary);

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
    });
  } catch (error) {
    const code = String(error);
    if (code.includes('RENEWAL_DISABLED')) {
      return jsonResponse(
        {
          code: 'RENEWAL_DISABLED',
          error:
            'Seu plano termina ao fim do período pago. Reative a renovação automática na página Plano antes de agendar uma troca.',
        },
        409,
      );
    }
    if (code.includes('UNSAFE_PREVIEW')) {
      return jsonResponse(
        {
          code: 'PLAN_CHANGE_UNAVAILABLE',
          error:
            'Não foi possível confirmar essa frequência para a data atual de renovação. Tente outra frequência.',
        },
        409,
      );
    }
    if (code.includes('CHECKOUT_PROCESSING')) {
      return jsonResponse(
        {
          code: 'PAYMENT_PENDING',
          error:
            'Estamos conferindo o pagamento já iniciado. O plano será atualizado após a confirmação.',
        },
        409,
      );
    }
    if (code.includes('UNSAFE_CANCELLATION')) {
      return jsonResponse(
        {
          error:
            'A renovação foi desativada. Ainda estamos conferindo a remoção da troca de plano na Stripe.',
        },
        409,
      );
    }
    const message = code.includes('PRICE_MISMATCH')
      ? 'O preço configurado na Stripe não corresponde ao plano. Pagamento indisponível.'
      : code.includes('RENEWAL_LOCKED')
        ? 'A renovação está em processamento ou o plano precisa ser regularizado. Tente novamente após a atualização do período.'
        : code.includes('BILLING_BUSY')
          ? 'Há uma alteração em processamento. Aguarde a confirmação do plano.'
          : 'Não foi possível confirmar a alteração do plano. Confira o status antes de tentar novamente.';
    return jsonResponse(
      { error: message },
      code.includes('PRICE_MISMATCH')
        ? 503
        : error instanceof StripeApiError && error.status >= 500
          ? 502
          : 409,
    );
  }
}

export async function saveChange(env: Env, change: PlanChange, acceptance?: D1PreparedStatement) {
  if (await openChange(env, change.tenant_id, change.user_id ?? undefined))
    throw new Error('BILLING_BUSY');
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE plan_changes SET status='superseded' WHERE ((?2 IS NOT NULL AND user_id=?2) OR tenant_id=?1) AND status='applied'",
    ).bind(change.tenant_id, change.user_id ?? null),
    env.DB.prepare(
      'INSERT INTO plan_changes(id,tenant_id,subscription_id,plan_tier,billing_cycle,price_id,auto_renew,effective_at,offer_id,expected_amount,user_id) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)',
    ).bind(
      change.id,
      change.tenant_id,
      change.subscription_id,
      change.plan_tier,
      change.billing_cycle,
      change.price_id,
      change.auto_renew,
      change.effective_at,
      change.offer_id ?? null,
      change.expected_amount ?? null,
      change.user_id ?? null,
    ),
    ...(acceptance ? [acceptance] : []),
  ]);
}

export async function reconcilePlanChanges(env: Env) {
  if (!stripeCheckoutAvailable(env)) return;
  await reconcileOfferMigrations(env);
  await env.DB.prepare(
    "UPDATE plan_changes SET status='completed' WHERE plan_tier='free' AND status='applied' AND julianday(effective_at)<=julianday('now')",
  ).run();

  const unresolved = await env.DB.prepare(`SELECT id,tenant_id,created_at FROM checkout_intents
    WHERE status='pending' AND transaction_id IS NULL AND julianday(created_at)<=julianday('now','-2 minutes') ORDER BY created_at LIMIT 5`).all<{
    id: string;
    tenant_id: string;
    created_at: string;
  }>();

  for (const intent of unresolved.results) {
    try {
      await withBillingLock(env, intent.tenant_id, async () => {
        const list = await stripeRequest<{ data?: StripeCheckoutSession[] }>(
          env,
          '/checkout/sessions',
          { limit: 100 },
          'GET',
        );
        const match = list.data?.find(
          (item) =>
            item.metadata?.checkout_intent === intent.id &&
            item.metadata?.tenant_id === intent.tenant_id,
        );
        await env.DB.prepare(
          "UPDATE checkout_intents SET transaction_id=?2,status=?3 WHERE id=?1 AND status='pending' AND transaction_id IS NULL",
        )
          .bind(
            intent.id,
            match?.id ?? null,
            match && match.status !== 'expired' ? 'pending' : 'failed',
          )
          .run();
      });
    } catch {
      console.warn('[CHECKOUT_INTENT_PENDING]', JSON.stringify({ intentId: intent.id }));
    }
  }

  const { results } = await env.DB.prepare(
    "SELECT * FROM plan_changes WHERE status='prepared' ORDER BY created_at LIMIT 5",
  ).all<PlanChange>();
  for (const change of results) {
    try {
      await withBillingLock(env, change.tenant_id, async () => {
        const tenant = await getTenantById(env.DB, change.tenant_id);
        if (tenant) await applyPlanChange(env, change, tenant);
      });
    } catch {
      if (Date.parse(change.effective_at) <= Date.now()) {
        await env.DB.batch([
          env.DB.prepare(
            "UPDATE plan_changes SET status='failed' WHERE id=?1 AND status='prepared'",
          ).bind(change.id),
          env.DB.prepare(
            "UPDATE plan_offer_migrations SET status='review' WHERE tenant_id=?1 AND status='accepted' AND target_offer_id=?2",
          ).bind(change.tenant_id, change.offer_id ?? null),
          env.DB.prepare(
            "INSERT OR IGNORE INTO billing_reviews(id,tenant_id,reason) VALUES (?1,?2,'plan_change_unconfirmed')",
          ).bind(change.id, change.tenant_id),
        ]);
      } else {
        console.warn('[PLAN_CHANGE_PENDING]', JSON.stringify({ changeId: change.id }));
      }
    }
  }

  const canceledChanges = await env.DB.prepare(`SELECT t.id FROM tenants t JOIN plan_changes c
    ON c.tenant_id=t.id AND c.subscription_id=t.stripe_subscription_id
    WHERE t.billing_status='active' AND t.renewal_canceled_at IS NOT NULL AND julianday(t.subscription_ends_at)>julianday('now')
      AND c.status IN ('prepared','applied') AND c.plan_tier IN ('pro','ultra') LIMIT 5`).all<{
    id: string;
  }>();
  for (const { id } of canceledChanges.results) {
    try {
      await withBillingLock(env, id, async () => {
        const tenant = await getTenantById(env.DB, id);
        const change = tenant && (await openChange(env, id));
        if (!tenant?.renewal_canceled_at || !change || !isPaidPlan(change.plan_tier)) return;
        await finishRenewalCancellation(env, tenant, await ownedSubscription(env, tenant));
      });
    } catch {
      console.warn('[PLAN_CANCELLATION_PENDING]', JSON.stringify({ tenantId: id }));
    }
  }

  const undos = await env.DB.prepare(
    "SELECT * FROM plan_changes WHERE status='applied' AND undo_requested=1 LIMIT 5",
  ).all<PlanChange>();
  for (const change of undos.results) {
    try {
      await withBillingLock(env, change.tenant_id, async () => {
        const tenant = await getTenantById(env.DB, change.tenant_id);
        if (tenant && (await openChange(env, tenant.id))?.id === change.id)
          await undoChange(env, tenant, change);
      });
    } catch {
      if (Date.parse(change.effective_at) <= Date.now() + 1800000) {
        await env.DB.prepare(
          "INSERT OR IGNORE INTO billing_reviews(id,tenant_id,reason) VALUES (?1,?2,'plan_change_undo')",
        )
          .bind(change.id, change.tenant_id)
          .run();
      }
    }
  }

  const tenants =
    await env.DB.prepare(`SELECT * FROM tenants WHERE auto_renew=0 AND billing_status='active' AND renewal_canceled_at IS NULL
    AND stripe_subscription_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM plan_changes c WHERE c.tenant_id=tenants.id AND c.status IN ('prepared','applied')) LIMIT 5`).all<Tenant>();
  for (const tenant of tenants.results) {
    try {
      await withBillingLock(env, tenant.id, async () => {
        const current = await getTenantById(env.DB, tenant.id);
        if (
          !current ||
          current.auto_renew !== 0 ||
          current.renewal_canceled_at ||
          (await openChange(env, tenant.id))
        )
          return;
        const sub = await ownedSubscription(env, current);
        if (sub.status !== 'active') return;
        if (!sub.cancel_at_period_end) {
          await stripeRequest(
            env,
            `/subscriptions/${encodeURIComponent(sub.id)}`,
            { cancel_at_period_end: true },
            'POST',
          );
        }
        await env.DB.prepare(
          'UPDATE tenants SET renewal_canceled_at=?2 WHERE id=?1 AND auto_renew=0',
        )
          .bind(tenant.id, current.subscription_ends_at)
          .run();
      });
    } catch {
      console.warn('[PLAN_RENEWAL_PENDING]', JSON.stringify({ tenantId: tenant.id }));
    }
  }
}
