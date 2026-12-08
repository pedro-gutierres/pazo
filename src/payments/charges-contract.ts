import * as v from 'valibot';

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
