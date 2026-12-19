// Tipos compartilhados. Descrevem "que formato têm os dados" em cada parte do sistema.

import type { TeamRole, WorkspaceRole } from './team-roles';
import type { PresetId } from './business-presets';
import type { CatalogPriceType, GrowthAddonId, VerticalId } from './vertical-contract';
import type { NicheAnswers } from './niche-pack-contract';

export type SupportedChannel = 'whatsapp' | 'instagram';

export type BusinessOffering =
  | 'in_person_services'
  | 'online_services'
  | 'physical_products'
  | 'digital_products';

export type CatalogCurrency = 'BRL' | 'USD' | 'EUR';

export interface WorkspaceModules {
  agenda: boolean;
  crm: boolean;
  followup: boolean;
  tracking: boolean;
  health: boolean;
}

export interface Env {
  // Recursos da Cloudflare (ligados em wrangler.jsonc)
  DB: D1Database;
  INBOX: Queue<QueueJob>;
  WA_IMPORT?: Queue<{ objectKey: string }>;
  MEDIA_BUCKET?: R2Bucket;
  AI?: Ai;
  ASSETS?: Fetcher;

  // Segredos (guardados na Cloudflare, nunca no código)
  META_APP_SECRETS: string; // um ou mais "app secrets" da Meta, separados por vírgula
  META_APP_SECRET?: string; // app secret específico para troca OAuth do Embedded Signup (fallback: primeiro item de META_APP_SECRETS)
  WA_VERIFY_TOKEN: string; // frase que você inventa; a Meta devolve na verificação do webhook
  ANTHROPIC_API_KEY: string;
  ANTHROPIC_SUPPORT_API_KEY?: string;
  ELEVENLABS_API_KEY?: string;
  SUPPORT_CLAUDE_MODEL?: string;
  SUPPORT_SIMULATION_MODEL?: string;
  SUPPORT_WHATSAPP?: string; // WhatsApp de atendimento humano indicado pelo suporte da plataforma
  WA_LAB_TOKEN?: string; // token fallback / laboratório da Meta (quando o negócio não tem access_token_enc)
  WA_LAB_PAGE_ID?: string; // Página mandada nos avisos sem clique do número de laboratório (sem Página ligada)
  WA_REVIEW_DEMO?: string; // JSON com tenantId, phoneNumberId, recipient e token da conta de teste
  AUTH_SECRET?: string; // segredo HMAC para sessões (configure via wrangler secret put AUTH_SECRET)
  TOKEN_ENCRYPTION_KEY?: string; // chave dedicada obrigatória para criptografia AES-GCM de tokens por negócio (separada de AUTH_SECRET)

  // Variáveis comuns (wrangler.jsonc ou dashboard)
  GRAPH_VERSION: string;
  CLAUDE_MODEL: string;
  CLAUDE_EFFORT: string;
  /** Modelo das perguntas de criação do negócio (padrão: claude-sonnet-5-5). */
  ELEVENLABS_VOICE_ID?: string;
  ELEVENLABS_MODEL_ID?: string;
  SUPERADMIN_EMAILS?: string; // lista separada por vírgula de e-mails autorizados no /admin
  META_APP_ID?: string; // App ID público da Meta para inicializar o SDK JS (Embedded Signup)
  META_IG_CONFIG_ID?: string; // configuração do Login Unificado compatível com o Login do Instagram (contas sem Página)
  META_IG_PAGE_CONFIG_ID?: string; // configuração com Página vinculada e pages_show_list (login pelo Facebook)
  META_IG_REDIRECT_URI?: string;
  IG_VERIFY_TOKEN?: string;
  WA_SIGNUP_WORKSPACES?: string;
  META_EMBEDDED_CONFIG_ID?: string; // Configuration ID do Facebook Login for Business (WhatsApp Embedded Signup)
  STRIPE_ENABLED?: string;
  STRIPE_ENVIRONMENT?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_PUBLISHABLE_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRO_MONTHLY_PRICE_ID?: string;
  STRIPE_PRO_YEARLY_PRICE_ID?: string;
  STRIPE_ULTRA_MONTHLY_PRICE_ID?: string;
  STRIPE_ULTRA_YEARLY_PRICE_ID?: string;
  STRIPE_TEST_ENTITLEMENTS?: string;
  BILLING_EMAIL_API_KEY?: string;
  BILLING_EMAIL_FROM?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  APP_BASE_DOMAIN?: string;

