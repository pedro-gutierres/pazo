import type { WhatsAppContactMatch } from '../../channels/core/conversation-contract';
import type { ConversationAttribution } from '../../crm/tracking-contract';
import type { SupportedChannel } from '../../shared/types';
import { isCrucialTrainingComplete } from '../business/business-readiness';
import { formatConversationItemTime } from '../core/clock';
import {
  activeAiPaused,
  activeChannel,
  activeChannelAccountId,
  activeConversationId,
  activePhone,
  conversations,
  currentAccess,
  currentUser,
  viewOnly,
} from '../core/state';
import type { CrmDetail, FollowupDetail } from '../crm/crm-shared';
import type { ClientConversationSummary } from '../core/client-types';
import { aiResumeWhen } from './ai-resume-when';
import {
  buildAttributionRows,
  type ChatAiUiState,
  type ChatQualificationItem,
  type ChatScreenState,
} from './chat-screen';
import { activeChatChannel } from './chat-context';
import type { ConversationListState, ConversationRow } from './conversation-list-view';
import type { MessageLogState } from './message-log';

export type ImportedContact = WhatsAppContactMatch;

export interface ChatUiState {
  channelReset: boolean;
  channelAccounts: Array<{ id: number; channel: SupportedChannel; label: string }>;
  search: string;
  listStatus: ConversationListState['status'];
  contactSearch: { query: string; results: ImportedContact[] };
  messagesStatus: MessageLogState['status'];
  messageItems: MessageLogState['items'];
  loadingOlder: boolean;
  focusOlderToken: number;
  scrollToken: number;
  keepScroll: boolean;
  draft: string;
  sending: boolean;
  attachment: File | null;
  qualification: ChatQualificationItem[];
  trackingConversation: string | null;
  attribution: ConversationAttribution | null;
  hasConversions: boolean;
  crm: CrmDetail | null;
  followup: FollowupDetail | null;
  mobileDetailsOpen: boolean;
}

export function createInitialChatUi(): ChatUiState {
  return {
    channelReset: false,
    channelAccounts: [],
    search: '',
    listStatus: 'loading',
    contactSearch: { query: '', results: [] },
    messagesStatus: 'idle',
    messageItems: [],
    loadingOlder: false,
    focusOlderToken: 0,
    scrollToken: 0,
    keepScroll: false,
    draft: '',
    sending: false,
    attachment: null,
    qualification: [],
    trackingConversation: null,
    attribution: null,
    hasConversions: false,
    crm: null,
    followup: null,
    mobileDetailsOpen: false,
  };
}

export function isTrainingComplete(channel: SupportedChannel) {
  return isCrucialTrainingComplete(channel);
}

const badgeBase =
  'inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded px-2 text-xs font-medium';
const badgeTones = {
  ai: 'bg-pz-accent-soft text-pz-accent',
  attention: 'bg-pz-attention-soft text-pz-attention',
  danger: 'bg-pz-danger-soft text-pz-danger',
  neutral: 'bg-pz-soft text-pz-muted',
};
const buttonBase =
  'inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50';
const buttonTones = {
  primary: 'border-pz-primary bg-pz-primary text-pz-on-primary hover:bg-pz-primary-hover',
  secondary: 'border-pz-control bg-pz-panel text-pz-ink hover:bg-pz-soft',
  danger: 'border-pz-danger bg-pz-panel text-pz-danger hover:bg-pz-danger-soft',
};
const sideTones = {
  ai: 'font-semibold text-pz-accent',
  attention: 'font-semibold text-pz-attention',
  danger: 'font-semibold text-pz-danger',
};

function chatAiAvailable() {
  const access = currentAccess.value;
  return access?.channels?.[activeChatChannel()]?.can_operate ?? access?.can_operate === true;
}

function statusOf(c: ClientConversationSummary, available: boolean) {
  const ready = available && (activeChatChannel() !== 'instagram' || Boolean(c.can_send));
  if (!ready) return { label: 'IA Desligada', tone: 'danger' } as const;
  if (c.ai_paused !== 0)
    return {
      label: c.handoff_reason ? 'Atendimento humano' : 'IA pausada',
      tone: 'attention',
    } as const;
  return c.reply_scheduled_for != null
    ? ({ label: 'IA respondendo…', tone: 'ai' } as const)
    : ({ label: 'IA ativa', tone: 'ai' } as const);
}

function campaignOf(c: ClientConversationSummary) {
  if (!currentAccess.value?.modules?.tracking) return undefined;
  return (
    c.attribution_campaign ||
    (c.attribution_source === 'meta_instagram'
      ? 'Anúncio no Instagram'
      : c.attribution_source === 'meta_ctwa'
        ? 'Anúncio Meta'
        : undefined)
  );
}

