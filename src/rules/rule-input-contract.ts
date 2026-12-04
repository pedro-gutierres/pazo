import * as v from 'valibot';

// Corpos de /api/rules. Roda no painel e no Worker: não importe nada que dependa do Worker.
// O esquema só confere a casca do corpo. `steps` e `behavior` seguem para
// `validation.ts`, que o painel, a rota e a releitura das regras salvas compartilham.

const version = v.optional(v.string());

/** Corpo de POST /api/rules e de PATCH /api/rules/{id}: só os campos enviados mudam. */
export const ruleSaveBody = v.strictObject({
  name: v.optional(v.string()),
  objective_type: v.optional(v.string()),
  steps: v.optional(v.record(v.string(), v.unknown())),
  behavior: v.optional(v.record(v.string(), v.unknown())),
  updated_at: version,
  confirmation: version,
});

/** Corpo de DELETE /api/rules/{id}: a versão vista e, se houver canais, a confirmação. */
export const ruleDeleteBody = v.strictObject({ updated_at: version, confirmation: version });
