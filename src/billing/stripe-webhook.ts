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
