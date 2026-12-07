import type { StripeWebhookObject } from './stripe-client';

export interface CheckoutIntentRow {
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

export interface StripeEventOutcome {
  ok: boolean;
  status: number;
  body: Record<string, unknown>;
}

export function eventReceived(extra: Record<string, unknown> = {}): StripeEventOutcome {
  return { ok: true, status: 200, body: { received: true, ...extra } };
}

export function eventError(error: string, status: number): StripeEventOutcome {
  return { ok: false, status, body: { error } };
}

export function eventMetadata(
  obj: StripeWebhookObject | null | undefined,
): Record<string, string | undefined> {
  return {
    ...(obj?.parent?.subscription_details?.metadata || {}),
    ...(obj?.subscription_details?.metadata || {}),
    ...(obj?.metadata || {}),
  };
}
