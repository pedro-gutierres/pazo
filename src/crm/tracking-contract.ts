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
