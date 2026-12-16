import * as v from 'valibot';
import { defineRoute, responseOf } from '../shared/api-contract';
import type { ListedRule, RuleChannel, RuleConfirmation, RuleDetail } from './contract';

// Corpos de /api/rules. Roda no painel e no Worker: não importe nada que dependa do Worker.
// O esquema só confere a casca do corpo. `steps` e `behavior` seguem para
// `validation.ts`, que o painel, a rota e a releitura das regras salvas compartilham.

const version = v.optional(v.string());

/** Corpo de POST /api/rules e de PATCH /api/rules/{id}: só os campos enviados mudam. */
export const ruleSaveBody = v.strictObject({
  name: v.optional(v.string()),
  steps: v.optional(v.record(v.string(), v.unknown())),
  behavior: v.optional(v.record(v.string(), v.unknown())),
  updated_at: version,
  confirmation: version,
});

/** Corpo de DELETE /api/rules/{id}: a versão vista e, se houver canais, a confirmação. */
export const ruleDeleteBody = v.strictObject({ updated_at: version, confirmation: version });

/** Recusa 409 `RULE_CONFIRMATION`: salvar muda canais ligados e precisa do aceite do dono. */
export type RuleSaveReview = RuleConfirmation & { error: string; code: 'RULE_CONFIRMATION' };

/** Recusa 409 `RULE_DELETE_CONFIRMATION`: a regra está em uso nestes canais. */
export interface RuleDeleteReview {
  error: string;
  code: 'RULE_DELETE_CONFIRMATION';
  confirmation: string;
  channels: RuleChannel[];
}

// Regras com muitas perguntas frequentes e objeções passam de 32 KiB.
const bodyLimit = 600_000;

export const ruleRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/rules',
    response: responseOf<{ rules: ListedRule[] }>(),
  }),
  read: defineRoute({
    method: 'GET',
    path: '/api/rules/:id',
    response: responseOf<{ rule: RuleDetail }>(),
  }),
  create: defineRoute({
    method: 'POST',
    path: '/api/rules',
    body: ruleSaveBody,
    bodyLimit,
    response: responseOf<{ rule: RuleDetail }>(),
  }),
  update: defineRoute({
    method: 'PATCH',
    path: '/api/rules/:id',
    body: ruleSaveBody,
    bodyLimit,
    response: responseOf<{ rule: RuleDetail }>(),
  }),
  remove: defineRoute({
    method: 'DELETE',
    path: '/api/rules/:id',
    body: ruleDeleteBody,
    bodyLimit,
    response: responseOf<{ success: true }>(),
  }),
};
