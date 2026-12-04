import * as v from 'valibot';

/** Teto mensal de respostas de um negócio na Visão geral; `null` remove o teto. */
export const workspaceQuotaBody = v.object({
  monthly_responses_limit: v.nullable(v.number()),
});
