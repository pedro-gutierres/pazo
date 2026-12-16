import * as v from 'valibot';
import type { ConversationCrmState } from '../../crm/crm-contract';
import type {
  AttributionSource,
  ConversationAttribution,
  ConversationConversions,
} from '../../crm/tracking-contract';
import { defineRoute, positiveIntegerQuery, responseOf } from '../../shared/api-contract';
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

/** Situação da IA numa conversa: pausada, com resposta marcada ou esperando uma pessoa. */
interface ConversationAiState {
  ai_paused: number;
  reply_scheduled_for: number | null;
  handoff_reason: string | null;
  handoff_at: string | null;
  ai_resume_at: string | null;
  ai_auto_resumed_at: string | null;
}

interface ConversationContact {
  id: string;
  channel: SupportedChannel;
  channel_account_id: number;
  account_label: string | null;
  external_contact_id: string;
  contact_name: string | null;
  contact_username: string | null;
  returning_customer: number;
}

/** Linha da lista de conversas. A origem do contato só vem com o Tráfego ligado. */
export interface ConversationSummary extends ConversationContact, ConversationAiState {
  external_account_id: string;
  can_send: number;
  latest_message_id: number | null;
  last_body: string | null;
  last_direction: 'in' | 'out' | null;
  last_created_at: string | null;
  message_count: number;
  attribution_source?: AttributionSource | null;
  attribution_campaign?: string | null;
  attributed_at?: string | null;
  has_ctwa_clid?: number;
}

export interface ConversationMessage {
  id: number;
  channel: SupportedChannel;
  direction: 'in' | 'out';
  body: string | null;
  status: string;
  media_key: string | null;
  media_mime: string | null;
  media_type: string | null;
  message_origin: string | null;
  created_at: string;
  /** Anexos do Instagram. */
  attachments?: Array<{ position: number; media_mime: string; media_type: string }>;
}

export interface QualificationAnswer {
  question: string;
  evidence: { message_id: number; excerpt: string } | null;
}

/** Página de mensagens. Os dados ao lado da conversa só vêm na página mais recente. */
export interface ConversationMessagesPage extends ConversationCrmState {
  conversation: ConversationContact & ConversationAiState;
  messages: ConversationMessage[];
  latest_id?: number;
  before?: number | null;
  attribution?: ConversationAttribution | null;
  conversions?: ConversationConversions;
  qualification?: QualificationAnswer[];
}

export interface ConversationSyncCounters {
  latest_id: number;
  active_latest_id: number;
  active_media_ready: number;
}

export interface ChannelSyncState extends ConversationSyncCounters {
  /** Só conversas com a IA pausada ou com resposta marcada. */
  reply_states: Array<
    Pick<ConversationAiState, 'ai_paused' | 'reply_scheduled_for' | 'handoff_reason'> & {
      id: string;
    }
  >;
  has_new_global: boolean;
  has_new_active: boolean;
  active_ai_paused: boolean;
  active_returning_customer: boolean;
  active_can_send?: boolean;
  active_handoff_reason: string | null;
  active_handoff_at: string | null;
  active_ai_resume_at: string | null;
  active_ai_auto_resumed_at: string | null;
  server_time: string;
}

export interface WhatsAppContactMatch {
  contact_id: string;
  name: string | null;
  phone: string | null;
  username: string | null;
}

/** Envio manual. `warning` diz o que ficou pela metade; a recusa 409 traz estes mesmos campos. */
export interface ManualSendResult {
  success: boolean;
  ai_paused: boolean;
  channel_sent: boolean;
  warning?: string;
  sent_parts?: number;
  uncertain?: boolean;
}

const channelAccountId = v.optional(positiveIntegerQuery);

export const conversationRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/channels/:channel/conversations',
    query: v.object({ q: optionalText, cursor: optionalText, channelAccountId }),
    response: responseOf<{ conversations: ConversationSummary[]; next_cursor: string | null }>(),
  }),
  sync: defineRoute({
    method: 'GET',
    path: '/api/channels/:channel/conversations/sync',
    query: v.object({
      active_conversation_id: optionalText,
      last_id: optionalText,
      active_msg_id: optionalText,
      channelAccountId,
    }),
    response: responseOf<ChannelSyncState>(),
  }),
  searchContacts: defineRoute({
    method: 'GET',
    path: '/api/channels/:channel/conversations/contacts',
    query: v.object({ q: optionalText }),
    response: responseOf<{ contacts: WhatsAppContactMatch[] }>(),
  }),
  openContact: defineRoute({
    method: 'POST',
    path: '/api/channels/:channel/conversations/contacts',
    body: openWhatsAppConversationBody,
    response: responseOf<{ conversation_id: string }>(),
  }),
  read: defineRoute({
    method: 'GET',
    path: '/api/channels/:channel/conversations/:id',
    response: responseOf<{ conversation: ConversationSummary }>(),
  }),
  messages: defineRoute({
    method: 'GET',
    path: '/api/channels/:channel/conversations/:id/messages',
    query: v.object({ before: optionalText }),
    response: responseOf<ConversationMessagesPage>(),
  }),
  syncOne: defineRoute({
    method: 'GET',
    path: '/api/channels/:channel/conversations/:id/sync',
    response: responseOf<
      ConversationSyncCounters & ConversationAiState & { returning_customer: number }
    >(),
  }),
  setCustomerStatus: defineRoute({
    method: 'PATCH',
    path: '/api/channels/:channel/conversations/:id/customer-status',
    body: customerStatusBody,
    response: responseOf<{ returning_customer: number }>(),
  }),
  pause: defineRoute({
    method: 'POST',
    path: '/api/channels/:channel/conversations/:id/pause',
    body: pauseConversationBody,
    response: responseOf<{
      success: true;
      ai_paused: boolean;
      handoff_reason: string | null;
      handoff_at: string | null;
    }>(),
  }),
  /** Texto em JSON; no Instagram, também um arquivo no campo `file`. */
  send: defineRoute({
    method: 'POST',
    path: '/api/channels/:channel/conversations/:id/send',
    body: sendConversationMessageBody,
    multipart: true,
    bodyLimit: 64 * 1024,
    response: responseOf<ManualSendResult>(),
  }),
};

/** Foto, áudio ou arquivo de uma mensagem. Responde com o próprio arquivo, não com JSON. */
export const messageMediaRoute = defineRoute({
  method: 'GET',
  path: '/api/media',
  query: v.object({
    msg_id: v.string(),
    w: optionalText,
    attachment: optionalText,
    conversation_id: optionalText,
    channel_account_id: optionalText,
    download: optionalText,
  }),
  response: responseOf<never>(),
});

/** Relógio do servidor: as datas do painel usam essa diferença. */
export const serverTimeRoute = defineRoute({
  method: 'GET',
  path: '/api/time',
  response: responseOf<{ server_time: string; timezone: string }>(),
});
