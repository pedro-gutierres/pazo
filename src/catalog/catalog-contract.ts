import * as v from 'valibot';

// Corpos de /api/catalog. Roda no painel e no Worker: não importe nada que dependa do Worker.
// O esquema confere o formato. Quais campos se aplicam a serviço ou a produto, os limites e
// as opções válidas ficam em `src/routes/catalog.ts`, com as mensagens de cada campo.

const text = v.nullish(v.string());
const flag = v.optional(v.boolean());

/** Corpo de POST /api/catalog e de PATCH /api/catalog/{id}. `null` apaga o texto opcional. */
export const catalogItemBody = v.strictObject({
  revision: v.optional(v.string()),
  kind: v.optional(v.string()),
  name: text,
  note: text,
  price: text,
  currency: text,
  category: text,
  checked: flag,
  pricing: text,
  // Serviço
  duration: text,
  modality: text,
  professional_ids: v.optional(v.array(v.number())),
  advance_payment: flag,
  payment_methods: v.optional(v.array(v.string())),
  payment_instructions: text,
  // Produto
  checkout_url: text,
  no_checkout_url: flag,
  fulfillment: text,
  confirm_incomplete: flag,
});
export type CatalogItemInput = v.InferOutput<typeof catalogItemBody>;

/** Corpo de DELETE /api/catalog/{id}: a versão do catálogo que a pessoa viu. */
export const catalogDeleteBody = v.strictObject({ revision: v.optional(v.string()) });
