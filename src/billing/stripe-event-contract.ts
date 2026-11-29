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

export function eventMetadata(
  obj: StripeWebhookObject | null | undefined,
): Record<string, string | undefined> {
  return {
    ...(obj?.parent?.subscription_details?.metadata || {}),
    ...(obj?.subscription_details?.metadata || {}),
    ...(obj?.metadata || {}),
  };
}
