import * as v from 'valibot';
import { defineRoute, responseOf } from '../shared/api-contract';

const optionalText = v.optional(v.nullable(v.string()));
const optionalFlag = v.optional(v.boolean());

/** Corpo de POST /api/payments/charges: confirma ou descarta um pagamento informado. */
export const chargeResolutionBody = v.object({
  id: optionalText,
  confirm: optionalFlag,
  value: v.optional(v.nullable(v.number())),
});
export type ChargeResolutionInput = v.InferOutput<typeof chargeResolutionBody>;

/** Corpo de POST /api/payments/link: o dono manda o link de pagamento pelo painel. */
export const paymentLinkBody = v.object({
  subject_type: v.picklist(['order', 'quote']),
  subject_id: v.pipe(v.string(), v.minLength(1), v.maxLength(100)),
});
export type PaymentLinkInput = v.InferOutput<typeof paymentLinkBody>;

export type ChargeSubjectType = 'order' | 'appointment' | 'quote' | 'reservation' | 'product';
export type ChargeMethod = 'pix' | 'card_on_delivery' | 'cash' | 'link' | 'provider';
export type ChargeStatus = 'pending' | 'informed' | 'confirmed' | 'discarded' | 'expired';

/** Pagamento que o cliente disse ter feito e espera conferência. */
export interface InformedCharge {
  id: string;
  conversation_id: string | null;
  channel: string | null;
  contact_name: string | null;
  external_contact_id: string | null;
  subject_type: ChargeSubjectType;
  subject_id: string;
  product_name: string;
  value_cents: number | null;
  proof_reference: string | null;
  proof_data_json: string | null;
  created_at: string;
}

export interface ChargeResolution {
  ok: true;
  confirmed: boolean;
  sale: boolean;
  subject_type: ChargeSubjectType;
  subject_id: string;
}

export const paymentRoutes = {
  listCharges: defineRoute({
    method: 'GET',
    path: '/api/payments/charges',
    response: responseOf<{ claims: InformedCharge[]; total: number }>(),
  }),
  resolveCharge: defineRoute({
    method: 'POST',
    path: '/api/payments/charges',
    body: chargeResolutionBody,
    response: responseOf<ChargeResolution>(),
  }),
  sendLink: defineRoute({
    method: 'POST',
    path: '/api/payments/link',
    body: paymentLinkBody,
    response: responseOf<{ url: string; sent: boolean }>(),
  }),
};