  // Integrações (cada serviço só aparece no painel quando as variáveis dele existem)
  MP_CLIENT_ID?: string; // app do Pazo no Mercado Pago (OAuth)
  MP_CLIENT_SECRET?: string;
  MP_WEBHOOK_SECRET?: string; // assinatura dos avisos do Mercado Pago
  MP_PLATFORM_ID?: string; // identificação do Pazo no Programa de Parcerias do Mercado Pago
  GOOGLE_OAUTH_CLIENT_ID?: string; // app do Pazo no Google Cloud (Google Agenda)
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
}

// Payload externo normalizado de uma mensagem recebida do WhatsApp antes de resolver a conta interna.
export interface WhatsAppInboundMessage {
  channel: 'whatsapp';
  wabaId?: string;
  phoneNumberId: string; // número do negócio que recebeu (chave de roteamento)
  from: string; // telefone ou BSUID do contato
  fromUserId?: string;
  contactName?: string;
  contactUsername?: string;
  waMessageId: string;
  type: string; // "text", "image", "audio", "voice"...
  text: string | null; // texto ou legenda da imagem
  mediaId?: string; // ID da mídia na Meta Cloud API (para baixar áudio/imagem)
  mimeType?: string; // mime type informado no webhook
  timestamp?: number;
  referral?: WhatsAppReferral;
}

/** Referência interna de conexão propagada entre webhook, fila e entrega (nunca guarda token/PIN). */
export interface ChannelConnectionRef {
  tenantId: string;
  channelAccountId: number;
  connectionVersion: number;
  channel: SupportedChannel;
}

// Uma mensagem recebida do contato, já "limpa", que viaja pela fila.
export interface InboundJob extends WhatsAppInboundMessage {
  tenantId?: string;
  channelAccountId?: number;
  connectionVersion?: number;
  traceId?: string;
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
  channel: 'whatsapp';
  kind: 'reply';
  tenantId: string;
  channelAccountId?: number;
  connectionVersion?: number;
  aiVersion?: number;
  conversationId: string;
  triggerMessageId: number;
  phoneNumberId: string;
  from: string;
  contactName?: string;
  traceId?: string;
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
  referral?: { adId: string; title?: string };
  /** Mensagem enviada pela conta do negócio (app do Instagram ou o próprio Pazo). */
  echo?: true;
  replyToExternalId?: string;
  /** O contato apagou esta mensagem no Instagram: o conteúdo some do Pazo. */
  unsent?: true;
}

export type InstagramConnectionRef = Omit<ChannelConnectionRef, 'channel'> & {
  channel: 'instagram';
};

export type InstagramInboundJob = InstagramMessage & InstagramConnectionRef & { traceId?: string };

export interface InstagramReplyJob extends InstagramConnectionRef {
  channel: 'instagram';
  kind: 'reply';
  conversationId: string;
  triggerMessageId: number;
  externalAccountId: string;
  externalContactId: string;
  aiVersion?: number;
  traceId?: string;
}

export type ChannelInboundJob = InboundJob | InstagramInboundJob;
export type ChannelReplyJob = WhatsAppReplyJob | InstagramReplyJob;
export type QueueJob = ChannelInboundJob | ChannelReplyJob;

