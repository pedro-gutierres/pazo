import type { SupportedChannel } from '../channels/core/channels';
import type { AttributionSource } from '../crm/tracking-contract';
import type {
  BotConfig,
  WhatsAppConnectionStatus,
  WorkspaceSummary,
  TeamMemberSummary,
  TeamInviteSummary,
  ProfessionalRecord,
  ProcedureItem,
  ChannelAttendanceConfig,
} from '../shared/types';

export type {
  BotConfig,
  WhatsAppConnectionStatus,
  WorkspaceSummary,
  TeamMemberSummary,
  TeamInviteSummary,
  ProfessionalRecord,
  ProcedureItem,
  ChannelAttendanceConfig,
};

export interface ClientCurrentUser {
  id?: number;
  userId?: number;
  tenantId?: string;
  email?: string;
  name?: string;
  role?: string;
  canManageWorkspace?: boolean;
  canManageBilling?: boolean;
  workspaceRole?: 'owner' | 'admin' | 'member' | null;
  isOwner?: boolean;
}

export interface ClientConversationSummary {
  id: string;
  patient_phone?: string;
  patient_name?: string | null;
  contact_name?: string | null;
  contact_username?: string | null;
  can_send?: boolean | number;
  contact_wa_id?: string;
  external_contact_id?: string;
  last_body?: string | null;
  last_created_at?: string | null;
  last_direction?: string | null;
  last_status?: string | null;
  last_message?: string | null;
  last_message_at?: string | null;
  unread_count?: number;
  is_paused?: number | boolean;
  ai_paused?: number | boolean;
  reply_scheduled_for?: number | null;
  handoff_reason?: string | null;
  handoff_at?: string | null;
  ai_resume_at?: string | null;
  ai_auto_resumed_at?: string | null;
  channel?: string;
  attribution_source?: AttributionSource | null;
  attribution_campaign?: string | null;
  [key: string]: unknown;
}

export interface ClientMessage {
  id: string | number;
  conversation_id: string;
  direction: 'inbound' | 'outbound';
  sender_type?: 'patient' | 'bot' | 'human';
  content?: string;
  text?: string;
  created_at: string;
  media_type?: string | null;
  media_url?: string | null;
  status?: string;
  [key: string]: unknown;
}

export interface ClientAppointment {
  id: number;
  tenant_id: string;
  patient_name: string;
  patient_phone: string;
  professional_id: number;
  professional_name?: string;
  procedure_name?: string;
  start_time: string;
  end_time: string;
  status:
    | 'scheduled'
    | 'confirmed'
    | 'canceled'
    | 'completed'
    | 'no_show'
    | 'agendado'
    | 'pre_agendado'
    | 'confirmado'
    | 'concluido'
    | 'nao_compareceu'
    | 'cancelado';
  notes?: string | null;
  created_at?: string;
  scheduled_at?: string;
  procedure?: string;
  service_id?: string;
  duration?: string;
  contact_wa_id?: string;
  confirmed_by?: string;
  created_by_name?: string;
  origin_conversation_id?: string;
  origin_channel?: string;
}

export interface ClientScheduleBlock {
  id: number;
  tenant_id: string;
  professional_id?: number | null;
  title: string;
  start_time: string;
  end_time: string;
  all_day?: number;
  reason?: string | null;
}

export interface ClientAccountInfo {
  tenant: {
    id: string;
    name: string;
    slug?: string;
    legal_name?: string | null;
    cnpj?: string | null;
    admin_phone?: string | null;
    responsible_name?: string | null;
    contact_email?: string | null;
    commercial_status?: string;
    plan_tier?: 'free' | 'pro' | 'ultra' | null;
    plan_status?: string;
    subscription_ends_at?: string | null;
    [key: string]: unknown;
  };
  user: ClientCurrentUser;
  workspaces?: WorkspaceSummary[];
}

/** Configuração do negócio carregada no painel. */
export type ClientBusinessConfig = BotConfig & { name?: string; [key: string]: unknown };

export interface ClientDashboardState {
  currentConfig?: ClientBusinessConfig;
  currentUser?: ClientCurrentUser;
  currentWorkspaces?: WorkspaceSummary[];
  currentWorkspace?: WorkspaceSummary | null;
  professionals?: ProfessionalRecord[];
  appointments?: ClientAppointment[];
  whatsappStatus?: WhatsAppConnectionStatus;
  [key: string]: unknown;
}