function computeAiUi(
  target: ClientConversationSummary | undefined,
  channel: SupportedChannel,
): ChatAiUiState {
  const paused = activeAiPaused.value;
  const reason = paused ? (target?.handoff_reason ?? null) : null;
  const handoffResume =
    reason && target?.ai_resume_at
      ? `Se ninguém da equipe responder, a IA volta a atender ${aiResumeWhen(target.ai_resume_at)}.`
      : '';
  const resumedAt = paused ? null : target?.ai_auto_resumed_at;
  const recentResume = Boolean(resumedAt) && Date.now() - Date.parse(resumedAt!) < 86_400_000;
  const autoResumeText = recentResume
    ? `Ninguém da equipe respondeu em 12 h depois da transferência, então a IA retomou ${aiResumeWhen(resumedAt!)}. Ela responde à próxima mensagem do contato.`
    : '';

  const disconnected = channel === 'instagram' && Boolean(target) && !target?.can_send;
  const inactive = Boolean(currentAccess.value) && !chatAiAvailable();
  const canManage = currentUser.value?.canManageWorkspace === true;

  let activationNotice: ChatAiUiState['activationNotice'] = null;
  if (target && (disconnected || inactive)) {
    activationNotice = disconnected
      ? {
          title: 'A conta do Instagram está desconectada',
          text: canManage
            ? 'Reconecte a conta para a IA e a equipe voltarem a responder por aqui.'
            : 'Peça a quem administra o negócio para reconectar a conta.',
          nav: 'conexoes/instagram',
          actionLabel: 'Reconectar Instagram',
          canManage,
        }
      : {
          title: 'A IA ainda não responde neste canal',
          text: canManage
            ? 'Faltam etapas em Atendimento. Enquanto isso, você pode responder por aqui.'
            : viewOnly.value
              ? 'Quem cuida do negócio ainda está preparando o atendimento.'
              : 'Faltam etapas em Atendimento, feitas por quem administra o negócio. Enquanto isso, você pode responder por aqui.',
          nav: 'atendimento',
          actionLabel: 'Ir para Atendimento',
          canManage,
        };
  }

  if (!target) {
    return {
      badgeClass: 'hidden',
      badgeText: '',
      toggleClass: 'hidden',
      toggleIcon: null,
      toggleText: 'Carregando…',
      sideTextClass: 'font-semibold text-pz-ink',
      sideText: 'Aguardando seleção',
      showSideToggle: false,
      activationNotice: null,
      handoffReason: null,
      handoffResume: '',
      autoResumeText: '',
    };
  }

  if (disconnected || inactive) {
    return {
      badgeClass: 'hidden',
      badgeText: '',
      toggleClass: 'hidden',
      toggleIcon: null,
      toggleText: 'Carregando…',
      sideTextClass: 'font-semibold text-pz-muted',
      sideText: disconnected ? 'Instagram desconectado' : 'IA ainda não ativada neste canal',
      showSideToggle: false,
      activationNotice,
      handoffReason: reason,
      handoffResume,
      autoResumeText,
    };
  }

  if (canManage && !isTrainingComplete(channel)) {
    return {
      badgeClass: `${badgeBase} ${badgeTones.danger}`,
      badgeText: 'Preencha os dados do negócio',
      toggleClass: `${buttonBase} ${buttonTones.danger}`,
      toggleIcon: 'alert',
      toggleText: 'Preencher informações',
      sideTextClass: sideTones.danger,
      sideText: 'Aguardando dados do negócio',
      showSideToggle: false,
      activationNotice: null,
      handoffReason: reason,
      handoffResume,
      autoResumeText,
    };
  }

  if (paused) {
    const status = reason ? 'Precisa de atendimento humano' : 'IA pausada';
    return {
      badgeClass: `${badgeBase} ${badgeTones.attention}`,
      badgeText: status,
      toggleClass: `${buttonBase} ${buttonTones.primary}`,
      toggleIcon: 'play',
      toggleText: 'Reativar IA',
      sideTextClass: sideTones.attention,
      sideText: status,
      showSideToggle: true,
      activationNotice: null,
      handoffReason: reason,
      handoffResume,
      autoResumeText,
    };
  }

  return {
    badgeClass: `${badgeBase} ${badgeTones.ai}`,
    badgeText: 'IA disponível',
    toggleClass: `${buttonBase} ${buttonTones.secondary}`,
    toggleIcon: 'pause',
    toggleText: 'Pausar IA',
    sideTextClass: sideTones.ai,
    sideText: 'IA disponível nesta conversa',
    showSideToggle: true,
    activationNotice: null,
    handoffReason: reason,
    handoffResume,
    autoResumeText,
  };
}

