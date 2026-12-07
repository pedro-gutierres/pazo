import * as v from 'valibot';

// Corpos das rotas de cobrança. As regras de cada operação (planos, ciclos, IDs da Stripe)
// seguem nos fluxos de `src/billing/`.

const optionalText = v.optional(v.string());
const optionalLimit = v.optional(v.nullable(v.number()));

/** Corpo de POST /api/billing/*: cada operação usa só os campos dela. */
export const billingActionBody = v.object({
  plan: optionalText,
  cycle: optionalText,
  offer_id: optionalText,
  fingerprint: optionalText,
  session_id: optionalText,
  setup_intent_id: optionalText,
  id: optionalText,
  enabled: v.optional(v.boolean()),
});
export type BillingActionInput = v.InferOutput<typeof billingActionBody>;

/** Corpo de POST /api/admin/billing/*: publicação de oferta, migração e revisão. */
export const adminBillingBody = v.object({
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
  tenant_id: optionalText,
  target_offer_id: optionalText,
  id: optionalText,
});
export type AdminBillingInput = v.InferOutput<typeof adminBillingBody>;
