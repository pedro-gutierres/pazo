import * as v from 'valibot';

export const trackingWebhookEvents = [
  'lead.created',
  'ai.handoff',
  'appointment.created',
  'appointment.confirmed',
  'conversion.recorded',
] as const;

export const defaultCapiEvents = {
  lead_on_ad_message: true,
  qualified_on_handoff: true,
  schedule_on_appointment: false,
  purchase_manual: true,
};

const clearableText = v.optional(v.nullable(v.string()));

/** Corpo do PATCH de /api/workspace/tracking. Campos ausentes ficam como estão. */
export const trackingConfigPatchBody = v.object({
  meta_capi_enabled: v.optional(v.boolean()),
  meta_dataset_id: clearableText,
  meta_page_id: clearableText,
  meta_test_event_code: clearableText,
  meta_instagram_capi_enabled: v.optional(v.boolean()),
  meta_instagram_dataset_id: clearableText,
  meta_instagram_test_event_code: clearableText,
  meta_access_token: v.optional(v.string()),
  capi_events: v.optional(
    v.strictObject({
      lead_on_ad_message: v.optional(v.boolean()),
      qualified_on_handoff: v.optional(v.boolean()),
      schedule_on_appointment: v.optional(v.boolean()),
      purchase_manual: v.optional(v.boolean()),
    } satisfies Record<keyof typeof defaultCapiEvents, v.GenericSchema>),
  ),
  text_rules: v.optional(
    v.array(
      v.object({
        id: v.string(),
        matchText: v.string(),
        sourceLabel: v.string(),
        campaignLabel: v.string(),
      }),
    ),
  ),
});

/** Corpo de criação (POST) e edição (PATCH) de destino de webhook. `secret: null` remove o segredo. */
export const workspaceWebhookBody = v.object({
  name: v.optional(v.string()),
  url: v.optional(v.string()),
  events: v.optional(v.array(v.string())),
  active: v.optional(v.boolean()),
  secret: clearableText,
});

/** Corpo do teste de evento da CAPI com uma conversa real. */
export const capiTestBody = v.object({
  channel: v.optional(v.string()),
  conversation_id: v.optional(v.string()),
});

/** Corpo do registro manual de venda numa conversa. `value` é em reais. */
export const conversionBody = v.object({
  value: v.optional(v.number()),
  notes: clearableText,
  expected_count: v.optional(v.number()),
});

export type TrackingConfigPatchInput = v.InferOutput<typeof trackingConfigPatchBody>;
export type WorkspaceWebhookInput = v.InferOutput<typeof workspaceWebhookBody>;
export type CapiTestInput = v.InferOutput<typeof capiTestBody>;
export type ConversionInput = v.InferOutput<typeof conversionBody>;
export type TrackingWebhookEvent = (typeof trackingWebhookEvents)[number];
export type CapiEvents = typeof defaultCapiEvents;
export type AttributionSource = 'meta_ctwa' | 'meta_instagram' | 'text_rule' | 'organic';

export interface TextTrackingRule {
  id: string;
  matchText: string;
  sourceLabel: string;
  campaignLabel: string;
}

export interface WorkspaceTrackingConfig {
  meta_capi_enabled: number;
  meta_dataset_id: string | null;
  meta_access_token_enc: string | null;
  meta_page_id: string | null;
  meta_test_event_code: string | null;
  meta_instagram_capi_enabled: number;
  meta_instagram_dataset_id: string | null;
  meta_instagram_account_id: string | null;
  meta_instagram_test_event_code: string | null;
  capi_events_json: string;
  text_rules_json: string;
}

export interface WorkspaceWebhook {
  id: string;
  name: string;
  url: string;
  secret_enc: string | null;
  events_json: string;
  active: number;
  created_at: string;
}

export interface ConversationAttribution {
  source: AttributionSource;
  source_label: string | null;
  ad_source_id: string | null;
  ad_headline: string | null;
  ad_body: string | null;
  ad_source_url: string | null;
  campaign_label: string | null;
  attributed_at: string | null;
  has_ctwa_clid: boolean;
}

export interface ConversationConversion {
  id: string;
  value_cents: number;
  notes: string;
  actor_name: string;
  created_at: string;
}

export interface ConversationConversions {
  recent: ConversationConversion[];
  count: number;
  total_cents: number;
}
