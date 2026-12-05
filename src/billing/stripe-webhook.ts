import type { Env } from '../shared/types';
import { jsonResponse } from '../shared/http';
import {
  stripeEntitlementsEnabled,
  type StripeWebhookEvent,
  stripeId,
  invoiceSubscriptionId,
  stripeEnvironment,
  withBillingLock,
} from './stripe-client';
import { riskEvents } from './stripe-risk';
import { eventMetadata } from './stripe-event-contract';
import { processStripeEvent } from './stripe-subscription-events';
import { reconcileRenewals } from './stripe-session-sync';
import { reconcilePlanChanges } from './plan-reconciliation';
import { log, logError, logWarn } from '../shared/log';
import {
  claimStripeInboxEvent,
  enqueueStripeInboxEvent,
  findCheckoutIntentTargetById,
  findCheckoutIntentTargetByTransactionId,
  findClaimedStripeInboxJob,
  findTenantTargetBySubscriptionAndCustomer,
  finishStripeInboxEvent,
  listDueStripeInboxEventIds,
  resolveRiskWebhookTarget,
} from './stripe-events-repo';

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
    logWarn('STRIPE_SIGNATURE_REJECTED', {
      details: { reason: verification.reason, age_seconds: verification.ageSeconds },
    });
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
      resolved = await resolveRiskWebhookTarget(env.DB, invId, piId, chId, custId);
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
        const intent = await findCheckoutIntentTargetById(env.DB, meta.checkout_intent);
        if (!intent || intent.tenant_id !== meta.tenant_id) {
          return jsonResponse({ error: 'Contratação não reconhecida.' }, 409);
        }
        resolved = intent;
      } else if (subId && custId) {
        const row = await findTenantTargetBySubscriptionAndCustomer(env.DB, subId, custId);
        if (!row || (meta.tenant_id && row.tenant_id !== meta.tenant_id)) {
          return jsonResponse({ error: 'Contratação não reconhecida.' }, 409);
        }
        resolved = row;
      } else if (isCheckout && typeof obj.id === 'string') {
        const bySession = await findCheckoutIntentTargetByTransactionId(env.DB, obj.id);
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

    await enqueueStripeInboxEvent(
      env.DB,
      event.id,
      resolved.tenant_id,
      stripeEnvironment(env),
      JSON.stringify(snapshot),
    );

    ctx?.waitUntil(
      processStripeInbox(env, Date.now(), event.id).catch((error) => {
        logError('STRIPE_BACKGROUND_FAILED', {
          tenant_id: resolved.tenant_id,
          error,
          details: { event_id: event.id },
        });
      }),
    );
    return jsonResponse({ received: true, queued: true });
  } catch (error) {
    logError('STRIPE_RECEIPT_FAILED', {
      error,
      details: { event_id: event.id, reason: 'storage_unavailable' },
    });
    return jsonResponse({ error: 'Não foi possível registrar o evento. Tente novamente.' }, 503);
  }
}

export async function processStripeInbox(
  env: Env,
  now = Date.now(),
  eventId: string | null = null,
) {
  if (!stripeEntitlementsEnabled(env)) return { processed: 0 };
  const environment = stripeEnvironment(env);
  const results = await listDueStripeInboxEventIds(env.DB, environment, now, eventId);

  let processed = 0;
  for (const item of results) {
    const lease = crypto.randomUUID();
    const claimed = await claimStripeInboxEvent(
      env.DB,
      item.event_id,
      now,
      now + 120000,
      lease,
      environment,
    );
    if (!claimed) continue;

    const job = await findClaimedStripeInboxJob(env.DB, item.event_id, lease);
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
    await finishStripeInboxEvent(env.DB, {
      eventId: item.event_id,
      leaseToken: lease,
      status: state,
      errorCode: error,
      nextAttemptAt: now + Math.min(60 * 2 ** Math.min(job.attempts - 1, 6), 3600) * 1000,
    });

    log(complete ? 'info' : rejected ? 'error' : 'warn', 'STRIPE_PROCESSING', {
      tenant_id: job.tenant_id,
      attempt: job.attempts,
      details: { event_id: item.event_id, status: state, error_code: error },
    });
    processed++;
  }
  if (!eventId) {
    await reconcileRenewals(env, now);
    await reconcilePlanChanges(env);
  }
  return { processed };
}
