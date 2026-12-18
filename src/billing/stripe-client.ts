import type { Env, Tenant } from '../shared/types';
import { acquireTenantBillingLock, releaseTenantBillingLock } from './stripe-checkout-repo';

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

export type StripeExpandableId<T extends { id?: string } = { id?: string }> =
  | string
  | T
  | null
  | undefined;

export interface StripeMetadata {
  [key: string]: string | undefined;
}

export interface StripeSubscriptionItem {
  id?: string;
  price?: StripeExpandableId;
  quantity?: number | null;
  current_period_start?: number | null;
  current_period_end?: number | null;
}

export interface StripeSubscriptionSchedulePhase {
  items?: Array<{ price?: StripeExpandableId; quantity?: number | null }>;
}

export interface StripeSubscriptionSchedule {
  id?: string;
  status?: string;
  phases?: StripeSubscriptionSchedulePhase[];
}

export interface StripeSubscription {
  id: string;
  status?: string;
  customer?: StripeExpandableId;
  metadata?: StripeMetadata;
  default_payment_method?: StripeExpandableId;
  cancel_at_period_end?: boolean;
  current_period_start?: number | null;
  current_period_end?: number | null;
  schedule?: StripeExpandableId<StripeSubscriptionSchedule>;
  items?: { data?: StripeSubscriptionItem[] };
}

export interface StripeCustomer {
  id: string;
  invoice_settings?: { default_payment_method?: StripeExpandableId };
}

export interface StripePaymentMethod {
  id: string;
  type?: string;
  card?: { brand?: string; last4?: string; exp_month?: number; exp_year?: number };
}

export interface StripeInvoiceLine {
  price?: StripeExpandableId;
  pricing?: { price_details?: { price?: StripeExpandableId } };
  quantity?: number | null;
  period?: { start?: number | null; end?: number | null };
}

export interface StripeInvoice {
  id: string;
  status?: string;
  billing_reason?: string;
  customer?: StripeExpandableId;
  subscription?: StripeExpandableId;
  payment_intent?: StripeExpandableId;
  parent?: {
    subscription_details?: {
      subscription?: StripeExpandableId;
      metadata?: StripeMetadata;
    };
  };
  amount_paid?: number | null;
  total?: number | null;
  created?: number | null;
  hosted_invoice_url?: string | null;
  currency?: string;
  period_start?: number | null;
  period_end?: number | null;
  lines?: { data?: StripeInvoiceLine[] };
}

export interface StripeCheckoutSession {
  id: string;
  status?: string;
  payment_status?: string;
  client_secret?: string | null;
  created?: number;
  customer?: StripeExpandableId;
  subscription?: StripeExpandableId;
  invoice?: StripeExpandableId;
  metadata?: StripeMetadata;
  line_items?: { data?: Array<{ price?: StripeExpandableId; quantity?: number | null }> };
}

export interface StripePrice {
  id?: string;
  active?: boolean;
  currency?: string;
  unit_amount?: number | null;
  billing_scheme?: string;
  recurring?: {
    interval?: string;
    interval_count?: number | null;
    trial_period_days?: number | null;
  };
}

export interface StripeSetupIntent {
  id?: string;
  client_secret?: string | null;
  status?: string;
  customer?: StripeExpandableId;
  payment_method?: StripeExpandableId;
}

export interface StripeBillingPortalSession {
  url?: string;
}

export interface StripeCharge {
  id?: string;
  invoice?: StripeExpandableId;
  payment_intent?: StripeExpandableId;
  charge?: StripeExpandableId;
  customer?: StripeExpandableId;
  amount?: number;
  amount_refunded?: number;
  status?: string;
  refunds?: { data?: Array<{ id?: string }> };
}

export interface StripeWebhookObject {
  id?: string;
  status?: string;
  payment_status?: string;
  customer?: StripeExpandableId;
  subscription?: StripeExpandableId;
  invoice?: StripeExpandableId;
  payment_intent?: StripeExpandableId;
  charge?: StripeExpandableId;
  amount?: number;
  amount_refunded?: number;
  refunds?: { data?: Array<{ id?: string }> };
  metadata?: StripeMetadata;
  subscription_details?: { metadata?: StripeMetadata };
  parent?: {
    subscription_details?: {
      subscription?: StripeExpandableId;
      metadata?: StripeMetadata;
    };
  };
  cancel_at_period_end?: boolean;
  current_period_start?: number | null;
  current_period_end?: number | null;
  schedule?: StripeExpandableId<StripeSubscriptionSchedule>;
  items?: { data?: StripeSubscriptionItem[] };
}

export interface StripeWebhookEvent {
  id: string;
  type: string;
  created: number;
  tenant_id?: string;
  user_id?: number | null;
  data?: { object?: StripeWebhookObject };
}

export async function stripeRequest<T = Record<string, unknown>>(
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

export function subscriptionItem(
  sub: Pick<StripeSubscription, 'items'> | null | undefined,
): StripeSubscriptionItem | null {
  const items = sub?.items?.data;
  return Array.isArray(items) && items.length === 1 ? (items[0] ?? null) : null;
}

export function subscriptionPeriod(
  sub:
    | Pick<StripeSubscription, 'items' | 'current_period_start' | 'current_period_end'>
    | null
    | undefined,
): { start: number | null; end: number | null } {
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

export function invoiceSubscriptionId(
  inv: Pick<StripeInvoice, 'subscription' | 'parent'> | null | undefined,
): string | null {
  return stripeId(inv?.subscription) || stripeId(inv?.parent?.subscription_details?.subscription);
}

export function invoiceLinePriceId(line: StripeInvoiceLine | null | undefined): string | null {
  return stripeId(line?.price) || stripeId(line?.pricing?.price_details?.price);
}

export function invoiceLineQuantity(line: StripeInvoiceLine | null | undefined): number {
  return typeof line?.quantity === 'number' ? line.quantity : 1;
}

export function unixToIso(seconds: number | null | undefined): string | null {
  return typeof seconds === 'number' && Number.isFinite(seconds)
    ? new Date(seconds * 1000).toISOString()
    : null;
}

export async function ownedSubscription(env: Env, tenant: Tenant): Promise<StripeSubscription> {
  if (!tenant.stripe_subscription_id || !tenant.stripe_customer_id)
    throw new Error('PLAN_NOT_LINKED');
  const sub = await stripeRequest<StripeSubscription>(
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
  const acquired = await acquireTenantBillingLock(env.DB, tenantId, token, now + 120000, now);
  if (!acquired) throw new Error('BILLING_BUSY');
  try {
    return await action();
  } finally {
    await releaseTenantBillingLock(env.DB, tenantId, token);
  }
}
