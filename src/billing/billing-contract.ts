import * as v from 'valibot';
import { defineRoute, responseOf } from '../shared/api-contract';

// Rotas do plano e da cobrança, usadas pelo painel e pelo Worker. As regras de cada operação
// (planos, ciclos, IDs da Stripe) seguem nos fluxos de `src/billing/`.

export type PlanTier = 'free' | 'pro' | 'ultra';
export type BillingCycle = 'monthly' | 'yearly';
export type PlanMetric = 'responses' | 'transcription' | 'images' | 'voice';
export type PlanLimits = Record<PlanMetric | 'professionals' | 'workspaces', number | null>;
/** Valores em centavos; áudio em segundos; `null` é sem limite. */
export type PlanOffer = PlanLimits & {
  id: string;
  plan_id: string;
  version: number;
  name: string;
  monthly: number;
  yearly: number;
  published: number;
};

/** Mudança de oferta que o dono ainda pode aceitar. */
export interface OfferMigration {
  id: string;
  cycle: BillingCycle;
  status: string;
  effective_at: string;
  accept_by: string;
  source: PlanOffer | null;
  target: PlanOffer | null;
}

export interface BillingUsage {
  month: string;
  reset_at: string | null;
  grace_until: string | null;
  limits: PlanLimits;
  used: Partial<Record<PlanMetric, number>>;
  available: Record<PlanMetric, number | null>;
  /** Quanto cada negócio da conta gastou no mesmo período; a soma bate com `used`. */
  businesses: Array<{ id: string; name: string; used: Partial<Record<PlanMetric, number>> }>;
}

export interface SavedPaymentMethod {
  id: string;
  kind: 'card' | 'link' | 'other';
  brand: string | null;
  last4: string | null;
  exp_month: number | null;
  exp_year: number | null;
  /** Usado nas próximas cobranças. */
  main: boolean;
  /** O principal fica enquanto houver renovação, para a cobrança não falhar. */
  removable: boolean;
}

export interface BillingInvoice {
  id: string;
  created_at: string;
  /** Em centavos. */
  amount: number;
  status: 'paid' | 'open' | 'uncollectible';
  /** Página da fatura na Stripe, com pagamento e recibo. */
  url: string | null;
}

export interface BillingPayments {
  methods: SavedPaymentMethod[];
  invoices: BillingInvoice[];
}

export interface BillingSummary {
  enabled: boolean;
  can_open_portal: boolean;
  can_manage_payment_method: boolean;
  environment: 'live' | 'sandbox';
  plans: Record<string, PlanOffer | undefined>;
  plan: string;
  current_offer: PlanOffer | null;
  status: string | null;
  usage: BillingUsage;
  billing_cycle: BillingCycle | null;
  migration: OfferMigration | null;
  /** Há uma cobrança em análise: as trocas esperam a conferência. */
  review: boolean;
  next_charge_at: string | null;
  can_select_free: boolean;
  selected: boolean;
  ends_at: string | null;
  auto_renew: boolean;
  renewal_canceled: boolean;
  canceling_change: boolean;
  has_subscription: boolean;
  pending: {
    plan: string;
    name: string;
    cycle: string;
    effective_at: string;
    status: string;
    amount: number | null;
  } | null;
}

export interface BillingPreview {
  plan: string;
  offer_id: string;
  cycle: BillingCycle;
  amount: number;
  next_amount: number | null;
  /** Já existe assinatura: a troca vale a partir da próxima cobrança. */
  scheduled: boolean;
  effective_at: string | null;
  /** Prova das condições mostradas; a confirmação só vale com a mesma. */
  fingerprint: string;
}

/** Dados para abrir o formulário de pagamento da Stripe na tela. */
interface StripeFormAccess {
  clientSecret: string;
  publishableKey: string;
  environment: 'live' | 'sandbox';
}

export type CheckoutReply =
  | (StripeFormAccess & { sessionId: string })
  | { scheduled: true; effective_at: string };

export interface CheckoutConfirmation {
  confirmed: boolean;
  status: string;
  payment_status: string;
  plan: string;
  ends_at: string | null;
}

// As ações sem dados também mandam JSON (`{}`): é o que barra envios de formulário de outro site.
const noInput = v.object({});
const cycleField = v.picklist(['monthly', 'yearly']);
const checkoutBody = v.object({
  plan: v.string(),
  cycle: cycleField,
  offer_id: v.optional(v.string()),
  fingerprint: v.optional(v.string()),
});
export type CheckoutInput = v.InferOutput<typeof checkoutBody>;