/** Conexão atual do WhatsApp de um negócio: linha conectada de `channel_accounts` (dono: channels). */
export interface WhatsAppAccount {
  account_id: number;
  tenant_id: string;
  phone_number_id: string;
  waba_id: string | null;
  access_token_enc: string | null;
  display_phone: string | null;
  verified_name: string | null;
  connected_at: string | null;
  diagnosed_at: string | null;
  connection_mode: 'cloud' | 'coexistence' | null;
  registration_pin_enc: string | null;
  /** Geração da conexão: muda a cada conexão nova ou desconexão. */
  generation: number;
  health_status: 'unknown' | 'connected' | 'disconnected' | 'error';
  health_error: string | null;
  health_updated_at: string | null;
  health_failures: number;
  alert_sent_at: string | null;
  ai_enabled: number;
  ai_version: number;
}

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
  /** Modelo do negócio: única fonte da estrutura (motores e páginas de oferta). */
  preset_id: PresetId;
  /** Motor principal, derivado de `preset_id` (coluna gerada). */
  vertical: VerticalId;
  niche_template?: string | null;
  addons?: GrowthAddonId[];
  addons_snapshot?: string;
  agenda_ready_at?: string | null;
  agenda_reviewed_at?: string | null;
  schedule_mode?: 'pazo' | 'dedicated' | 'external_manual' | 'request' | null;
  subscription_ends_at?: string | null;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  billing_event_at?: string | null;
  billing_status?: string | null;
  renewal_canceled_at?: string | null;
  id: string;
  name: string;
  business_profile: string; // JSON em texto; veja BotConfig (apenas perfil do negócio)
  active: number;
  /** Conexão atual do WhatsApp (`whatsapp_accounts`), lida junto com o negócio. */
  whatsapp: WhatsAppAccount | null;
  /** Itens do catálogo (`catalog_items`), lidos junto com o negócio. */
  catalog: StoredCatalogItem[];
  active_people_count: number;
  /** Snapshot JSON cru de `catalog_items` para travas otimistas no SQL. */
  catalog_snapshot: string;
  /** Configurações de transporte por conta (`channel_settings`), lidas junto com o negócio. */
  account_settings: Record<number, ChannelAccountSettings>;
  /** Snapshot JSON das configurações de transporte por conta para travas otimistas no SQL. */
  channels_snapshot: string;
  /** Configuração comum usada na resposta e na revisão de ativação. */
  attendance_settings_snapshot?: string | null;
  attendance_selection_snapshot?: string | null;
  addon_attendance_snapshots?: Partial<Record<VerticalId, Record<string, unknown>>>;
  legal_name?: string | null;
  cnpj?: string | null;
  admin_phone?: string | null;
  responsible_name?: string | null;
  contact_email?: string | null;
  monthly_responses_limit?: number | null;
  created_at?: string;
  plan_status?: 'active' | 'past_due' | 'canceled' | string;
  billing_cycle?: 'monthly' | 'yearly' | string | null;
}

/** Linha base de `tenants` (com plano) sem as subconsultas de conexão, catálogo e canais. */
export type TenantRow = Omit<
  Tenant,
  | 'whatsapp'
  | 'catalog'
  | 'catalog_snapshot'
  | 'active_people_count'
  | 'account_settings'
  | 'channels_snapshot'
  | 'attendance_settings_snapshot'
  | 'attendance_selection_snapshot'
  | 'addon_attendance_snapshots'
  | 'addons'
  | 'addons_snapshot'
>;

export type { TeamRole, WorkspaceRole };

export interface WorkspaceSummary {
  id: string;
  slug: string;
  name: string;
  public_name?: string | null;
  preset_id?: PresetId;
  vertical?: VerticalId;
  niche_template?: string | null;
  addons?: GrowthAddonId[];
  is_owner: boolean;
  role: WorkspaceRole;
  team_structure?: BusinessTeamStructure | null;
  modules: WorkspaceModules;
  owner_name?: string;
  owner_email?: string;
  wa_configured: boolean;
  display_phone?: string | null;
  created_at: string;
}

export interface AccountTeamRecord {
  id: string;
  owner_user_id: number;
  name: string;
  slug: string;
  created_at: string;
  updated_at: string;
}

export interface TeamMemberSummary {
  id: string;
  user_id: number;
  name: string;
  email: string;
  role: TeamRole;
  all_workspaces: boolean;
  workspace_ids: string[];
  created_at: string;
}

export interface TeamInviteSummary {
  id: string;
  name: string;
  email: string;
  role: TeamRole;
  all_workspaces: boolean;
  workspace_ids: string[];
  expires_at: string;
  created_at: string;
}

export interface PortalContextSummary {
  kind: 'main' | 'team';
  teamId?: string;
  teamName?: string;
  teamSlug?: string;
  teamRole?: WorkspaceRole | null;
}

