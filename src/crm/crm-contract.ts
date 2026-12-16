import * as v from 'valibot';
import { defineRoute, positiveIntegerQuery, responseOf } from '../shared/api-contract';
import type { SupportedChannel } from '../shared/types';
import type {
  FollowupMode,
  FollowupTemplate,
  FollowupWindow,
  TemplateVariable,
} from './followup-contract';
import {
  conversionBody,
  type AttributionSource,
  type ConversationConversion,
} from './tracking-contract';

// Rotas do Funil e do Follow-up. Roda no painel e no Worker: não importe nada que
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
export type ConversationCrmBody = v.InferInput<typeof conversationCrmBody>;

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
export const followupConfigBody = v.object({
  steps: v.optional(v.array(followupStep)),
  channel_account_id: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
});
export type FollowupConfigInput = v.InferOutput<typeof followupConfigBody>;

export type StageKind = 'open' | 'won' | 'lost';

export interface CrmStage {
  id: string;
  name: string;
  position: number;
  kind: StageKind;
  color: string;
  is_default_initial: number;
  is_system_booking: number;
  is_system_qualifying: number;
}

export interface CrmTag {
  id: string;
  name: string;
  color: string;
}

/** Negociação de uma conversa: estágio, valor, vendas do ciclo e motivo de perda. */
export interface CrmDeal {
  stage_id: string;
  stage_kind: StageKind;
  stage_updated_at: string | null;
  deal_value_cents: number | null;
  lost_reason: string | null;
  lost_notes: string | null;
  sale_count: number;
  sales_total_cents: number;
  /** Vendas de ciclos anteriores: cliente que voltou. */
  previous_sale_count: number;
  previous_sales_cents: number;
  tags: Array<CrmTag & { applied_by: 'ai' | 'user' }>;
}

export interface CrmCard extends CrmDeal {
  id: string;
  channel: SupportedChannel;
  contact_name: string | null;
  external_contact_id: string;
  entered_at: string;
  display_value_cents: number;
  attribution_source: AttributionSource | null;
  attribution_campaign: string | null;
}

export interface CrmPipeline {
  stages: CrmStage[];
  revision: string;
  lost_reasons: string[];
  tags: Array<CrmTag & { source: string }>;
  totals: Array<{ stage_id: string; count: number; value_cents: number }>;
  page: number;
  page_size: number;
  cards: CrmCard[];
}

export interface ConversationCrmDetail extends CrmDeal {
  stages: CrmStage[];
  lost_reasons: string[];
  reported_payments: Array<{ product_name: string; value_cents: number | null }>;
}

export interface ConversationFollowupDetail {
  followup_paused: number;
  followup_opt_out: number;
  followup_consent_at: string | null;
  followup_consent_source: string | null;
  followup_consent_by: number | null;
  consent_active: number;
  next_scheduled_at: number | null;
}

/** Cada parte só vem com a ferramenta ligada; `null` quando a conversa não tem esse dado. */
export interface ConversationCrmState {
  crm?: ConversationCrmDetail | null;
  followup?: ConversationFollowupDetail | null;
}

export interface SavedFollowupStep {
  id: string;
  position: number;
  enabled: boolean;
  delay_minutes: number;
  window_mode: FollowupWindow;
  message_mode: FollowupMode;
  message_body: string | null;
  template_name: string | null;
  template_language: string | null;
  template_params: TemplateVariable[];
  allowed_stage_ids: string[];
  active_hours_start: string;
  active_hours_end: string;
  active_days: number[];
}

export interface FollowupConfig {
  steps: SavedFollowupStep[];
  stages: CrmStage[];
  destinations: Array<{ id: number; label: string }>;
  channelAccountId: number | null;
}

export interface FollowupAuditEntry {
  id: string;
  conversation_id: string;
  contact_name: string | null;
  step_position: number;
  scheduled_for: number;
  next_attempt_at: number;
  updated_at: number;
  status: 'pending' | 'processing' | 'sent' | 'failed' | 'canceled';
  cancel_reason: string | null;
  last_error: string | null;
  attempts: number;
  sent_message_id: string | null;
}

/** As listas trazem os 30 primeiros; os totais contam tudo. */
export interface FollowupAudit {
  upcoming: FollowupAuditEntry[];
  upcoming_total: number;
  recent: FollowupAuditEntry[];
  recent_total: number;
}

/** Filtros do Funil. Tudo chega como texto; `stage_pages` é um JSON `{estágio: página}`. */
export const crmPipelineQuery = v.object({
  page: optionalText,
  view: optionalText,
  stage_pages: optionalText,
  search: optionalText,
  tag: optionalText,
  stage: optionalText,
  source: optionalText,
  from: optionalText,
  to: optionalText,
});
export type CrmPipelineQuery = v.InferOutput<typeof crmPipelineQuery>;

export const crmRoutes = {
  pipeline: defineRoute({
    method: 'GET',
    path: '/api/workspace/crm/pipeline',
    query: crmPipelineQuery,
    response: responseOf<CrmPipeline>(),
  }),
  saveStages: defineRoute({
    method: 'PUT',
    path: '/api/workspace/crm/stages',
    body: crmStagesBody,
    response: responseOf<{ stages: CrmStage[]; revision: string }>(),
  }),
  saveLostReasons: defineRoute({
    method: 'PUT',
    path: '/api/workspace/crm/lost-reasons',
    body: lostReasonsBody,
    response: responseOf<{ lost_reasons: string[] }>(),
  }),
};

export const followupRoutes = {
  config: defineRoute({
    method: 'GET',
    path: '/api/workspace/followup/config',
    response: responseOf<FollowupConfig>(),
  }),
  saveConfig: defineRoute({
    method: 'PUT',
    path: '/api/workspace/followup/config',
    body: followupConfigBody,
    bodyLimit: 64 * 1024,
    response: responseOf<FollowupConfig>(),
  }),
  templates: defineRoute({
    method: 'GET',
    path: '/api/workspace/followup/templates',
    query: v.object({ channelAccountId: v.optional(positiveIntegerQuery) }),
    response: responseOf<{ templates: FollowupTemplate[] }>(),
  }),
  jobs: defineRoute({
    method: 'GET',
    path: '/api/workspace/followup/jobs',
    response: responseOf<FollowupAudit>(),
  }),
};

/** Venda e negociação de uma conversa. Registrar venda exige o cabeçalho `Idempotency-Key`. */
export const conversationCrmRoutes = {
  update: defineRoute({
    method: 'PATCH',
    path: '/api/channels/:channel/conversations/:id/crm',
    body: conversationCrmBody,
    response: responseOf<ConversationCrmState & { conversion?: ConversationConversion | null }>(),
  }),
  recordConversion: defineRoute({
    method: 'POST',
    path: '/api/channels/:channel/conversations/:id/conversion',
    body: conversionBody,
    response: responseOf<{ conversion: ConversationConversion }>(),
  }),
};
