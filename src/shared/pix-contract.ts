import * as v from 'valibot';

/** Para onde o cliente paga por Pix: chave e nome que aparece no comprovante. */
export const pixReceiptBody = v.strictObject({
  pix_key: v.pipe(v.string(), v.trim(), v.maxLength(140)),
  pix_recipient_name: v.pipe(v.string(), v.trim(), v.maxLength(160)),
});
export type PixReceipt = v.InferOutput<typeof pixReceiptBody>;