export function buildChatScreenState(
  ui: ChatUiState,
  cursors: { nextCursor: string | null; olderCursor: number | null },
): ChatScreenState {
  const channel = activeChannel.value;
  const list = conversations.value || [];
  const activeId = activeConversationId.value;
  const target = activeId ? list.find((item) => item.id === activeId) : undefined;
  const search = ui.search.toLowerCase().trim();
  const listStatus = list.length ? 'ready' : ui.listStatus;
  const filtered = list.filter(
    (c) =>
      (c.contact_name || '').toLowerCase().includes(search) ||
      ('@' + (c.contact_username || '')).toLowerCase().includes(search) ||
      (c.external_contact_id || '').includes(search) ||
      (c.last_body || '').toLowerCase().includes(search),
  );
  const contacts =
    !viewOnly.value && channel === 'whatsapp' && search && search === ui.contactSearch.query
      ? ui.contactSearch.results.filter(
          (contact) => !list.some((row) => row.external_contact_id === contact.contact_id),
        )
      : [];
  const channelOptions = ui.channelAccounts
    .filter((item) => item.channel === channel)
    .map(({ id, label }) => ({ id, label }));
  const showAccountBadge = channelOptions.length > 1;
  const available = chatAiAvailable();
  const rows: ConversationRow[] = filtered.map((c) => ({
    id: c.id,
    name: c.contact_name || c.external_contact_id || '',
    time: formatConversationItemTime(c.last_created_at),
    preview: (c.last_body || 'Sem mensagens')
      .replace(/^\[Áudio transcrito\]:\s*/i, 'Áudio: ')
      .replace(/^\[Mensagem apagada pelo cliente\]$/, 'Mensagem apagada pelo cliente'),
    outgoing: c.last_direction === 'out',
    status: statusOf(c, available),
    campaign: campaignOf(c),
    accountLabel: showAccountBadge ? (c.account_label ?? undefined) : undefined,
    selected: c.id === activeId,
  }));

  const phone = target
    ? channel === 'instagram' && target.contact_username
      ? '@' + target.contact_username
      : target.external_contact_id || activePhone.value || ''
    : '';
  const active = target
    ? {
        id: target.id,
        name: target.contact_name || phone || '',
        phone,
        accountLabel: showAccountBadge ? (target.account_label ?? undefined) : undefined,
      }
    : null;

  const modules = currentAccess.value?.modules;
  const trackingEnabled = Boolean(
    activeId && (modules?.tracking || modules?.crm || modules?.followup),
  );
  const showTrackingCard = trackingEnabled && ui.trackingConversation === activeId;
  const trackingVisible = modules?.tracking === true;
  const crmVisible = Boolean(activeId && ui.crm && modules?.crm === true);
  const followupVisible = Boolean(activeId && ui.followup && modules?.followup === true);
  const composerAvailable = Boolean(target && (channel !== 'instagram' || target.can_send));

  return {
    viewOnly: viewOnly.value,
    channel,
    channelReset: ui.channelReset,
    accountFilter: { selected: activeChannelAccountId.value, options: channelOptions },
    search: ui.search,
    totalCount: list.length,
    hasMore: Boolean(cursors.nextCursor),
    list: {
      status: listStatus,
      rows,
      contacts: contacts.map((contact) => ({
        id: contact.contact_id,
        name: contact.name || contact.username || contact.phone || 'Contato do WhatsApp',
        phone: contact.phone ?? undefined,
      })),
      searching: Boolean(search),
    },
    active,
    ai: computeAiUi(target, channel),
    messages: {
      status: ui.messagesStatus,
      channel,
      items: ui.messageItems,
      older: Boolean(cursors.olderCursor && channel === 'whatsapp'),
      loadingOlder: ui.loadingOlder,
      focusOlderToken: ui.focusOlderToken,
    },
    scroll: { token: ui.scrollToken, keepScroll: ui.keepScroll },
    draft: ui.draft,
    sending: ui.sending,
    composerAvailable,
    attachmentName: ui.attachment?.name ?? null,
    qualification: ui.qualification,
    showTrackingCard,
    trackingVisible,
    attributionRows: ui.hasConversions ? buildAttributionRows(ui.attribution, channel) : [],
    crmVisible,
    crm: ui.crm,
    followupVisible,
    followup: ui.followup,
    mobileDetailsOpen: ui.mobileDetailsOpen,
  };
}
