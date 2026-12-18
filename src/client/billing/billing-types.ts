import type {
  BillingCycle,
  BillingPayments,
  BillingSummary,
  SavedPaymentMethod,
} from '../../billing/billing-contract';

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

/** Cartões e faturas chegam depois do plano; `none` é a conta que nunca teve cobrança. */
export type PaymentsView =
  | { status: 'none' | 'loading' | 'failed' }
  | { status: 'ready'; data: BillingPayments };

export interface BillingScreenState {
  cards: PlanCard[];
  /** Preço exibido de cada plano durante a animação da troca de ciclo. */
  prices: Record<string, number>;
  cycle: Cycle;
  data: BillingSummary | null;
  payments: PaymentsView;
  plansOpen: boolean;
  canManage: boolean;
  /** A conta ainda não tem negócio: dá para ver os planos, não para escolher. */
  needsBusiness: boolean;
  /** Com mais de um negócio, o uso mostra quanto cada um gastou. */
  manyBusinesses: boolean;
  failed: boolean;
  openingPortal: boolean;
}

export interface BillingScreenActions {
  createBusiness: () => void;
  reload: () => void;
  openPlans: (opener: HTMLButtonElement) => void;
  closePlans: () => void;
  setCycle: (cycle: Cycle) => void;
  checkout: (tier: string, opener: HTMLButtonElement) => void;
  addCard: (opener?: HTMLButtonElement) => void;
  setMainCard: (method: SavedPaymentMethod) => void;
  removeCard: (method: SavedPaymentMethod) => void;
  reloadPayments: () => void;
  toggleRenewal: () => void;
  openPortal: () => void;
  undoPlanChange: (button: HTMLButtonElement) => void;
  acceptOffer: (button: HTMLButtonElement) => void;
}
