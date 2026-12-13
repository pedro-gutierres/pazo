import * as v from 'valibot';
import type { AttributionSource } from '../../crm/tracking-contract';
import type { SupportedChannel } from '../../shared/types';

const optionalText = v.optional(v.string());

export const openWhatsAppConversationBody = v.object({
  contact_id: optionalText,
  phone: optionalText,
  channel_account_id: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
});

export const customerStatusBody = v.object({
  returning_customer: v.optional(v.boolean()),
});

export const pauseConversationBody = v.object({
  paused: v.boolean(),
});

export const sendConversationMessageBody = v.object({
  text: optionalText,
});

export interface ConversationSummary {
  id: string;
  tenant_id?: string;
  channel?: SupportedChannel;
  channel_account_id?: number;
  account_label?: string | null;
  external_contact_id: string;
  contact_name: string | null;
  contact_username?: string | null;
  can_send?: boolean | number;
  last_body?: string | null;
  last_created_at?: string | null;
  last_direction?: string | null;
  last_status?: string | null;
  unread_count?: number;
  ai_paused?: number | boolean;
  reply_scheduled_for?: number | null;
  handoff_reason?: string | null;
  handoff_at?: string | null;
  ai_resume_at?: string | null;
  ai_auto_resumed_at?: string | null;
  returning_customer?: number | boolean;
  crm_stage_id?: string | null;
  attribution_source?: AttributionSource | null;
  attribution_campaign?: string | null;
  last_inbound_at?: string | null;
}

export interface ConversationsListResponse {
  conversations: ConversationSummary[];
  next_cursor?: string | null;
  has_more?: boolean;
}
