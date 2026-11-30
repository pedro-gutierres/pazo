import type { Env, Tenant } from '../shared/types';
import {
  type PlanOffer,
  publishedOffers,
  offerPriceId,
  getOffer,
  activeOffer,
  planUsage,
  isPaidPlan,
  effectivePlan,
  PLANS,
} from './plans';
import {
  stripeCheckoutAvailable,
  stripeEnvironment,
  withBillingLock,
  StripeApiError,
} from './stripe-client';
import { jsonResponse } from '../shared/http';
import { openChange, undoChange, changeRenewal } from './plan-changes';
import { migrationSummary, acceptMigration, previewMigration } from './offer-migrations';
import {
  openStripePortal,
  confirmCheckout,
  startPaymentMethodSetup,
  confirmPaymentMethod,
  previewOrStartCheckout,
} from './stripe-sessions';
import { getTenantById } from '../db';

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

function canSelectFree(tenant: Tenant) {
  const hasPaidPeriod = Date.parse(tenant.subscription_ends_at || '') > Date.now();
  return !hasPaidPeriod && (!tenant.stripe_subscription_id || tenant.billing_status === 'canceled');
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
    return jsonResponse({ error: 'Não foi possível ler os dados enviados.' }, 400);
  }
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return jsonResponse({ error: 'Dados inválidos.' }, 400);
  }
  const body = rawBody as Record<string, unknown>;

  if (path === '/api/billing/portal') return openStripePortal(env, tenant, url);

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

      if (path === '/api/billing/confirm') return await confirmCheckout(env, tenant, body);

      if (path === '/api/billing/payment-method')
        return await startPaymentMethodSetup(env, tenant, userId);

      if (path === '/api/billing/payment-method/confirm')
        return await confirmPaymentMethod(env, tenant, body);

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
      if (path === '/api/billing/renewal') return await changeRenewal(env, tenant, body, userId);

      if (!['/api/billing/checkout', '/api/billing/preview'].includes(path))
        return jsonResponse({ error: 'Rota não encontrada.' }, 404);
      return await previewOrStartCheckout(env, tenant, body, url, userId);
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
export { checkedPrice, preview } from './plan-preview';
export { applyPlanChange, saveChange } from './plan-changes';
export { reconcilePlanChanges } from './plan-reconciliation';
