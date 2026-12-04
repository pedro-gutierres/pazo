import * as v from 'valibot';

/**
 * Corpo do PATCH de /api/channels/{canal}/config (página Ativação). `rule_id: null` desvincula a
 * regra; `previous_rule_id` e `confirmation` protegem a troca contra mudanças simultâneas.
 */
export const channelConfigPatchBody = v.strictObject({
  rule_id: v.nullish(v.string()),
  allow_catalog_actions: v.optional(v.boolean()),
  typing_indicator: v.optional(v.boolean()),
  previous_rule_id: v.nullish(v.string()),
  confirmation: v.optional(v.string()),
});
