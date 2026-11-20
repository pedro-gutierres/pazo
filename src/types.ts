// Tipos compartilhados. Descrevem "que formato têm os dados" em cada parte do sistema.

export interface Env {
  // Recursos da Cloudflare (ligados em wrangler.jsonc)
  DB: D1Database;
  INBOX: Queue<QueueJob>;
  MEDIA_BUCKET?: R2Bucket;
  AI?: Ai;
  ASSETS?: Fetcher;

  // Segredos (guardados na Cloudflare, nunca no código)
  META_APP_SECRETS: string; // um ou mais "app secrets" da Meta, separados por vírgula
  META_APP_SECRET?: string; // app secret específico para troca OAuth do Embedded Signup (fallback: primeiro item de META_APP_SECRETS)
  WA_VERIFY_TOKEN: string;  // frase que você inventa; a Meta devolve na verificação do webhook
  ANTHROPIC_API_KEY: string;
  ANTHROPIC_SUPPORT_API_KEY?: string;
  ELEVENLABS_API_KEY?: string;
  SUPPORT_CLAUDE_MODEL?: string;
  SUPPORT_SIMULATION_MODEL?: string;
  WA_LAB_TOKEN?: string;    // token fallback / laboratório da Meta (quando a clínica não tem access_token_enc)
  AUTH_SECRET?: string;     // segredo HMAC para sessões (configure via wrangler secret put AUTH_SECRET)
  TOKEN_ENCRYPTION_KEY?: string; // chave opcional para criptografia AES-GCM de tokens por clínica (fallback: AUTH_SECRET)

  // Variáveis comuns (wrangler.jsonc ou dashboard)
  GRAPH_VERSION: string;
  CLAUDE_MODEL: string;
  CLAUDE_EFFORT: string;
  ELEVENLABS_VOICE_ID?: string;
  ELEVENLABS_MODEL_ID?: string;
  SUPERADMIN_EMAILS?: string; // lista separada por vírgula de e-mails autorizados no /admin
  META_APP_ID?: string;       // App ID público da Meta para inicializar o SDK JS (Embedded Signup)
  META_IG_CONFIG_ID?: string;
  META_IG_REDIRECT_URI?: string;
  IG_VERIFY_TOKEN?: string;
  META_EMBEDDED_CONFIG_ID?: string; // Configuration ID do Facebook Login for Business (WhatsApp Embedded Signup)
  PADDLE_ENABLED?: string;
  PADDLE_ENVIRONMENT?: string;
  PADDLE_API_KEY?: string;
  PADDLE_WEBHOOK_SECRET?: string;
  PADDLE_CLIENT_TOKEN?: string;
  PADDLE_PRO_MONTHLY_PRICE_ID?: string;
  PADDLE_PRO_YEARLY_PRICE_ID?: string;
  PADDLE_ULTRA_MONTHLY_PRICE_ID?: string;
  PADDLE_ULTRA_YEARLY_PRICE_ID?: string;
  PADDLE_SANDBOX_ENTITLEMENTS?: string;
  BILLING_EMAIL_API_KEY?: string;
  BILLING_EMAIL_FROM?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
}

// Uma mensagem recebida do paciente, já "limpa", que viaja pela fila.
export interface InboundJob {
  channel?: 'whatsapp';
  phoneNumberId: string; // número da clínica que recebeu (chave de roteamento)
  from: string;          // número do paciente
  contactName?: string;
  waMessageId: string;
  type: string;          // "text", "image", "audio", "voice"...
  text: string | null;   // texto ou legenda da imagem
  mediaId?: string;      // ID da mídia na Meta Cloud API (para baixar áudio/imagem)
  mimeType?: string;     // mime type informado no webhook
  timestamp?: number;
  referral?: WhatsAppReferral;
}

export interface WhatsAppReferral {
  source_url?: string;
  source_id?: string;
  source_type?: string;
  headline?: string;
  body?: string;
  media_type?: string;
  ctwa_clid?: string;
}

export interface WhatsAppReplyJob {
  channel?: 'whatsapp';
  kind: 'reply';
  tenantId: string;
  conversationId: string;
  triggerMessageId: number;
  phoneNumberId: string;
  from: string;
  contactName?: string;
}

export interface InstagramAttachment {
  type: 'image' | 'audio';
  url: string;
}

export interface InstagramMessage {
  channel: 'instagram';
  externalAccountId: string;
  externalContactId: string;
  externalMessageId: string;
  timestampMs: number;
  text: string | null;
  attachments: InstagramAttachment[];
}

export interface InstagramConnectionRef {
  tenantId: string;
  channelAccountId: number;
  connectionVersion: number;
}

export type InstagramInboundJob = InstagramMessage & InstagramConnectionRef;

export interface InstagramReplyJob extends InstagramConnectionRef {
  channel: 'instagram';
  kind: 'reply';
  conversationId: string;
  triggerMessageId: number;
  externalAccountId: string;
  externalContactId: string;
}

export type ChannelInboundJob = InboundJob | InstagramInboundJob;
export type ChannelReplyJob = WhatsAppReplyJob | InstagramReplyJob;
export type QueueJob = ChannelInboundJob | ChannelReplyJob;

