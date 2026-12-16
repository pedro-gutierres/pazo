import type { BillingCycle } from '../../billing/billing-contract';

export interface BillingErrorLike {
  code?: string;
  name?: string;
  message?: string;
}

export type Cycle = BillingCycle;
export type PlanCard = {
  tier: string;
  name: string;
  yearly: number;
  monthly: number;
  features: string[];
};
