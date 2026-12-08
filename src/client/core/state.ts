import { batch, effect, type ReadonlySignal, signal } from '@preact/signals';
import type { ProfessionalRecord, StoredCatalogItem } from '../../shared/types';
import { isVerticalId, verticalUsesChannelRules } from '../../shared/vertical-contract';
import type {
  ClientAppointment,
  ClientBusinessConfig,
  ClientConversationSummary,
} from './client-types';
import { dashboardContext } from './context';

export type ChatChannel = import('../../shared/types').SupportedChannel;

export type SidebarWorkspace = Pick<
  import('../../shared/types').WorkspaceSummary,
  'id' | 'slug' | 'name' | 'is_owner' | 'role' | 'team_structure'
>;

/** Negócios da conta, como `GET /api/workspaces` devolve. */
export const availableWorkspaces = signal<SidebarWorkspace[] | null>(null);

/**
 * Negócio que responde pelo Plano: o aberto, quando é do titular, ou o primeiro dele na Conta.
 * O plano é do titular; qualquer negócio dele serve de endereço para a cobrança.
 */
export function billingWorkspaceSlug(): string | null {
  const selected = dashboardContext?.workspaceSlug;
  const owned = availableWorkspaces.value?.filter((workspace) => workspace.is_owner) ?? [];
  if (selected) return owned.some((ws) => ws.slug === selected) ? selected : null;
  return owned[0]?.slug ?? null;
}

/** Canal aberto em Conversas. Troque só por `setActiveChannel`, que avança `channelRevision`. */
const channel = signal<ChatChannel>('whatsapp');
export const attendanceChannel = signal<ChatChannel>('whatsapp');
export const activeChannel: ReadonlySignal<ChatChannel> = channel;
const revision = signal(0);
/** Muda a cada troca de canal: respostas pedidas antes da troca são descartadas. */
export const channelRevision: ReadonlySignal<number> = revision;

export function setActiveChannel(next: ChatChannel) {
  if (next === channel.value) return;
  batch(() => {
    revision.value++;
    channel.value = next;
  });
}

// Conversa aberta em Conversas e marcadores do polling.
export const conversations = signal<ClientConversationSummary[]>([]);
export const activeConversationId = signal<string | null>(null);
export const activePhone = signal<string | null>(null);
export const activeAiPaused = signal(false);
/** Maior id de mensagem já visto em qualquer conversa do canal. */
export const highestKnownMsgId = signal(0);
/** Maior id de mensagem já exibido na conversa aberta. */
export const highestActiveMsgId = signal(0);

/** Configuração do negócio aberto; `null` até a primeira carga. */
export const currentConfig = signal<ClientBusinessConfig | null>(null);
/** Itens do catálogo do negócio aberto (carregados pelo Catálogo ou Profissionais). */
export const currentCatalog = signal<StoredCatalogItem[]>([]);

/** Agendamentos e profissionais do negócio aberto. */
export const appointments = signal<ClientAppointment[]>([]);
export const professionals = signal<ProfessionalRecord[]>([]);

export const currentUser = signal<
  | (import('./client-types').ClientCurrentUser & { slug?: string; activeWorkspaceSlug?: string })
  | null
>(null);
export const currentAccess = signal<
  import('../../account/workspace-contract').WorkspaceAccess | null
>(null);

export function usesBusinessAttendance() {
  const vertical = currentAccess.value?.vertical;
  return isVerticalId(vertical) && !verticalUsesChannelRules(vertical);
}

export const sidebarWorkspaceOpen = signal(false);

export const sidebarCollapsed = signal(false);
export const sidebarMobileOpen = signal(false);
export const sidebarPage = signal<{ title: string; tab: string; view: string } | null>(null);
export const sidebarVisibility = signal<{ canManage: boolean; hiddenTabs: Set<string> } | null>(
  null,
);
export const sidebarPendingAttendance = signal(0);
export const sidebarPendingPayments = signal(0);
export const sidebarOnboardingNotice = signal('');
export const sidebarSettingsWarning = signal('');

export const teamStructure = signal<'solo' | 'team' | null>(null);

export function workspaceTeamStructure(): 'solo' | 'team' | null {
  const structure = currentAccess.value?.team_structure ?? currentConfig.value?.team_structure;
  return structure === 'solo' || structure === 'team' ? structure : null;
}

export function syncTeamStructure() {
  const next = workspaceTeamStructure();
  if (teamStructure.value !== next) teamStructure.value = next;
}

effect(() => {
  syncTeamStructure();
});
