import type { Env, Tenant } from '../shared/types';

export class StripeApiError extends Error {
  constructor(
    public status: number,
    public code?: string,
    public type?: string,
  ) {
    super(`STRIPE_${status}${code ? '_' + code : ''}`);
  }
}

export function stripeEnvironment(env: Env): 'live' | 'sandbox' {
  return env.STRIPE_ENVIRONMENT === 'live' ? 'live' : 'sandbox';
}

export function stripeEntitlementsEnabled(env: Env): boolean {
  return stripeEnvironment(env) === 'live' || env.STRIPE_TEST_ENTITLEMENTS === 'true';
}

export function stripeCheckoutAvailable(env: Env): boolean {
  if (env.STRIPE_ENABLED !== 'true') return false;
  if (!['sandbox', 'test', 'live'].includes(env.STRIPE_ENVIRONMENT || '')) return false;
  if (!env.STRIPE_WEBHOOK_SECRET) return false;
  const isLive = env.STRIPE_ENVIRONMENT === 'live';
  const secretOk = isLive
    ? /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY || '')
    : /^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY || '');
  const publishableOk = isLive
    ? (env.STRIPE_PUBLISHABLE_KEY || '').startsWith('pk_live_')
    : (env.STRIPE_PUBLISHABLE_KEY || '').startsWith('pk_test_');
  return secretOk && publishableOk;
}

function appendFormValue(form: URLSearchParams, prefix: string, value: unknown): void {
  if (value === undefined) return;
  if (value === null) {
    form.append(prefix, '');
    return;
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    form.append(prefix, String(value));
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      appendFormValue(form, `${prefix}[${index}]`, item);
    });
    return;
  }
  if (typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      appendFormValue(form, prefix ? `${prefix}[${key}]` : key, entry);
    }
  }
}

export function encodeStripeForm(params: Record<string, unknown>): URLSearchParams {
  const form = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    appendFormValue(form, key, value);
  }
  return form;
}

export async function stripeRequest<T = any>(
  env: Env,
  path: string,
  params?: Record<string, unknown>,
  method: 'GET' | 'POST' | 'DELETE' = 'GET',
  options?: { timeoutMs?: number; idempotencyKey?: string },
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? 10000;
  let url = `https://api.stripe.com/v1${path}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
    'Stripe-Version': '2026-11-18.endive',
  };
  if (options?.idempotencyKey && method === 'POST') {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }
  let body: string | undefined;
  if (params && Object.keys(params).length > 0) {
    const encoded = encodeStripeForm(params).toString();
    if (method === 'POST') {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = encoded;
    } else if (encoded) {
      url += (url.includes('?') ? '&' : '?') + encoded;
    }
  }
  const response = await fetch(url, {
    method,
    signal: AbortSignal.timeout(timeoutMs),
    headers,
    ...(body !== undefined ? { body } : {}),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      error?: { code?: string; type?: string };
    } | null;
    throw new StripeApiError(response.status, payload?.error?.code, payload?.error?.type);
  }
  return (await response.json()) as T;
}

export function stripeId(value: unknown): string | null {
  if (typeof value === 'string' && value) return value;
  if (value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string') {
    return (value as { id: string }).id;
  }
  return null;
}

export function subscriptionItem(sub: any): any | null {
  const items = sub?.items?.data;
  return Array.isArray(items) && items.length === 1 ? items[0] : null;
}

export function subscriptionPeriod(sub: any): { start: number | null; end: number | null } {
  const item = subscriptionItem(sub);
  const start =
    typeof sub?.current_period_start === 'number'
      ? sub.current_period_start
      : typeof item?.current_period_start === 'number'
        ? item.current_period_start
        : null;
  const end =
    typeof sub?.current_period_end === 'number'
      ? sub.current_period_end
      : typeof item?.current_period_end === 'number'
        ? item.current_period_end
        : null;
  return { start, end };
}

export function invoiceSubscriptionId(inv: any): string | null {
  return stripeId(inv?.subscription) || stripeId(inv?.parent?.subscription_details?.subscription);
}

export function invoiceLinePriceId(line: any): string | null {
  return stripeId(line?.price) || stripeId(line?.pricing?.price_details?.price);
}

export function invoiceLineQuantity(line: any): number {
  return typeof line?.quantity === 'number' ? line.quantity : 1;
}

export function unixToIso(seconds: number | null | undefined): string | null {
  return typeof seconds === 'number' && Number.isFinite(seconds)
    ? new Date(seconds * 1000).toISOString()
    : null;
}

export async function ownedSubscription(env: Env, tenant: Tenant) {
  if (!tenant.stripe_subscription_id || !tenant.stripe_customer_id)
    throw new Error('PLAN_NOT_LINKED');
  const sub = await stripeRequest(
    env,
    `/subscriptions/${encodeURIComponent(tenant.stripe_subscription_id)}`,
    { expand: ['schedule'] },
    'GET',
  );
  if (
    sub.id !== tenant.stripe_subscription_id ||
    stripeId(sub.customer) !== tenant.stripe_customer_id ||
    sub.metadata?.tenant_id !== tenant.id
  ) {
    throw new Error('PLAN_NOT_OWNED');
  }
  return sub;
}

export async function withBillingLock<T>(env: Env, tenantId: string, action: () => Promise<T>) {
  const token = crypto.randomUUID(),
    now = Date.now();
  const lock = await env.DB.prepare(
    'UPDATE tenants SET billing_lock_token=?2,billing_lock_until=?3 WHERE id=?1 AND billing_lock_until<=?4',
  )
    .bind(tenantId, token, now + 120000, now)
    .run();
  if (!lock.meta.changes) throw new Error('BILLING_BUSY');
  try {
    return await action();
  } finally {
    await env.DB.prepare(
      'UPDATE tenants SET billing_lock_until=0,billing_lock_token=NULL WHERE id=?1 AND billing_lock_token=?2',
    )
      .bind(tenantId, token)
      .run();
  }
}
