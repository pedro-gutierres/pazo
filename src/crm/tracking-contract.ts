import * as v from 'valibot';
import { defineRoute, responseOf } from '../shared/api-contract';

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
  meta_whatsapp_enabled: v.optional(v.boolean()),
  meta_instagram_enabled: v.optional(v.boolean()),
  connections: v.optional(
    v.array(
      v.object({
        channel_account_id: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
        enabled: v.boolean(),
      }),
    ),
  ),
  /** Pixel próprio para os dois canais; `null` volta ao conjunto de dados de cada conexão. */
  custom_pixel: v.optional(
    v.nullable(
      v.object({
        dataset_id: v.string(),
        /** Opcional quando o mesmo pixel já tem chave salva. */
        token: v.optional(v.string()),
      }),
    ),
  ),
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

/** Corpo do teste de evento da CAPI com uma conversa real e o código da aba "Eventos de teste". */
export const capiTestBody = v.object({
  channel: v.string(),
  channel_account_id: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
  conversation_id: v.optional(v.string()),
  test_code: v.optional(v.string()),
});

/** Corpo do registro manual de venda numa conversa. `value` é em reais. */
export const conversionBody = v.object({
  value: v.optional(v.number()),
  notes: clearableText,
  expected_count: v.optional(v.number()),
});

export type TrackingConfigPatchInput = v.InferOutput<typeof trackingConfigPatchBody>;
export type TrackingConfigBody = v.InferInput<typeof trackingConfigPatchBody>;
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
  meta_whatsapp_enabled: number;
  meta_instagram_enabled: number;
  meta_whatsapp_dataset_id: string | null;
  meta_whatsapp_dataset_account: string | null;
  meta_instagram_dataset_id: string | null;
  meta_instagram_dataset_account: string | null;
  meta_custom_dataset_id: string | null;
  meta_custom_token_enc: string | null;
  capi_events_json: string;
  text_rules_json: string;
}

export type MetaChannel = 'whatsapp' | 'instagram';

/**
 * Situação dos avisos de um canal para a Meta:
 * - `ready`: a conexão tem a permissão de eventos e os avisos seguem;
 * - `off`: o dono desligou;
 * - `not_connected`: o canal não está conectado;
 * - `needs_reconnect`: a conexão é anterior à permissão de eventos e precisa ser refeita.
 */
export type MetaChannelStatus = 'ready' | 'off' | 'not_connected' | 'needs_reconnect';

export interface MetaChannelState {
  enabled: boolean;
  status: MetaChannelStatus;
}

export interface MetaConnectionTrackingState {
  channel_account_id: number;
  channel: MetaChannel;
  label: string;
  enabled: boolean;
  status: MetaChannelStatus;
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

export interface IntegrationDelivery {
  id: string;
  kind: 'meta_capi' | 'webhook';
  channel: MetaChannel | null;
  target_id: string;
  event_name: string;
  event_id: string;
  conversation_id: string | null;
  is_test: number;
  status: 'pending' | 'sent' | 'failed';
  attempts: number;
  http_status: number | null;
  error_code: string | null;
  response_excerpt: string | null;
  created_at: string;
  completed_at: string | null;
}

/** Destino de avisos como o painel vê: o segredo nunca sai do servidor. */
export interface WebhookSummary {
  id: string;
  name: string;
  url: string;
  active: boolean;
  events: TrackingWebhookEvent[];
  has_secret: boolean;
  created_at: string;
}

export interface TrackingState {
  channels: Record<MetaChannel, MetaChannelState>;
  connections: MetaConnectionTrackingState[];
  custom_pixel: { dataset_id: string } | null;
  capi_events: CapiEvents;
  text_rules: TextTrackingRule[];
  webhooks: WebhookSummary[];
  /** Só as 30 mais recentes; `deliveries_total` conta todas. */
  deliveries: IntegrationDelivery[];
  deliveries_total: number;
}

export interface TestDeliveryResult {
  success: boolean;
  delivery: IntegrationDelivery | null;
}

const bodyLimit = 64 * 1024;

export const trackingRoutes = {
  read: defineRoute({
    method: 'GET',
    path: '/api/workspace/tracking',
    response: responseOf<TrackingState>(),
  }),
  update: defineRoute({
    method: 'PATCH',
    path: '/api/workspace/tracking',
    body: trackingConfigPatchBody,
    bodyLimit,
    response: responseOf<TrackingState>(),
  }),
  capiTest: defineRoute({
    method: 'POST',
    path: '/api/workspace/tracking/capi-test',
    body: capiTestBody,
    bodyLimit,
    response: responseOf<TestDeliveryResult>(),
  }),
};

export const webhookRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/workspace/webhooks',
    response: responseOf<{ webhooks: WebhookSummary[] }>(),
  }),
  create: defineRoute({
    method: 'POST',
    path: '/api/workspace/webhooks',
    body: workspaceWebhookBody,
    bodyLimit,
    response: responseOf<WebhookSummary>(),
  }),
  update: defineRoute({
    method: 'PATCH',
    path: '/api/workspace/webhooks/:id',
    body: workspaceWebhookBody,
    bodyLimit,
    response: responseOf<WebhookSummary>(),
  }),
  remove: defineRoute({
    method: 'DELETE',
    path: '/api/workspace/webhooks/:id',
    response: responseOf<{ success: true }>(),
  }),
  test: defineRoute({
    method: 'POST',
    path: '/api/workspace/webhooks/:id/test',
    response: responseOf<TestDeliveryResult>(),
  }),
};