const acceptOfferBody = v.object({
  id: v.string(),
  offer_id: v.string(),
  fingerprint: v.string(),
});
export type AcceptOfferInput = v.InferOutput<typeof acceptOfferBody>;

type Done = { success: true };

export const billingRoutes = {
  summary: defineRoute({
    method: 'GET',
    path: '/api/billing',
    response: responseOf<BillingSummary>(),
  }),
  preview: defineRoute({
    method: 'POST',
    path: '/api/billing/preview',
    body: checkoutBody,
    response: responseOf<BillingPreview>(),
  }),
  checkout: defineRoute({
    method: 'POST',
    path: '/api/billing/checkout',
    body: checkoutBody,
    response: responseOf<CheckoutReply>(),
  }),
  confirm: defineRoute({
    method: 'POST',
    path: '/api/billing/confirm',
    body: v.object({ session_id: v.string() }),
    response: responseOf<CheckoutConfirmation>(),
  }),
  selectFree: defineRoute({
    method: 'POST',
    path: '/api/billing/free',
    body: noInput,
    response: responseOf<Done>(),
  }),
  startPaymentMethod: defineRoute({
    method: 'POST',
    path: '/api/billing/payment-method',
    body: noInput,
    response: responseOf<StripeFormAccess & { setupIntentId: string }>(),
  }),
  confirmPaymentMethod: defineRoute({
    method: 'POST',
    path: '/api/billing/payment-method/confirm',
    body: v.object({ setup_intent_id: v.string() }),
    response: responseOf<Done>(),
  }),
  payments: defineRoute({
    method: 'GET',
    path: '/api/billing/payments',
    response: responseOf<BillingPayments>(),
  }),
  setMainPaymentMethod: defineRoute({
    method: 'POST',
    path: '/api/billing/payment-method/default',
    body: v.object({ id: v.string() }),
    response: responseOf<Done>(),
  }),
  removePaymentMethod: defineRoute({
    method: 'POST',
    path: '/api/billing/payment-method/remove',
    body: v.object({ id: v.string() }),
    response: responseOf<Done>(),
  }),
  openPortal: defineRoute({
    method: 'POST',
    path: '/api/billing/portal',
    body: noInput,
    response: responseOf<{ url: string }>(),
  }),
  undoChange: defineRoute({
    method: 'POST',
    path: '/api/billing/undo-change',
    body: noInput,
    response: responseOf<Done>(),
  }),
  setRenewal: defineRoute({
    method: 'POST',
    path: '/api/billing/renewal',
    body: v.object({ enabled: v.boolean() }),
    response: responseOf<Done>(),
  }),
  previewOffer: defineRoute({
    method: 'POST',
    path: '/api/billing/preview-offer',
    body: v.object({ id: v.string() }),
    response: responseOf<BillingPreview>(),
  }),
  acceptOffer: defineRoute({
    method: 'POST',
    path: '/api/billing/accept-offer',
    body: acceptOfferBody,
    response: responseOf<Done>(),
  }),
};

const optionalText = v.optional(v.string());
const optionalLimit = v.optional(v.nullable(v.number()));

const offerBody = v.object({
  plan_id: optionalText,
  name: optionalText,
  version: v.optional(v.number()),
  workspaces: optionalLimit,
  responses: optionalLimit,
  transcription: optionalLimit,
  images: optionalLimit,
  voice: optionalLimit,
  monthly: v.optional(v.number()),
  yearly: v.optional(v.number()),
  prices: v.optional(v.object({ monthly: optionalText, yearly: optionalText })),
});
export type PublishOfferInput = v.InferOutput<typeof offerBody>;

const migrationBody = v.object({ tenant_id: optionalText, target_offer_id: optionalText });
export type StartMigrationInput = v.InferOutput<typeof migrationBody>;

/** Catálogo de planos, só para a administração da plataforma. */
export const adminBillingRoutes = {
  overview: defineRoute({
    method: 'GET',
    path: '/api/admin/billing',
    response: responseOf<{ offers: unknown[]; migrations: unknown[]; reviews: unknown[] }>(),
  }),
  publishOffer: defineRoute({
    method: 'POST',
    path: '/api/admin/billing/offers',
    body: offerBody,
    response: responseOf<{ id: string }>(),
  }),
  startMigration: defineRoute({
    method: 'POST',
    path: '/api/admin/billing/migrations',
    body: migrationBody,
    response: responseOf<{ id: string; status: string }>(),
  }),
  resolveReview: defineRoute({
    method: 'POST',
    path: '/api/admin/billing/resolve-review',
    body: v.object({ id: optionalText }),
    response: responseOf<Done>(),
  }),
};
