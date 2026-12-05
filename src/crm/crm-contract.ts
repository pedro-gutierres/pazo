import * as v from 'valibot';

// Corpos das rotas do Funil e do Follow-up. Roda no painel e no Worker: não importe nada que
// dependa do Worker. O esquema confere o formato; limites, opções e vínculos com estágios
// ficam em `crm-repo.ts`, `crm-service.ts` e `followup-service.ts`.

const optionalText = v.optional(v.string());
const clearableText = v.optional(v.nullable(v.string()));
const optionalFlag = v.optional(v.boolean());
const optionalNumber = v.optional(v.number());

/** Corpo de PUT /api/workspace/crm/stages. `target_stage_ids` leva cada estágio removido a outro. */
export const crmStagesBody = v.object({
  revision: optionalText,
  stages: v.optional(
    v.array(
      v.object({
        id: optionalText,
        name: optionalText,
        kind: optionalText,
        color: optionalText,
        is_default_initial: optionalFlag,
        is_system_booking: optionalFlag,
        is_system_qualifying: optionalFlag,
      }),
    ),
  ),
  target_stage_ids: v.optional(v.record(v.string(), v.string())),
});
export type CrmStagesInput = v.InferOutput<typeof crmStagesBody>;

/** Corpo de PUT /api/workspace/crm/lost-reasons. */
export const lostReasonsBody = v.object({ lost_reasons: v.optional(v.array(v.string())) });
export type LostReasonsInput = v.InferOutput<typeof lostReasonsBody>;

/** Corpo de POST /api/workspace/crm/payment-claims: confirma ou descarta um pagamento informado. */
export const paymentClaimBody = v.object({
  id: optionalText,
  confirm: optionalFlag,
  value: v.optional(v.nullable(v.number())),
});
export type PaymentClaimInput = v.InferOutput<typeof paymentClaimBody>;

/** Corpo de PATCH /api/channels/{canal}/conversations/{id}/crm: só os campos enviados mudam. */
export const conversationCrmBody = v.object({
  stage_id: optionalText,
  deal_value_cents: v.optional(v.nullable(v.number())),
  lost_reason: optionalText,
  lost_notes: clearableText,
  tags: v.optional(v.array(v.string())),
  record_sale: optionalFlag,
  sale_value: v.optional(v.nullable(v.number())),
  sale_notes: optionalText,
  followup_paused: optionalFlag,
  followup_opt_out: optionalFlag,
  followup_consent_source: optionalText,
});
export type ConversationCrmInput = v.InferOutput<typeof conversationCrmBody>;

const followupStep = v.object({
  id: optionalText,
  enabled: optionalFlag,
  delay_minutes: optionalNumber,
  window_mode: optionalText,
  message_mode: optionalText,
  message_body: clearableText,
  template_name: clearableText,
  template_language: clearableText,
  template_params: v.optional(
    v.array(
      v.object({
        component: optionalText,
        position: optionalNumber,
        source: optionalText,
        fallback: optionalText,
      }),
    ),
  ),
  allowed_stage_ids: v.optional(v.array(v.string())),
  active_hours_start: optionalText,
  active_hours_end: optionalText,
  active_days: v.optional(v.array(v.number())),
});
export type FollowupStepInput = v.InferOutput<typeof followupStep>;

/** Corpo de PUT /api/workspace/followup/config: a sequência inteira de passos. */
export const followupConfigBody = v.object({ steps: v.optional(v.array(followupStep)) });
export type FollowupConfigInput = v.InferOutput<typeof followupConfigBody>;
