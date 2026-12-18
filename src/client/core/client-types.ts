import type { AppointmentItem } from '../../agenda/agenda-contract';
import type { ConversationSummary } from '../../channels/core/conversation-contract';
import type {
  BotConfig,
  CatalogItem,
  ChannelAttendanceConfig,
  ProfessionalRecord,
  TeamInviteSummary,
  TeamMemberSummary,
  WhatsAppConnectionStatus,
  WorkspaceRole,
  WorkspaceSummary,
} from '../../shared/types';

export type {
  BotConfig,
  WhatsAppConnectionStatus,
  WorkspaceSummary,
  TeamMemberSummary,
  TeamInviteSummary,
  ProfessionalRecord,
  CatalogItem,
  ChannelAttendanceConfig,
};

export interface ClientCurrentUser {
  id?: number;
  userId?: number;
  tenantId?: string;
  email?: string;
  name?: string;
  createdAt?: string;
  role?: string;
  canManageWorkspace?: boolean;
  canManageBilling?: boolean;
  workspaceRole?: WorkspaceRole | null;
  isOwner?: boolean;
}

export type ClientConversationSummary = ConversationSummary;

export type ClientAppointment = AppointmentItem;

/** Configuração do negócio carregada no painel. */
export type ClientBusinessConfig = BotConfig & { name?: string };
