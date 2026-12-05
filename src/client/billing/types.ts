export type BillingMetricKey = 'responses' | 'transcription' | 'images' | 'voice';

export interface BillingOfferSummary {
  id: string;
  name: string;
  monthly: number;
  yearly: number;
  responses: number | null;
  transcription: number | null;
  images: number | null;
  voice: number | null;
  [key: string]: unknown;
}

export interface BillingMigrationData {
  id: string;
  cycle: 'monthly' | 'yearly';
  status: string;
  effective_at: string;
  accept_by: string;
  source?: BillingOfferSummary;
  target?: BillingOfferSummary;
}

interface BillingUsageData {
  reset_at?: string | null;
  grace_until?: string | null;
  used: Record<BillingMetricKey, number>;
  available: Record<BillingMetricKey, number | null>;
}

export interface BillingPayload {
  enabled: boolean;
  environment?: string;
  plan: string;
  selected?: boolean;
  status?: string | null;
  billing_cycle?: 'monthly' | 'yearly' | null;
  ends_at?: string | null;
  next_charge_at?: string | null;
  auto_renew?: boolean;
  renewal_canceled?: boolean;
  canceling_change?: boolean;
  has_subscription?: boolean;
  can_select_free?: boolean;
  can_open_portal?: boolean;
  can_manage_payment_method?: boolean;
  review?: boolean;
  plans: Record<string, BillingOfferSummary | undefined>;
  current_offer?: BillingOfferSummary | null;
  usage?: BillingUsageData | null;
  migration?: BillingMigrationData | null;
  pending?: {
    plan: string;
    name?: string;
    cycle: string;
    effective_at: string;
    status: string;
    amount?: number | null;
  } | null;
}

export interface BillingPreviewData {
  plan: string;
  offer_id?: string;
  cycle: 'monthly' | 'yearly';
  amount: number;
  next_amount?: number | null;
  scheduled?: boolean;
  effective_at?: string | null;
  fingerprint?: string;
}

export interface BillingErrorLike {
  code?: string;
  name?: string;
  message?: string;
}

export type Cycle = 'yearly' | 'monthly';
export type PlanCard = {
  tier: string;
  name: string;
  yearly: number;
  monthly: number;
  features: string[];
};