export interface Tenant {
  slug?: string | null;
  owner_user_id?: number | null;
  plan_offer_id?: string | null;
  quota_anchor_at?: string | null;
  quota_bridge_at?: string | null;
  paid_transaction_id?: string | null;
  billing_next_at?: string | null;
  paid_access_revoked?: number;
  active_offer?: string | null;
  free_offer?: string | null;
  plan_tier?: 'free' | 'pro' | 'ultra' | null;
  subscription_starts_at?: string | null;
  plan_price_id?: string | null;
  auto_renew?: number;
  commercial_status?: 'free' | 'active' | 'ended';
  modules_json?: string;
  agenda_ready_at?: string | null;
  agenda_reviewed_at?: string | null;
  schedule_mode?: 'pazo' | 'dedicated' | 'external_manual' | 'request' | null;
  whatsapp_diagnosed_at?: string | null;
  whatsapp_ai_enabled?: number;
  whatsapp_ai_version?: number;
  subscription_ends_at?: string | null;
  paddle_customer_id?: string | null;
  paddle_subscription_id?: string | null;
  billing_event_at?: string | null;
  billing_status?: string | null;
  renewal_canceled_at?: string | null;
  id: string;
  name: string;
  phone_number_id: string;
  waba_id: string | null;
  access_token_enc: string | null;
  bot_config: string; // JSON em texto; veja BotConfig
  active: number;
  legal_name?: string | null;
  cnpj?: string | null;
  admin_phone?: string | null;
  responsible_name?: string | null;
  contact_email?: string | null;
  wa_display_phone?: string | null;
  wa_verified_name?: string | null;
  wa_connected_at?: string | null;
  wa_health_status?: 'unknown' | 'connected' | 'disconnected' | 'error';
  wa_health_failures?: number;
  wa_health_updated_at?: string | null;
  wa_health_error?: string | null;
  monthly_responses_limit?: number | null;
  created_at?: string;
  plan_status?: "active" | "past_due" | "canceled" | string;
  billing_cycle?: "monthly" | "yearly" | string | null;
}

export type WorkspaceRole = "owner" | "admin" | "member";

export interface WorkspaceSummary {
  id: string;
  slug: string;
  name: string;
  is_owner: boolean;
  role: WorkspaceRole;
  modules: import('./workspace-modules').WorkspaceModules;
  owner_name?: string;
  owner_email?: string;
  wa_configured: boolean;
  display_phone?: string | null;
  created_at: string;
}

export interface WorkspaceMemberItem {
  id: number;
  user_id: number;
  name: string;
  email: string;
  role: "owner" | "admin" | "member";
  created_at: string;
}

export interface ClinicWhatsAppStatus {
  configured: boolean;
  phone_number_id: string | null;
  raw_phone_number_id: string;
  waba_id: string | null;
  has_custom_token: boolean;
  token_source: "custom_encrypted" | "custom_plain" | "lab_fallback" | "none";
  display_phone_number: string | null;
  verified_name: string | null;
  connected_at: string | null;
  webhook_url: string;
  verify_token_configured: boolean;
  app_secrets_configured: boolean;
  embedded_signup: {
    enabled: boolean;
    app_id: string | null;
    config_id: string | null;
    graph_version: string;
    missing_env: string[];
  };
}

export type OfferKind = 'physical' | 'digital' | 'service';

export interface ProcedureItem {
  name: string;
  checked: boolean;
  duration?: string;
  price?: string;
  note?: string;
  category?: string;
  kind?: OfferKind;
}

export interface CustomProcedure {
  name: string;
  category?: string;
  duration?: string;
  price?: string;
  note?: string;
}

export interface InitialConsultationConfig {
  duration?: string;
  price?: string;
  details?: string;
}

// O que cada clínica configura (fica em tenants.bot_config)
export type AttendanceObjective = 'schedule' | 'qualify_handoff' | 'sell_link' | 'support_triage';

export interface ChannelAttendanceConfig {
  tone?: string;
  voice_replies?: boolean;
  voice_id?: string;
  objective?: AttendanceObjective;
  conversion_url?: string;
  conversion_guidance?: string;
  handoff_rules?: string;
  advanced_prompt?: string;
  response_delay_seconds?: number;
  split_messages?: boolean;
  price_strategy?: string;
  prices_note?: string;
  unfilled_fallback?: string;
  send_secondary_contact_on_finish?: boolean;
  message_style?: string;
  emoji_style?: string;
  booking_guidance?: string;
  custom_instructions?: string;
}

export interface BotConfig {
  qualification_questions?: string[];
  objections?: Array<{ trigger: string; response: string }>;
  faq_items?: Array<{ question: string; answer: string }>;
  schedule_days?: Array<{day:number;enabled:boolean;startHour:string;startMinute:string;endHour:string;endMinute:string}>;
  clinic_name: string;
  doctor_name?: string;
  doctor_cro?: string;
  specialties?: string[];
  procedures?: string[];
  procedure_items?: ProcedureItem[];
  custom_procedures?: CustomProcedure[];
  initial_consultation?: InitialConsultationConfig;
  payment_methods?: string;
  insurance?: string;
  address?: string;
  parking?: string;
  hours?: string;
  holiday_service?: boolean;
  delay_tolerance?: string;
  emergency_contact?: string;
  clinical_rules?: string;
  extra?: string; // qualquer regra específica da clínica
  channels?: Record<string, ChannelAttendanceConfig | undefined>;
}

export interface ProfessionalRecord {
  id: number;
  tenant_id: string;
  name: string;
  specialty: string | null;
  cro_crm: string | null;
  working_days: string; // JSON array de dias 0..6
  start_hour: string;   // HH:MM
  end_hour: string;     // HH:MM
  break_start: string | null;
  break_end: string | null;
  procedures_json: string; // JSON array de nomes de procedimentos
  color: string;
  active: number;
  created_at: string;
}

export type { UserRecord } from './db';
