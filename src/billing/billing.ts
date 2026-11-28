import type { Env, Tenant } from '../shared/types';
import { getTenantById } from '../db';
import { jsonResponse } from '../shared/http';

export { billingEnabled, handleBilling } from './plan-billing';
import { reconcilePlanChanges } from './plan-billing';
import {
  invoiceLinePriceId,
  invoiceLineQuantity,
  invoiceSubscriptionId,
  stripeEntitlementsEnabled,
  stripeEnvironment,
  stripeId,
  stripeRequest,
  subscriptionItem,
  subscriptionPeriod,
  unixToIso,
  withBillingLock,
  type StripeCharge,
  type StripeCheckoutSession,
  type StripeInvoice,
  type StripeInvoiceLine,
  type StripeSubscription,
  type StripeWebhookEvent,
  type StripeWebhookObject,
} from './stripe-client';
import { offerForPrice, storedTier } from './plans';
import { sendSubscriptionConfirmedEmail } from '../account/email';

const riskEvents = new Set([
  'charge.refunded',
  'charge.dispute.created',
  'charge.dispute.updated',
  'charge.dispute.closed',
  'radar.early_fraud_warning.created',
]);

async function review(env: Env, tenantId: string, id: string, reason: string) {
  await env.DB.prepare(
    'INSERT OR IGNORE INTO billing_reviews(id,tenant_id,reason) VALUES (?1,?2,?3)',
  )
    .bind(id, tenantId, reason)
    .run();
}

function refreshRevocation(env: Env, transactionId: string) {
  return env.DB.prepare(`UPDATE tenants SET paid_access_revoked=EXISTS(
    SELECT 1 FROM billing_adjustments a WHERE a.transaction_id=?1 AND a.status='approved'
    AND ((a.action='refund' AND a.kind='full') OR (a.action='chargeback' AND NOT EXISTS(
      SELECT 1 FROM billing_adjustments r WHERE r.transaction_id=a.transaction_id AND r.action='chargeback_reverse'
        AND r.status='approved' AND r.occurred_at>=a.occurred_at)))
  ) WHERE paid_transaction_id=?1`).bind(transactionId);
}

function refreshUserRevocation(env: Env, transactionId: string) {
  return env.DB.prepare(`UPDATE users SET paid_access_revoked=EXISTS(
    SELECT 1 FROM billing_adjustments a WHERE a.transaction_id=?1 AND a.status='approved'
    AND ((a.action='refund' AND a.kind='full') OR (a.action='chargeback' AND NOT EXISTS(
      SELECT 1 FROM billing_adjustments r WHERE r.transaction_id=a.transaction_id AND r.action='chargeback_reverse'
        AND r.status='approved' AND r.occurred_at>=a.occurred_at)))
  ) WHERE paid_transaction_id=?1`).bind(transactionId);
}

type StripeSignatureResult =
  | { valid: true }
  | {
      valid: false;
      reason:
        | 'missing_header'
        | 'malformed_header'
        | 'timestamp_outside_tolerance'
        | 'hmac_mismatch';
      ageSeconds?: number;
    };

