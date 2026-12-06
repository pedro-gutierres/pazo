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