export interface WhatsAppConnectionStatus {
  configured: boolean;
  health_status: 'unknown' | 'connected' | 'disconnected' | 'error';
  phone_number_id: string | null;
  waba_id: string | null;
  has_custom_token: boolean;
  token_source: 'custom_encrypted' | 'lab_fallback' | 'none';
  display_phone_number: string | null;
  verified_name: string | null;
  connected_at: string | null;
  webhook_url: string;
  verify_token_configured: boolean;
  app_secrets_configured: boolean;
  connection_mode?: 'cloud' | 'coexistence' | null;
  has_registration_pin?: boolean;
  can_reveal_pin?: boolean;
  pending_signup_id?: string | null;
  sync?: { kind: string; status: string; progress: number }[];
  embedded_signup: {
    enabled: boolean;
    app_id: string | null;
    config_id: string | null;
    graph_version: string;
    missing_env: string[];
  };
}

export type OfferKind = 'physical' | 'digital' | 'service';

export type ServiceModality = 'presencial' | 'online' | 'ambos';

export interface CatalogItem {
  id?: string;
  vertical?: VerticalId;
  name: string;
  checked: boolean;
  duration?: string;
  price?: string;
  price_cents?: number | null;
  price_type?: CatalogPriceType;
  currency?: CatalogCurrency;
  photo_media_id?: string | null;
  note?: string;
  category?: string;
  kind?: OfferKind;
  pricing?: 'paid' | 'free';
  modality?: ServiceModality;
  checkout_url?: string;
  no_checkout_url?: boolean;
  /** Sinal cobrado antes, em % do preço (1–100); ausente = sem sinal. */
  deposit_percent?: number;
  payment_methods?: string[];
  payment_instructions?: string;
  /** Retorno: depois de quantos dias chamar o cliente de novo (1–730); ausente = sem retorno. */
  return_after_days?: number;
  fulfillment?: string;
  /** Perguntas de coleta do serviço sob orçamento (vertical `quotes`). */
  questions?: string[];
  /** Chave estável da sugestão do pacote de nicho quando o item nasceu de uma sugestão. */
  suggestion_key?: string;
}

export type StoredCatalogItem = CatalogItem & { id: string };

export interface ChannelAccountSettings {
  channelAccountId: number;
  typing_indicator: boolean;
  revision: number | null;
}

export interface ChannelAttendanceConfig {
  channelAccountId?: number;
  typing_indicator?: boolean;
  revision?: number | null;
}

export type BusinessTeamStructure = 'solo' | 'team';
export type BusinessHoursMode = 'scheduled' | 'always';
export type SoloIdentityMode = 'personal' | 'brand';

export interface BotConfig {
  schedule_days?: Array<{
    day: number;
    enabled: boolean;
    startHour: string;
    startMinute: string;
    endHour: string;
    endMinute: string;
  }>;
  business_name: string;
  /** Uma ou duas frases sobre o que o negócio faz; abre o contexto do negócio no prompt. */
  business_description?: string;
  team_structure?: BusinessTeamStructure;
  solo_identity_mode?: SoloIdentityMode;
  presentation_person_id?: number | null;
  responsible_person_id?: number | null;
  offerings?: BusinessOffering[];
  service_location_details?: string;
  /** Área de entrega, prazo e frete dos produtos físicos. */
  delivery_details?: string;
  hours_mode?: BusinessHoursMode;
  online_service_details?: string;
  solo_profile_name?: string;
  solo_break_enabled?: boolean;
  solo_break_start?: string;
  solo_break_end?: string;
  address?: string;
  parking?: string;
  hours?: string;
  holiday_service?: boolean;
  delay_tolerance?: string;
  allow_professional_choice?: boolean;
  /** Respostas às perguntas do nicho (`src/shared/niche-packs.ts`), limpas pelo pacote. */
  niche_answers?: NicheAnswers;
  /** Por onde os clientes falam com o negócio, escolhido nos primeiros passos. */
  contact_channels?: SupportedChannel | 'both';
}

export interface ProfessionalRecord {
  id: number;
  tenant_id: string;
  name: string;
  cro_crm: string | null;
  working_days: string; // JSON array de dias 0..6
  start_hour: string; // HH:MM
  end_hour: string; // HH:MM
  break_start: string | null;
  break_end: string | null;
  daily_hours_json?: string | null;
  catalog_scope_json?: string | null;
  roles_json?: string | null;
  roles?: ('resource' | 'handoff')[];
  has_schedule?: boolean;
  color: string;
  active: number;
  created_at: string;
}