export async function inspectStripeSignature(
  raw: string,
  header: string | null,
  secret: string,
  now = Date.now(),
  toleranceSeconds = 300,
): Promise<StripeSignatureResult> {
  if (!header) return { valid: false, reason: 'missing_header' };
  const parts = header.split(',').map((v) => v.trim());
  const timestamps = parts.filter((v) => v.startsWith('t='));
  const timestamp = timestamps[0]?.slice(2);
  const signatures = parts.filter((v) => /^v1=[a-f0-9]{64}$/.test(v)).map((v) => v.slice(3));
  if (
    timestamps.length !== 1 ||
    !timestamp ||
    !/^\d+$/.test(timestamp) ||
    !Number.isSafeInteger(Number(timestamp)) ||
    !Number.isFinite(now) ||
    !signatures.length
  ) {
    return { valid: false, reason: 'malformed_header' };
  }
  const ageSeconds = now / 1000 - Number(timestamp);
  if (Math.abs(ageSeconds) > toleranceSeconds) {
    return {
      valid: false,
      reason: 'timestamp_outside_tolerance',
      ageSeconds: Math.round(ageSeconds * 1000) / 1000,
    };
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const signedPayload = new TextEncoder().encode(`${timestamp}.${raw}`);
  for (const signature of signatures) {
    const bytes = Uint8Array.from(signature.match(/../g)!, (value) => parseInt(value, 16));
    if (await crypto.subtle.verify('HMAC', key, bytes, signedPayload)) return { valid: true };
  }
  return { valid: false, reason: 'hmac_mismatch' };
}

export async function verifyStripeSignature(
  raw: string,
  header: string | null,
  secret: string,
  now = Date.now(),
  toleranceSeconds = 300,
) {
  return (await inspectStripeSignature(raw, header, secret, now, toleranceSeconds)).valid;
}

interface CheckoutIntentRow {
  id: string;
  tenant_id: string;
  user_id?: number | null;
  transaction_id?: string | null;
  plan_tier?: string | null;
  billing_cycle?: 'monthly' | 'yearly' | null;
  auto_renew?: number | null;
  offer_id?: string | null;
  price_id?: string | null;
  expected_amount?: number | null;
}

function eventMetadata(
  obj: StripeWebhookObject | null | undefined,
): Record<string, string | undefined> {
  return {
    ...(obj?.parent?.subscription_details?.metadata || {}),
    ...(obj?.subscription_details?.metadata || {}),
    ...(obj?.metadata || {}),
  };
}

function mapStripeSubscriptionStatus(
  status: unknown,
): 'active' | 'past_due' | 'paused' | 'canceled' | 'incomplete' | null {
  switch (status) {
    case 'active':
    case 'trialing':
      return 'active';
    case 'past_due':
      return 'past_due';
    case 'paused':
      return 'paused';
    case 'canceled':
    case 'unpaid':
    case 'incomplete_expired':
      return 'canceled';
    case 'incomplete':
      return 'incomplete';
    default:
      return null;
  }
}

async function resolveAdjustmentTransactionId(
  env: Env,
  obj: StripeWebhookObject | null | undefined,
): Promise<string | null> {
  const invoiceId = stripeId(obj?.invoice);
  if (invoiceId) return invoiceId;
  const paymentIntentId = stripeId(obj?.payment_intent);
  const chargeId =
    stripeId(obj?.charge) ||
    (typeof obj?.id === 'string' && obj.id.startsWith('ch_') ? obj.id : null);
  const byKnown = await env.DB.prepare(
    'SELECT transaction_id FROM billing_payments WHERE transaction_id IN (?1,?2,?3) OR (payment_intent_id IS NOT NULL AND payment_intent_id=?2) LIMIT 1',
  )
    .bind(invoiceId ?? '', paymentIntentId ?? '', chargeId ?? '')
    .first<string>('transaction_id');
  if (byKnown) return byKnown;
  if (chargeId && env.STRIPE_SECRET_KEY) {
    try {
      const charge = await stripeRequest<StripeCharge>(
        env,
        `/charges/${encodeURIComponent(chargeId)}`,
        undefined,
        'GET',
        { timeoutMs: 1500 },
      );
      const resolvedInvoice = stripeId(charge?.invoice);
      if (resolvedInvoice) return resolvedInvoice;
    } catch {
      /* Fallback below if Stripe lookup fails. */
    }
  }
  return paymentIntentId || chargeId;
}

async function processRiskEvent(env: Env, event: StripeWebhookEvent) {
  const obj: StripeWebhookObject = event.data?.object || {};
  const occurredIso = new Date(
    (Number(event.created) || Math.floor(Date.now() / 1000)) * 1000,
  ).toISOString();
  const tenantId = event.tenant_id as string;

  if (event.type === 'radar.early_fraud_warning.created') {
    await review(env, tenantId, obj.id || event.id, 'early_fraud_warning');
    return jsonResponse({ received: true });
  }

  const transactionId = await resolveAdjustmentTransactionId(env, obj);
  if (!transactionId) return jsonResponse({ error: 'Transação não identificada.' }, 503);

  if (event.type === 'charge.refunded') {
    const amount = Number(obj.amount ?? 0);
    const refunded = Number(obj.amount_refunded ?? 0);
    if (!Number.isFinite(refunded) || refunded <= 0) return jsonResponse({ received: true });
    const full = amount > 0 && refunded >= amount;
    const latestRefundId = obj.refunds?.data?.[0]?.id;
    const adjustmentId =
      typeof latestRefundId === 'string' && latestRefundId
        ? latestRefundId
        : `${obj.id}:refund:${refunded}`;
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO billing_adjustments(id,transaction_id,action,kind,status,occurred_at)
        VALUES (?1,?2,'refund',?3,'approved',?4) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,status=excluded.status,occurred_at=excluded.occurred_at
        WHERE billing_adjustments.occurred_at<=excluded.occurred_at`).bind(
        adjustmentId,
        transactionId,
        full ? 'full' : 'partial',
        occurredIso,
      ),
      refreshRevocation(env, transactionId),
      refreshUserRevocation(env, transactionId),
    ]);
    if (!full) await review(env, tenantId, adjustmentId, 'partial_refund');
    return jsonResponse({ received: true });
  }

  // charge.dispute.created / updated / closed
  const status = String(obj.status || '');
  const action =
    status === 'won'
      ? 'chargeback_reverse'
      : [
            'needs_response',
            'under_review',
            'warning_needs_response',
            'warning_under_review',
            'lost',
          ].includes(status)
        ? 'chargeback'
        : null;
  if (!action || typeof obj.id !== 'string') return jsonResponse({ received: true });

  await env.DB.batch([
    env.DB.prepare(`INSERT INTO billing_adjustments(id,transaction_id,action,kind,status,occurred_at)
      VALUES (?1,?2,?3,'full','approved',?4) ON CONFLICT(id) DO UPDATE SET action=excluded.action,status=excluded.status,occurred_at=excluded.occurred_at
      WHERE billing_adjustments.occurred_at<excluded.occurred_at`).bind(
      obj.id,
      transactionId,
      action,
      occurredIso,
    ),
    refreshRevocation(env, transactionId),
    refreshUserRevocation(env, transactionId),
  ]);
  return jsonResponse({ received: true });
}

export async function stripeWebhook(request: Request, env: Env, ctx?: ExecutionContext) {
  if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
  if (!env.STRIPE_WEBHOOK_SECRET) return jsonResponse({ error: 'Webhook não configurado.' }, 503);
  const raw = await request.text();
  if (raw.length > 1000000) return jsonResponse({ error: 'Evento muito grande.' }, 413);
  const verification = await inspectStripeSignature(
    raw,
    request.headers.get('Stripe-Signature'),
    env.STRIPE_WEBHOOK_SECRET,
  );
  if (!verification.valid) {
    console.warn('[STRIPE_SIGNATURE_REJECTED]', JSON.stringify(verification));
    return jsonResponse({ error: 'Assinatura inválida.' }, 401);
  }
  if (!stripeEntitlementsEnabled(env)) {
    return jsonResponse({ received: true, sandbox_access_disabled: true });
  }
  let rawEvent: unknown;
  try {
    rawEvent = JSON.parse(raw);
  } catch {
    return jsonResponse({ error: 'JSON inválido.' }, 400);
  }
  if (!rawEvent || typeof rawEvent !== 'object')
    return jsonResponse({ error: 'Evento inválido.' }, 400);
  const event = rawEvent as Partial<StripeWebhookEvent>;

  const type = typeof event.type === 'string' ? event.type : '';
  const obj = event.data?.object;
  if (
    typeof event.id !== 'string' ||
    !event.id ||
    event.id.length > 200 ||
    typeof event.created !== 'number' ||
    !Number.isFinite(event.created) ||
    !obj ||
    typeof obj !== 'object'
  ) {
    return jsonResponse({ error: 'Evento inválido.' }, 400);
  }

  const isCheckout =
    type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded';
  const isInvoice = type === 'invoice.paid' || type === 'invoice.payment_failed';
  const isSubscription =
    type === 'customer.subscription.created' ||
    type === 'customer.subscription.updated' ||
    type === 'customer.subscription.deleted';
  const isRisk = riskEvents.has(type);

  if (!isCheckout && !isInvoice && !isSubscription && !isRisk) {
    return jsonResponse({ received: true });
  }

  try {
    let resolved: { tenant_id: string; user_id?: number | null } | null = null;
    if (isRisk) {
      const invId = stripeId(obj.invoice);
      const piId = stripeId(obj.payment_intent);
      const chId =
        stripeId(obj.charge) ||
        (typeof obj.id === 'string' && obj.id.startsWith('ch_') ? obj.id : null);
      const custId = stripeId(obj.customer);
      resolved = await env.DB.prepare(`SELECT tenant_id, user_id FROM billing_payments
        WHERE transaction_id IN (?1,?2,?3) OR (payment_intent_id IS NOT NULL AND payment_intent_id=?2)
        UNION SELECT id AS tenant_id, owner_user_id AS user_id FROM tenants WHERE stripe_customer_id=?4
        LIMIT 1`)
        .bind(invId ?? '', piId ?? '', chId ?? '', custId ?? '')
        .first<{ tenant_id: string; user_id?: number | null }>();
      if (!resolved) return jsonResponse({ error: 'Aguardando vínculo da transação.' }, 503);
    } else {
      const meta = eventMetadata(obj);
      const subId = isSubscription
        ? obj.id
        : isInvoice
          ? invoiceSubscriptionId(obj)
          : stripeId(obj.subscription);
      const custId = stripeId(obj.customer);
      if (typeof meta.checkout_intent === 'string' && meta.checkout_intent) {
        const intent = await env.DB.prepare(
          'SELECT tenant_id, user_id FROM checkout_intents WHERE id=?1',
        )
          .bind(meta.checkout_intent)
          .first<{ tenant_id: string; user_id?: number | null }>();
        if (!intent || intent.tenant_id !== meta.tenant_id) {
          return jsonResponse({ error: 'Contratação não reconhecida.' }, 409);
        }
        resolved = intent;
      } else if (subId && custId) {
        const row = await env.DB.prepare(
          'SELECT id AS tenant_id, owner_user_id AS user_id FROM tenants WHERE stripe_subscription_id=?1 AND stripe_customer_id=?2 LIMIT 1',
        )
          .bind(subId, custId)
          .first<{ tenant_id: string; user_id?: number | null }>();
        if (!row || (meta.tenant_id && row.tenant_id !== meta.tenant_id)) {
          return jsonResponse({ error: 'Contratação não reconhecida.' }, 409);
        }
        resolved = row;
      } else if (isCheckout && typeof obj.id === 'string') {
        const bySession = await env.DB.prepare(
          'SELECT tenant_id, user_id FROM checkout_intents WHERE transaction_id=?1 LIMIT 1',
        )
          .bind(obj.id)
          .first<{ tenant_id: string; user_id?: number | null }>();
        if (!bySession || (meta.tenant_id && bySession.tenant_id !== meta.tenant_id)) {
          return jsonResponse({ error: 'Contratação não reconhecida.' }, 409);
        }
        resolved = bySession;
      } else {
        return jsonResponse({ error: 'Contratação não reconhecida.' }, 409);
      }
    }

    const snapshot = {
      id: event.id,
      type,
      created: event.created,
      tenant_id: resolved.tenant_id,
      user_id: resolved.user_id ?? null,
      data: { object: obj },
    };

    await env.DB.prepare(`INSERT INTO stripe_webhook_inbox(event_id,tenant_id,environment,payload_json)
      VALUES (?1,?2,?3,?4) ON CONFLICT(event_id) DO UPDATE SET status='pending',next_attempt_at=0,last_error_code=NULL
      WHERE stripe_webhook_inbox.status='rejected'`)
      .bind(event.id, resolved.tenant_id, stripeEnvironment(env), JSON.stringify(snapshot))
      .run();

    ctx?.waitUntil(
      processStripeInbox(env, Date.now(), event.id).catch(() => {
        console.error('[STRIPE_BACKGROUND_FAILED]', JSON.stringify({ eventId: event.id }));
      }),
    );
    return jsonResponse({ received: true, queued: true });
  } catch {
    console.error(
      '[STRIPE_RECEIPT_FAILED]',
      JSON.stringify({ eventId: event.id, reason: 'storage_unavailable' }),
    );
    return jsonResponse({ error: 'Não foi possível registrar o evento. Tente novamente.' }, 503);
  }
}

export async function processStripeEvent(rawEvent: unknown, env: Env) {
  if (!rawEvent || typeof rawEvent !== 'object') {
    return jsonResponse({ error: 'Evento inválido.' }, 400);
  }
  const event = rawEvent as Partial<StripeWebhookEvent>;
  if (typeof event.type === 'string' && riskEvents.has(event.type)) {
    return processRiskEvent(env, event as StripeWebhookEvent);
  }

  const type = String(event.type || '');
  const isCheckout =
    type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded';
  const isInvoice = type === 'invoice.paid' || type === 'invoice.payment_failed';
  const isSubscription =
    type === 'customer.subscription.created' ||
    type === 'customer.subscription.updated' ||
    type === 'customer.subscription.deleted';
  if (!isCheckout && !isInvoice && !isSubscription) return jsonResponse({ received: true });

  const obj = event.data?.object;
  if (
    typeof event.id !== 'string' ||
    typeof event.created !== 'number' ||
    !Number.isFinite(event.created) ||
    !obj
  ) {
    return jsonResponse({ error: 'Evento inválido.' }, 400);
  }

  const objMeta = eventMetadata(obj);
  const rawSubId = isSubscription
    ? obj.id
    : isInvoice
      ? invoiceSubscriptionId(obj)
      : stripeId(obj.subscription);
  if (isCheckout && obj.payment_status === 'unpaid') {
    // Async payment methods (e.g. boleto) arrive completed before async_payment_succeeded.
    return jsonResponse({ received: true });
  }
  if (!rawSubId || !String(rawSubId).startsWith('sub_')) {
    return jsonResponse({ error: 'Pagamento sem assinatura reconhecida.' }, 409);
  }

  // Load or resolve checkout intent / tenant.
  const intentId = typeof objMeta.checkout_intent === 'string' ? objMeta.checkout_intent : null;
  let intent = intentId
    ? await env.DB.prepare('SELECT * FROM checkout_intents WHERE id=?1')
        .bind(intentId)
        .first<CheckoutIntentRow>()
    : null;
  if (!intent && isCheckout && typeof obj.id === 'string') {
    intent = await env.DB.prepare('SELECT * FROM checkout_intents WHERE transaction_id=?1')
      .bind(obj.id)
      .first<CheckoutIntentRow>();
  }

  let tenant: Tenant | null = null;
  if (intent) {
    if (objMeta.tenant_id && intent.tenant_id !== objMeta.tenant_id) {
      return jsonResponse({ error: 'Contratação não reconhecida.' }, 409);
    }
    tenant = await getTenantById(env.DB, intent.tenant_id);
  } else {
    const custId = stripeId(obj.customer);
    const tenantRow = await env.DB.prepare(
      'SELECT id FROM tenants WHERE stripe_subscription_id=?1 AND stripe_customer_id=?2 LIMIT 1',
    )
      .bind(rawSubId, custId ?? '')
      .first<{ id: string }>();
    if (tenantRow) {
      if (objMeta.tenant_id && tenantRow.id !== objMeta.tenant_id) {
        return jsonResponse({ error: 'Contratação não reconhecida.' }, 409);
      }
      tenant = await getTenantById(env.DB, tenantRow.id);
      if (tenant) {
        intent = await env.DB.prepare(
          'SELECT * FROM checkout_intents WHERE tenant_id=?1 ORDER BY created_at DESC LIMIT 1',
        )
          .bind(tenant.id)
          .first<CheckoutIntentRow>();
      }
    }
  }
  if (!tenant) return jsonResponse({ error: 'Vínculo de assinatura inválido.' }, 409);

  const duplicate = await env.DB.prepare('SELECT event_id FROM billing_events WHERE event_id=?1')
    .bind(event.id)
    .first();
  if (duplicate) return jsonResponse({ received: true });

  // Always verify Subscription against Stripe API for checkout/invoice events.
  let sub: StripeSubscription = obj as StripeSubscription;
  if (!isSubscription) {
    if (!env.STRIPE_SECRET_KEY)
      return jsonResponse({ error: 'Conferência de pagamento indisponível.' }, 503);
    try {
      sub = await stripeRequest<StripeSubscription>(
        env,
        `/subscriptions/${encodeURIComponent(rawSubId)}`,
        undefined,
        'GET',
        { timeoutMs: 1500 },
      );
    } catch {
      return jsonResponse(
        { error: 'Não foi possível conferir a assinatura. A notificação deve ser reenviada.' },
        502,
      );
    }
  }

  const subCustomerId = stripeId(sub.customer);
  if (!sub?.id?.startsWith('sub_') || !subCustomerId?.startsWith('cus_')) {
    return jsonResponse({ error: 'Vínculo de assinatura inválido.' }, 409);
  }
  if (sub.metadata?.tenant_id && sub.metadata.tenant_id !== tenant.id) {
    return jsonResponse({ error: 'Vínculo de assinatura inválido.' }, 409);
  }
  if (intent && sub.metadata?.checkout_intent && sub.metadata.checkout_intent !== intent.id) {
    return jsonResponse({ error: 'Vínculo de assinatura inválido.' }, 409);
  }
  if (!intent && sub.metadata?.checkout_intent) {
    intent = await env.DB.prepare('SELECT * FROM checkout_intents WHERE id=?1')
      .bind(sub.metadata.checkout_intent)
      .first<CheckoutIntentRow>();
    if (!intent || intent.tenant_id !== tenant.id)
      return jsonResponse({ error: 'Contratação não reconhecida.' }, 409);
  }

  if (
    tenant.stripe_subscription_id &&
    tenant.stripe_subscription_id !== sub.id &&
    tenant.billing_status !== 'canceled'
  ) {
    if (isCheckout || type === 'invoice.paid')
      await review(env, tenant.id, obj.id || sub.id, 'duplicate_subscription');
    return jsonResponse({ error: 'Vínculo de assinatura inválido.' }, 409);
  }

  const subItem = subscriptionItem(sub);
  const knownPriceId = stripeId(subItem?.price);
  const selectedPrice =
    subItem && (subItem.quantity ?? 1) === 1 && knownPriceId
      ? await offerForPrice(env, knownPriceId)
      : null;
  if (!selectedPrice) {
    if (isCheckout || type === 'invoice.paid')
      await review(env, tenant.id, obj.id || sub.id, 'unknown_price');
    return jsonResponse({ error: 'Preço não reconhecido.' }, 409);
  }

  if (
    tenant.stripe_subscription_id !== sub.id &&
    intent?.plan_tier &&
    ((intent.offer_id
      ? selectedPrice.id !== intent.offer_id
      : storedTier(selectedPrice.plan_id) !== intent.plan_tier) ||
      selectedPrice.cycle !== intent.billing_cycle)
  ) {
    return jsonResponse({ error: 'Preço divergente do checkout.' }, 409);
  }

  const mappedStatus = mapStripeSubscriptionStatus(sub.status);
  if (!mappedStatus) return jsonResponse({ error: 'Condição de assinatura não reconhecida.' }, 400);

  let paidEnd: string | null = null;
  let paidStart: string | null = null;
  let paidPlan: Awaited<ReturnType<typeof offerForPrice>> = null;
  let paidPriceId: string | null = null;
  let transactionId: string | null = null;
  let paidAmount: number | null = null;
  let invoice: StripeInvoice | null = null;

  const targetInvoiceId = isInvoice ? obj.id : isCheckout ? stripeId(obj.invoice) : null;
  const shouldVerifyPaidInvoice =
    mappedStatus === 'active' || type === 'invoice.paid' || isCheckout;

  if (shouldVerifyPaidInvoice) {
    if (!env.STRIPE_SECRET_KEY)
      return jsonResponse({ error: 'Conferência de pagamento indisponível.' }, 503);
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
        const sessionMatchesIntent =
          !isCheckout || !intent?.transaction_id || obj.id === intent.transaction_id;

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
          const scheduled = await env.DB.prepare(`SELECT price_id,expected_amount FROM plan_changes
            WHERE subscription_id=?1 AND status IN ('prepared','applied','completed') AND ABS(julianday(effective_at)-julianday(?2))*86400<=120
            ORDER BY created_at DESC LIMIT 1`)
            .bind(sub.id, startIso)
            .first<{ price_id: string; expected_amount: number | null }>();
          const expectedPrice = initial
            ? intent?.price_id
            : scheduled?.price_id || tenant.plan_price_id;
          const maximum = initial
            ? intent?.expected_amount
            : (scheduled?.expected_amount ?? receiptPlan[receiptPlan.cycle]);
          const amount = invoice.amount_paid != null ? Number(invoice.amount_paid) : null;
          const currency =
            typeof invoice.currency === 'string' ? invoice.currency.toLowerCase() : '';
          const original =
            await env.DB.prepare(`SELECT transaction_id FROM billing_payments WHERE subscription_id=?1
            AND starts_at<?3 AND ends_at>?2 ORDER BY starts_at DESC LIMIT 1`)
              .bind(sub.id, startIso, endIso)
              .first<string>('transaction_id');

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
            if (type === 'invoice.paid' || isCheckout)
              return jsonResponse({ received: true, review: true });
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
      return jsonResponse(
        { error: 'Não foi possível conferir o pagamento. A notificação deve ser reenviada.' },
        502,
      );
    }
  }

  if ((type === 'invoice.paid' || isCheckout) && !paidEnd) {
    if (invoice?.status === 'paid' && invoice.billing_reason === 'subscription_update') {
      return jsonResponse({ received: true });
    }
    return jsonResponse(
      {
        error:
          'A confirmação ainda não está disponível na consulta de pagamentos. A notificação deve ser reenviada.',
      },
      502,
    );
  }

  // Never erase a previously paid period when a renewal fails or cancels.
  if (
    tenant.stripe_subscription_id === sub.id &&
    tenant.subscription_ends_at &&
    (!paidEnd || Date.parse(tenant.subscription_ends_at) > Date.parse(paidEnd))
  ) {
    paidEnd = tenant.subscription_ends_at;
    paidStart = tenant.subscription_starts_at || null;
    paidPriceId = tenant.plan_price_id || null;
    paidPlan = null;
    transactionId = null;
  }

  const active = paidEnd !== null && Date.parse(paidEnd) > Date.now();
  const pending = mappedStatus === 'active' && !active;
  const commercialStatus = active
    ? 'active'
    : pending && tenant.commercial_status !== 'active'
      ? tenant.commercial_status || 'free'
      : 'ended';
  const storedBillingStatus = mappedStatus === 'incomplete' ? 'past_due' : mappedStatus;

  const period = subscriptionPeriod(sub);
  const subEndIso = unixToIso(period.end);
  const cancelAtEnd = Boolean(sub.cancel_at_period_end);
  const renewalCanceledAt = cancelAtEnd ? subEndIso || paidEnd : null;
  const nextBilledAt = !cancelAtEnd && mappedStatus === 'active' ? subEndIso || paidEnd : null;
  const occurred = new Date(event.created * 1000).toISOString();
  const targetUserId =
    intent?.user_id || Number(sub.metadata?.user_id || 0) || tenant.owner_user_id;
  const cycle =
    paidPlan?.cycle || tenant.billing_cycle || intent?.billing_cycle || selectedPrice.cycle;
  const planStatusValue = active
    ? 'active'
    : pending
      ? tenant.plan_status || 'active'
      : storedBillingStatus === 'past_due'
        ? 'past_due'
        : 'canceled';

  try {
    await env.DB.batch([
      ...(transactionId && paidPlan
        ? [
            env.DB.prepare(`INSERT OR IGNORE INTO billing_payments(transaction_id,tenant_id,subscription_id,offer_id,price_id,starts_at,ends_at,amount,user_id,payment_intent_id)
          VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)`).bind(
              transactionId,
              tenant.id,
              sub.id,
              paidPlan.id,
              paidPriceId,
              paidStart,
              paidEnd,
              paidAmount,
              targetUserId ?? null,
              stripeId(invoice?.payment_intent),
            ),
          ]
        : []),
      ...(transactionId
        ? [
            env.DB.prepare(`UPDATE tenants SET paid_transaction_id=?2
          WHERE id=?1 AND stripe_subscription_id=?3 AND paid_transaction_id IS NULL
            AND julianday(subscription_ends_at)=julianday(?4) AND plan_price_id=?5`).bind(
              tenant.id,
              transactionId,
              sub.id,
              paidEnd,
              paidPriceId,
            ),
          ]
        : []),
      ...(transactionId && targetUserId
        ? [
            env.DB.prepare(`UPDATE users SET paid_transaction_id=?2
          WHERE id=?1 AND stripe_subscription_id=?3 AND paid_transaction_id IS NULL
            AND julianday(subscription_ends_at)=julianday(?4) AND plan_price_id=?5`).bind(
              targetUserId,
              transactionId,
              sub.id,
              paidEnd,
              paidPriceId,
            ),
          ]
        : []),
      env.DB.prepare(`UPDATE tenants SET stripe_customer_id=?4,stripe_subscription_id=?5,
        subscription_ends_at=?6,billing_cycle=?7,billing_status=?8,billing_event_at=?9,renewal_canceled_at=?10,
        plan_tier=COALESCE(?12,plan_tier),subscription_starts_at=COALESCE(?13,subscription_starts_at),plan_price_id=COALESCE(?15,plan_price_id),
        plan_offer_id=COALESCE(?16,plan_offer_id),paid_transaction_id=COALESCE(?17,paid_transaction_id),
        quota_anchor_at=COALESCE(quota_anchor_at,CASE WHEN ?17 IS NOT NULL THEN ?13 END),
        quota_bridge_at=COALESCE(quota_bridge_at,CASE WHEN ?17 IS NOT NULL AND quota_anchor_at IS NULL THEN ?13 END),
        billing_next_at=CASE WHEN billing_event_at IS NULL OR billing_event_at<=?9 THEN ?18 ELSE billing_next_at END,
        auto_renew=CASE WHEN ?10 IS NOT NULL OR ?8='canceled' THEN 0
          WHEN stripe_subscription_id IS NULL OR stripe_subscription_id!=?5 THEN ?14
          WHEN renewal_canceled_at IS NOT NULL AND ?8='active' AND ?10 IS NULL THEN 1 ELSE auto_renew END
        WHERE id=?1 AND (billing_event_at IS NULL OR billing_event_at<?9
          OR (billing_event_at=?9 AND stripe_subscription_id=?5 AND ?17 IS NOT NULL
            AND (subscription_ends_at IS NULL OR julianday(subscription_ends_at)<julianday(?6))))`).bind(
        tenant.id,
        null,
        null,
        subCustomerId,
        sub.id,
        paidEnd,
        cycle,
        storedBillingStatus,
        occurred,
        renewalCanceledAt,
        isCheckout || type === 'invoice.paid' ? 1 : 0,
        paidPlan ? storedTier(paidPlan.plan_id) : null,
        paidStart,
        intent?.auto_renew ?? 1,
        paidPriceId,
        paidPlan?.id ?? null,
        transactionId,
        nextBilledAt,
      ),
      ...(targetUserId
        ? [
            env.DB.prepare(`UPDATE users SET commercial_status=?2,plan_status=?3,stripe_customer_id=?4,stripe_subscription_id=?5,
          subscription_ends_at=?6,billing_cycle=?7,billing_status=?8,billing_event_at=?9,renewal_canceled_at=?10,
          plan_tier=COALESCE(?12,plan_tier),subscription_starts_at=COALESCE(?13,subscription_starts_at),plan_price_id=COALESCE(?15,plan_price_id),
          plan_offer_id=COALESCE(?16,plan_offer_id),paid_transaction_id=COALESCE(?17,paid_transaction_id),
          quota_anchor_at=COALESCE(quota_anchor_at,CASE WHEN ?17 IS NOT NULL THEN ?13 END),
          quota_bridge_at=COALESCE(quota_bridge_at,CASE WHEN ?17 IS NOT NULL AND quota_anchor_at IS NULL THEN ?13 END),
          billing_next_at=CASE WHEN billing_event_at IS NULL OR billing_event_at<=?9 THEN ?18 ELSE billing_next_at END,
          auto_renew=CASE WHEN ?10 IS NOT NULL OR ?8='canceled' THEN 0
            WHEN stripe_subscription_id IS NULL OR stripe_subscription_id!=?5 THEN ?14
            WHEN renewal_canceled_at IS NOT NULL AND ?8='active' AND ?10 IS NULL THEN 1 ELSE auto_renew END
          WHERE id=?1 AND (billing_event_at IS NULL OR billing_event_at<?9
            OR (billing_event_at=?9 AND stripe_subscription_id=?5 AND ?17 IS NOT NULL
              AND (subscription_ends_at IS NULL OR julianday(subscription_ends_at)<julianday(?6))))`).bind(
              targetUserId,
              commercialStatus,
              planStatusValue,
              subCustomerId,
              sub.id,
              paidEnd,
              cycle,
              storedBillingStatus,
              occurred,
              renewalCanceledAt,
              isCheckout || type === 'invoice.paid' ? 1 : 0,
              paidPlan ? storedTier(paidPlan.plan_id) : null,
              paidStart,
              intent?.auto_renew ?? 1,
              paidPriceId,
              paidPlan?.id ?? null,
              transactionId,
              nextBilledAt,
            ),
          ]
        : []),
      ...(transactionId
        ? [refreshRevocation(env, transactionId), refreshUserRevocation(env, transactionId)]
        : []),
      env.DB.prepare(
        'INSERT INTO billing_events(event_id,tenant_id,occurred_at,event_type) VALUES (?1,?2,?3,?4)',
      ).bind(event.id, tenant.id, occurred, type),
      ...(intent
        ? [
            env.DB.prepare(
              "UPDATE checkout_intents SET status='completed' WHERE id=?1 AND ?2 IS NOT NULL",
            ).bind(intent.id, transactionId),
          ]
        : []),
      env.DB.prepare(`UPDATE plan_changes SET status='completed' WHERE tenant_id=?1 AND status IN ('prepared','applied')
        AND plan_tier=?2 AND billing_cycle=?5 AND price_id=?6 AND subscription_id=?7 AND julianday(effective_at)<=julianday(?3)
        AND EXISTS(SELECT 1 FROM tenants WHERE id=?1 AND billing_event_at=?4 AND plan_tier=?2 AND subscription_starts_at=?3)`).bind(
        tenant.id,
        paidPlan ? storedTier(paidPlan.plan_id) : '',
        paidStart,
        occurred,
        paidPlan?.cycle || '',
        paidPriceId,
        sub.id,
      ),
      ...(targetUserId
        ? [
            env.DB.prepare(`UPDATE plan_changes SET status='completed' WHERE user_id=?1 AND status IN ('prepared','applied')
          AND plan_tier=?2 AND billing_cycle=?5 AND price_id=?6 AND subscription_id=?7 AND julianday(effective_at)<=julianday(?3)`).bind(
              targetUserId,
              paidPlan ? storedTier(paidPlan.plan_id) : '',
              paidStart,
              occurred,
              paidPlan?.cycle || '',
              paidPriceId,
              sub.id,
            ),
          ]
        : []),
      ...(paidPlan
        ? [
            env.DB.prepare(`UPDATE plan_offer_migrations SET status='completed'
          WHERE tenant_id=?1 AND subscription_id=?2 AND target_offer_id=?3 AND status='accepted'
            AND julianday(effective_at)<=julianday(?4) AND EXISTS(SELECT 1 FROM tenants WHERE id=?1 AND paid_transaction_id=?5)`).bind(
              tenant.id,
              sub.id,
              paidPlan.id,
              paidStart,
              transactionId,
            ),
          ]
        : []),
      env.DB.prepare(`UPDATE plan_changes SET status='completed' WHERE tenant_id=?1 AND plan_tier='free' AND status='applied'
        AND julianday(effective_at)<=julianday('now')`).bind(tenant.id),
      ...(targetUserId
        ? [
            env.DB.prepare(`UPDATE plan_changes SET status='completed' WHERE user_id=?1 AND plan_tier='free' AND status='applied'
          AND julianday(effective_at)<=julianday('now')`).bind(targetUserId),
          ]
        : []),
    ]);

    if (transactionId && paidPlan) {
      notifySubscriptionConfirmation(env, tenant.id, paidPlan.name, paidPlan.cycle, paidEnd).catch(
        (err) => {
          console.error('[SUBSCRIPTION_EMAIL_FAILED]', tenant.id, String(err));
        },
      );
    }
    return jsonResponse({ received: true });
  } catch (error) {
    if (
      String(error).includes('UNIQUE') &&
      (await env.DB.prepare('SELECT event_id FROM billing_events WHERE event_id=?1')
        .bind(event.id)
        .first())
    ) {
      return jsonResponse({ received: true });
    }
    console.error('[STRIPE_WEBHOOK]', String(error));
    return jsonResponse({ error: 'Falha ao registrar evento.' }, 500);
  }
}

export async function syncCheckoutSession(env: Env, tenant: Tenant, sessionId: string) {
  if (!sessionId.startsWith('cs_')) throw new Error('INVALID_SESSION');
  const session = await stripeRequest<StripeCheckoutSession>(
    env,
    `/checkout/sessions/${encodeURIComponent(sessionId)}`,
    { expand: ['subscription', 'invoice'] },
    'GET',
  );
  if (session.metadata?.tenant_id !== tenant.id) throw new Error('SESSION_NOT_OWNED');
  const invoiceId = stripeId(session.invoice);
  const subId = stripeId(session.subscription);
  if (session.payment_status === 'paid' && stripeEntitlementsEnabled(env) && subId) {
    const eventId = `confirm:${session.id}:${invoiceId || subId}`;
    const result = await processStripeEvent(
      {
        id: eventId,
        type: 'checkout.session.completed',
        created:
          typeof session.created === 'number' ? session.created : Math.floor(Date.now() / 1000),
        data: { object: { ...session, subscription: subId, invoice: invoiceId } },
      },
      env,
    );
    if (!result.ok) throw new Error('CONFIRMATION_PENDING');
  }
  return {
    confirmed: session.payment_status === 'paid',
    status: String(session.status || ''),
    payment_status: String(session.payment_status || ''),
  };
}

export async function processStripeInbox(
  env: Env,
  now = Date.now(),
  eventId: string | null = null,
) {
  if (!stripeEntitlementsEnabled(env)) return { processed: 0 };
  const environment = stripeEnvironment(env);
  const { results } =
    await env.DB.prepare(`SELECT event_id FROM stripe_webhook_inbox WHERE environment=?1 AND (?3 IS NULL OR event_id=?3) AND
    ((status='pending' AND next_attempt_at<=?2) OR (status='processing' AND lease_until<=?2))
    ORDER BY received_at,event_id LIMIT 5`)
      .bind(environment, now, eventId)
      .all<{ event_id: string }>();

  let processed = 0;
  for (const item of results || []) {
    const lease = crypto.randomUUID();
    const claimed =
      await env.DB.prepare(`UPDATE stripe_webhook_inbox SET status='processing',attempts=attempts+1,lease_until=?3,lease_token=?4
      WHERE event_id=?1 AND environment=?5 AND ((status='pending' AND next_attempt_at<=?2) OR (status='processing' AND lease_until<=?2))`)
        .bind(item.event_id, now, now + 120000, lease, environment)
        .run();
    if (!claimed.meta.changes) continue;

    const job = await env.DB.prepare(
      'SELECT payload_json,attempts,tenant_id FROM stripe_webhook_inbox WHERE event_id=?1 AND lease_token=?2',
    )
      .bind(item.event_id, lease)
      .first<{ payload_json: string; attempts: number; tenant_id: string }>();
    if (!job) continue;

    let status = 500;
    try {
      status = await withBillingLock(
        env,
        job.tenant_id,
        async () => (await processStripeEvent(JSON.parse(job.payload_json), env)).status,
      );
    } catch {
      /* Lease recovery handles worker termination. */
    }

    const complete = status >= 200 && status < 300;
    const rejected = status === 400 || status === 409;
    const state = complete ? 'completed' : rejected ? 'rejected' : 'pending';
    const error = complete ? null : 'PROCESSING_HTTP_' + status;
    await env.DB.prepare(`UPDATE stripe_webhook_inbox SET status=?3,last_error_code=?4,next_attempt_at=?5,lease_token=NULL,lease_until=0,
      completed_at=CASE WHEN ?3='completed' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE NULL END
      WHERE event_id=?1 AND lease_token=?2`)
      .bind(
        item.event_id,
        lease,
        state,
        error,
        now + Math.min(60 * 2 ** Math.min(job.attempts - 1, 6), 3600) * 1000,
      )
      .run();

    console[complete ? 'log' : rejected ? 'error' : 'warn'](
      '[STRIPE_PROCESSING]',
      JSON.stringify({ eventId: item.event_id, status: state, attempt: job.attempts, error }),
    );
    processed++;
  }
  if (!eventId) {
    await reconcileRenewals(env, now);
    await reconcilePlanChanges(env);
  }
  return { processed };
}

async function reconcileRenewals(env: Env, now: number) {
  if (!env.STRIPE_SECRET_KEY) return;
  const { results } = await env.DB.prepare(`SELECT id,stripe_subscription_id FROM tenants
    WHERE stripe_subscription_id IS NOT NULL AND subscription_ends_at IS NOT NULL
      AND billing_recheck_at<=?1 AND billing_status IN ('active','past_due')
      AND (paid_transaction_id IS NULL OR julianday(subscription_ends_at)<=julianday(?2))
    ORDER BY billing_recheck_at LIMIT 5`)
    .bind(now, new Date(now).toISOString())
    .all<{ id: string; stripe_subscription_id: string }>();

  for (const row of results) {
    const claimed = await env.DB.prepare(
      'UPDATE tenants SET billing_recheck_at=?2 WHERE id=?1 AND billing_recheck_at<=?3',
    )
      .bind(row.id, now + 15 * 60000, now)
      .run();
    if (!claimed.meta.changes) continue;
    try {
      await withBillingLock(env, row.id, async () => {
        const sub = await stripeRequest<StripeSubscription>(
          env,
          `/subscriptions/${encodeURIComponent(row.stripe_subscription_id)}`,
          undefined,
          'GET',
          { timeoutMs: 1500 },
        );
        if (sub.id !== row.stripe_subscription_id || sub.metadata?.tenant_id !== row.id) return;
        const bucket = Math.floor(now / (15 * 60000));
        await processStripeEvent(
          {
            id: `reconcile:${sub.id}:${bucket}`,
            type: 'customer.subscription.updated',
            created: Math.floor(now / 1000),
            data: { object: sub },
          },
          env,
        );
      });
    } catch {
      console.warn('[STRIPE_RECONCILIATION]', row.stripe_subscription_id);
    }
  }
}

async function notifySubscriptionConfirmation(
  env: Env,
  tenantId: string,
  planName: string,
  cycle: string,
  endsAt: string | null,
) {
  const tenant = await env.DB.prepare(
    'SELECT contact_email, responsible_name FROM tenants WHERE id=?1',
  )
    .bind(tenantId)
    .first<{ contact_email: string; responsible_name: string }>();
  if (!tenant?.contact_email) return;
  await sendSubscriptionConfirmedEmail(env, {
    to: tenant.contact_email,
    name: tenant.responsible_name || 'Cliente',
    planName,
    cycle: cycle === 'yearly' ? 'Anual' : 'Mensal',
    endsAt: endsAt ? new Date(endsAt).toLocaleDateString('pt-BR') : undefined,
  });
}
