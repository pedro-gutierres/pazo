import { isCrucialTrainingComplete, goToTrainingAndHighlightMissing } from './business/readiness';
import { applyCommercialLocks } from './onboarding-page';
import { dashboardContext } from './core/context';
import { effect } from '@preact/signals';
import { h } from 'preact';
import type { SupportedChannel } from '../channels/core/channels';
import type { ConversationAttribution, ConversationConversions } from '../crm/tracking-contract';
import { chatApi } from './chat-api';
import { aiResumeWhen } from './chat/ai-resume-when';
import {
  buildAttributionRows,
  type ChatAiUiState,
  type ChatQualificationItem,
  ChatScreen,
  type ChatScreenActions,
  type ChatScreenState,
} from './chat/chat-screen';
import { activeChatChannel } from './chat/context';
import type { ConversationListState, ConversationRow } from './chat/conversation-list-view';
import type { MessageLogState } from './chat/message-log';
import {
  bindImageLightbox,
  buildMessageLogItems,
  type ChatMessage,
  closeImageLightbox,
  combineMessages,
  openImageLightbox,
} from './chat/messages';
import { mountScreen } from './components';
import { registerChatHooks } from './core/chat-hooks';
import { formatConversationItemTime, syncServerTime } from './core/clock';
import { showToast } from './core/feedback';
import { selectNavigationTab } from './core/router';
import {
  activeAiPaused,
  activeChannel,
  activeConversationId,
  activePhone,
  channelRevision,
  conversations,
  currentUser,
  highestActiveMsgId,
  highestKnownMsgId,
  setActiveChannel,
  currentAccess,
} from './core/state';
import { type CrmDetail, type FollowupDetail, workspaceApi } from './crm/crm-shared';
import type { ClientConversationSummary } from './types';
import { reportError } from './core/report';

export interface ImportedContact {
  contact_id: string;
  name: string | null;
  phone: string | null;
  username: string | null;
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

let listRequest = 0;
let selectionRequest = 0;
let loadedAdditionalPages = false;
let nextCursor: string | null = null;
let listQuery = '';
let listWorkspace: string | undefined;
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let contactSearchTimer: ReturnType<typeof setTimeout> | undefined;

let olderMessages: ChatMessage[] = [];
let currentMessages: ChatMessage[] = [];
let olderCursor: number | null = null;

const ui = {
  channelReset: false,
  search: '',
  listStatus: 'loading' as ConversationListState['status'],
  contactSearch: { query: '', results: [] as ImportedContact[] },
  messagesStatus: 'idle' as MessageLogState['status'],
  messageItems: [] as MessageLogState['items'],
  loadingOlder: false,
  focusOlderToken: 0,
  scrollToken: 0,
  keepScroll: false,
  draft: '',
  sending: false,
  attachment: null as File | null,
  qualification: [] as ChatQualificationItem[],
  trackingConversation: null as string | null,
  attribution: null as ConversationAttribution | null,
  hasConversions: false,
  crm: null as CrmDetail | null,
  followup: null as FollowupDetail | null,
  mobileDetailsOpen: false,
};

function normalizeConversation(row: ClientConversationSummary) {
  return {
    ...row,
    contact_wa_id: row.external_contact_id,
    last_status: row.last_status || 'received',
  };
}

function updateConversation(id: string, changes: Partial<ClientConversationSummary>) {
  conversations.value = conversations.value.map((item) =>
    item.id === id ? { ...item, ...changes } : item,
  );
}

function chatAiAvailable() {
  const access = currentAccess.value;
  return access?.channels?.[activeChatChannel()]?.can_operate ?? access?.can_operate === true;
}

function isTrainingComplete(channel: SupportedChannel) {
  return isCrucialTrainingComplete(channel);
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
          nav: 'instagram-conexao',
          actionLabel: 'Reconectar Instagram',
          canManage,
        }
      : {
          title: 'A IA ainda não responde neste canal',
          text: canManage
            ? 'Faltam etapas na Ativação. Enquanto isso, você pode responder por aqui.'
            : 'Faltam etapas na Ativação, feitas por quem administra o negócio. Enquanto isso, você pode responder por aqui.',
          nav: 'ativacao',
          actionLabel: 'Ir para Ativação',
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

function buildState(): ChatScreenState {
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
      (c.contact_wa_id || '').includes(search) ||
      (c.last_body || '').toLowerCase().includes(search),
  );
  const contacts =
    channel === 'whatsapp' && search && search === ui.contactSearch.query
      ? ui.contactSearch.results.filter(
          (contact) => !list.some((row) => row.external_contact_id === contact.contact_id),
        )
      : [];
  const available = chatAiAvailable();
  const rows: ConversationRow[] = filtered.map((c) => ({
    id: c.id,
    name: c.contact_name || c.contact_wa_id || c.external_contact_id || '',
    time: formatConversationItemTime(c.last_created_at),
    preview: (c.last_body || 'Sem mensagens').replace(/^\[Áudio transcrito\]:\s*/i, 'Áudio: '),
    outgoing: c.last_direction === 'out',
    status: statusOf(c, available),
    campaign: campaignOf(c),
    selected: c.id === activeId,
  }));

  const phone = target
    ? channel === 'instagram' && target.contact_username
      ? '@' + target.contact_username
      : target.external_contact_id || target.contact_wa_id || activePhone.value || ''
    : '';
  const active = target ? { id: target.id, name: target.contact_name || phone || '', phone } : null;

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
    channel,
    channelReset: ui.channelReset,
    search: ui.search,
    totalCount: list.length,
    hasMore: Boolean(nextCursor),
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
      older: Boolean(olderCursor && channel === 'whatsapp'),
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

function draw() {
  const root = document.getElementById('chatRoot');
  if (!root) return;
  mountScreen(root, h(ChatScreen, { state: buildState(), actions }));
}

function resetMessageHistory() {
  olderMessages = [];
  currentMessages = [];
  olderCursor = null;
}

function resetTracking() {
  ui.trackingConversation = null;
  ui.attribution = null;
  ui.hasConversions = false;
  ui.crm = null;
  ui.followup = null;
  ui.mobileDetailsOpen = false;
}

function resetChatChannel(channel: SupportedChannel) {
  nextCursor = null;
  loadedAdditionalPages = false;
  selectionRequest++;
  clearTimeout(searchTimer);
  listQuery = '';
  ui.channelReset = true;
  ui.search = '';
  ui.contactSearch = { query: '', results: [] };
  clearTimeout(contactSearchTimer);
  resetMessageHistory();
  setActiveChannel(channel);
  conversations.value = [];
  activeConversationId.value = null;
  activePhone.value = null;
  activeAiPaused.value = false;
  highestKnownMsgId.value = 0;
  highestActiveMsgId.value = 0;
  ui.draft = '';
  ui.attachment = null;
  closeImageLightbox();
  ui.qualification = [];
  resetTracking();
  ui.messagesStatus = 'idle';
  ui.messageItems = [];
  ui.loadingOlder = false;
  ui.listStatus = 'loading';
  draw();
}

export async function loadConversations(isAutoRefresh = false, more = false) {
  const query = ui.search.trim().toLowerCase();
  const workspace = dashboardContext?.workspaceSlug;
  const sameList = query === listQuery && workspace === listWorkspace;
  const cursor = more && sameList ? nextCursor : null;
  if (more && !cursor) return;
  const request = ++listRequest;
  const channel = activeChatChannel();
  const revision = channelRevision.value;
  try {
    const res = await chatApi.list(channel, query, cursor ?? undefined);
    const data = await res.json();
    if (request !== listRequest || revision !== channelRevision.value) return;
    if (query !== ui.search.trim().toLowerCase() || workspace !== dashboardContext?.workspaceSlug)
      return;
    if (!res.ok) throw new Error(data.error || 'Conversas indisponíveis.');
    if (data.server_time) syncServerTime(data.server_time);
    const rows = ((data.conversations ?? []) as ClientConversationSummary[]).map(
      normalizeConversation,
    );
    const existing = conversations.value;
    const keep = more || (isAutoRefresh && sameList);
    const merged = new Map<string, ClientConversationSummary>(
      (more ? existing : rows).map((row) => [row.id, row] as const),
    );
    if (keep) {
      for (const row of more ? rows : existing) {
        if (!merged.has(row.id)) merged.set(row.id, row);
      }
    }
    const nextList = [...merged.values()];
    if (!keep) loadedAdditionalPages = false;
    if (more) loadedAdditionalPages = true;
    if (more || !loadedAdditionalPages) nextCursor = data.next_cursor ?? null;
    const active = existing.find((row) => row.id === activeConversationId.value);
    if (active && workspace === listWorkspace && !merged.has(active.id)) nextList.push(active);
    listQuery = query;
    listWorkspace = workspace;
    ui.listStatus = 'ready';
    conversations.value = nextList;

    if (activeConversationId.value) {
      const current = nextList.find((c) => c.id === activeConversationId.value);
      if (current && typeof current.ai_paused !== 'undefined') {
        activeAiPaused.value = current.ai_paused === 1;
      }
    }
    draw();

    const firstConversation = nextList[0];
    if (!activeConversationId.value && firstConversation && !isAutoRefresh && !more) {
      void selectChat(firstConversation.id);
    }
  } catch (err) {
    if (request !== listRequest || revision !== channelRevision.value) return;
    if (more) showToast('Não foi possível carregar mais conversas.', 'rose');
    reportError('Erro ao carregar conversas:', err);
    if (!conversations.value?.length) {
      ui.listStatus = 'error';
      draw();
    }
  }
}

async function selectChat(conversationId: string) {
  const selection = ++selectionRequest;
  if (activeConversationId.value === conversationId && highestActiveMsgId.value > 0) return;
  let target = conversations.value.find((c) => c.id === conversationId);
  if (!target) {
    const revision = channelRevision.value;
    try {
      const response = await chatApi.conversation(conversationId, activeChatChannel());
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (
        selection !== selectionRequest ||
        revision !== channelRevision.value ||
        document.body.dataset.view !== 'chat'
      )
        return;
      target = normalizeConversation(data.conversation);
      if (!conversations.value.some((row) => row.id === conversationId))
        conversations.value = [...conversations.value, target];
    } catch {
      if (selection === selectionRequest && revision === channelRevision.value)
        showToast('Não foi possível abrir a conversa.', 'rose');
      return;
    }
  }
  resetMessageHistory();
  activeConversationId.value = conversationId;
  activePhone.value = target.external_contact_id || target.contact_wa_id || null;
  ui.attachment = null;
  ui.draft = '';
  highestActiveMsgId.value = 0;
  ui.qualification = [];
  resetTracking();
  activeAiPaused.value = target ? target.ai_paused === 1 : false;
  ui.messagesStatus = 'opening';
  ui.messageItems = [];
  ui.loadingOlder = false;
  if (typeof applyCommercialLocks === 'function') applyCommercialLocks();
  draw();

  await loadActiveMessages();
}

function updateMessagesView(msgs: ChatMessage[], keepScroll = false) {
  if (!msgs.length) {
    ui.messagesStatus = 'empty';
    ui.messageItems = [];
    draw();
    return;
  }
  ui.messagesStatus = 'ready';
  ui.messageItems = buildMessageLogItems(msgs);
  ui.scrollToken++;
  ui.keepScroll = keepScroll;
  draw();
}

export async function loadActiveMessages() {
  const conversationId = activeConversationId.value;
  if (!conversationId) return;
  const channel = activeChatChannel();
  const revision = channelRevision.value;
  try {
    const res = await chatApi.messages(conversationId, channel);
    const data = await res.json();
    if (
      !res.ok ||
      revision !== channelRevision.value ||
      conversationId !== activeConversationId.value
    )
      return;
    if (data.server_time) syncServerTime(data.server_time);
    const msgs: ChatMessage[] = data.messages || [];

    activeAiPaused.value = data.conversation?.ai_paused === 1;
    if (data.conversation) {
      updateConversation(conversationId, {
        ai_paused: data.conversation.ai_paused,
        handoff_reason: data.conversation.handoff_reason ?? null,
        handoff_at: data.conversation.handoff_at ?? null,
        ai_resume_at: data.conversation.ai_resume_at ?? null,
        ai_auto_resumed_at: data.conversation.ai_auto_resumed_at ?? null,
      });
    }

    if (msgs.length > 0) {
      highestActiveMsgId.value = data.latest_id ?? Math.max(...msgs.map((m) => m.id));
    }

    ui.qualification = data.qualification ?? [];
    const hasCrmDetails = Boolean(data.followup || data.crm);
    const conversions = data.conversions as ConversationConversions | undefined;
    ui.trackingConversation = conversions || hasCrmDetails ? conversationId : null;
    ui.attribution = (data.attribution as ConversationAttribution | null | undefined) ?? null;
    ui.hasConversions = Boolean(conversions);
    ui.crm = (data.crm as CrmDetail | null | undefined) ?? null;
    ui.followup = (data.followup as FollowupDetail | null | undefined) ?? null;

    if (channel === 'whatsapp') {
      if (!msgs.length) resetMessageHistory();
      currentMessages = msgs;
      if (!olderMessages.length) olderCursor = data.before ?? null;
      updateMessagesView(combineMessages(olderMessages, currentMessages));
    } else {
      updateMessagesView(msgs);
    }
  } catch (err) {
    reportError('Erro ao carregar mensagens:', err);
  }
}

async function loadOlderMessages() {
  const id = activeConversationId.value;
  const before = olderCursor;
  if (!id || !before || activeChatChannel() !== 'whatsapp' || ui.loadingOlder) return;
  const revision = channelRevision.value;
  ui.loadingOlder = true;
  draw();
  try {
    const response = await chatApi.messages(id, 'whatsapp', before);
    const data = await response.json();
    if (!response.ok) throw new Error();
    if (id !== activeConversationId.value || revision !== channelRevision.value) return;
    olderMessages = combineMessages(data.messages ?? [], olderMessages);
    olderCursor = data.before ?? null;
    ui.loadingOlder = false;
    ui.focusOlderToken++;
    updateMessagesView(combineMessages(olderMessages, currentMessages), true);
  } catch {
    showToast('Não foi possível carregar as mensagens anteriores.', 'rose');
  } finally {
    ui.loadingOlder = false;
    draw();
  }
}

async function openImportedContact(contact: string) {
  const revision = channelRevision.value;
  try {
    const response = await chatApi.openContact(contact);
    const data = await response.json();
    if (!response.ok) throw new Error();
    if (revision !== channelRevision.value) return;
    await loadConversations(true);
    if (revision === channelRevision.value) await selectChat(data.conversation_id);
  } catch {
    showToast('Não foi possível abrir o contato.', 'rose');
  }
}

async function handleSendMessage() {
  const conversationId = activeConversationId.value;
  const revision = channelRevision.value;
  const channel = activeChatChannel();
  const message: File | string = (channel === 'instagram' && ui.attachment) || ui.draft.trim();
  if (ui.sending || !message || !conversationId) return;
  const isCurrent = () =>
    revision === channelRevision.value && conversationId === activeConversationId.value;
  ui.sending = true;
  draw();
  try {
    const res = await chatApi.send(conversationId, message, channel);
    if (res.status === 401) {
      window.location.href = '/login';
      return;
    }
    const data = await res.json();
    if (!isCurrent()) return;
    if (data.success || data.sent_parts || data.uncertain) {
      if (typeof message === 'string') ui.draft = '';
      ui.attachment = null;
    }
    if (data.ai_paused) {
      activeAiPaused.value = true;
      updateConversation(conversationId, { ai_paused: 1 });
    }
    if (data.warning) showToast(data.warning, 'amber');
    else if (!res.ok || !data.success) throw new Error(data.error || 'Erro ao enviar mensagem');
    if (data.success || data.sent_parts) await loadActiveMessages();
    if (isCurrent()) await loadConversations(true);
  } catch (err) {
    if (isCurrent())
      showToast(err instanceof Error ? err.message : 'Erro ao enviar mensagem', 'rose');
  } finally {
    ui.sending = false;
    draw();
  }
}

async function handleToggleAi() {
  const conversationId = activeConversationId.value;
  if (!conversationId) return;
  if (currentUser.value?.canManageWorkspace && !isTrainingComplete(activeChatChannel())) {
    goToTrainingAndHighlightMissing();
    return;
  }
  const targetState = !activeAiPaused.value;
  const revision = channelRevision.value;

  try {
    const res = await chatApi.pause(conversationId, targetState, activeChatChannel());
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    if (revision !== channelRevision.value || conversationId !== activeConversationId.value) return;

    activeAiPaused.value = data.ai_paused ?? targetState;
    updateConversation(conversationId, {
      ai_paused: activeAiPaused.value ? 1 : 0,
      handoff_reason: data.handoff_reason ?? null,
      handoff_at: data.handoff_at ?? null,
      // Qualquer clique manual desliga a volta automática e o aviso de retomada.
      ai_resume_at: null,
      ai_auto_resumed_at: null,
    });
    draw();

    await loadConversations(true);
  } catch {
    showToast('Não foi possível alterar o status da IA.', 'rose');
  }
}

function handleSearchInput(query: string) {
  ui.search = query;
  clearTimeout(contactSearchTimer);
  draw();
  const normalized = query.toLowerCase().trim();
  if (activeChatChannel() === 'whatsapp' && normalized.length >= 2) {
    const revision = channelRevision.value;
    contactSearchTimer = setTimeout(async () => {
      try {
        const response = await chatApi.contacts(normalized);
        if (!response.ok) return;
        const data = await response.json();
        if (revision !== channelRevision.value || ui.search.toLowerCase().trim() !== normalized)
          return;
        ui.contactSearch = { query: normalized, results: data.contacts ?? [] };
        draw();
      } catch {}
    }, 250);
  }
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => void loadConversations(true), 250);
}

async function openChannelChat(channel: SupportedChannel, conversationId?: string) {
  if (activeChatChannel() !== channel) resetChatChannel(channel);
  draw();
  if (!currentAccess.value?.can_read_history) return;
  const revision = channelRevision.value;
  await loadConversations(Boolean(conversationId));
  if (
    conversationId &&
    revision === channelRevision.value &&
    document.body.dataset.view === 'chat'
  ) {
    await selectChat(conversationId);
  }
}

const actions: ChatScreenActions = {
  onChannel: (channel) => {
    const select = document.getElementById('conversationChannel') as HTMLSelectElement | null;
    if (!select || select.value === channel) return;
    select.value = channel;
    select.dispatchEvent(new Event('change'));
  },
  onSearch: handleSearchInput,
  onSelect: (id) => void selectChat(id),
  onOpenContact: (contact) => void openImportedContact(contact),
  onLoadMore: () => void loadConversations(true, true),
  onOlderMessages: () => void loadOlderMessages(),
  onOpenImage: openImageLightbox,
  onPlayError: () =>
    showToast(
      'Não foi possível reproduzir este formato diretamente; use o ícone de download.',
      'amber',
    ),
  onDraft: (draft) => {
    ui.draft = draft;
    draw();
  },
  onAttachment: (file) => {
    ui.attachment = file;
    draw();
  },
  onSend: () => void handleSendMessage(),
  onToggleAi: () => void handleToggleAi(),
  onNavigate: (tab) => {
    selectNavigationTab(tab);
  },
  onSaveFollowup: async (data) => {
    const id = activeConversationId.value;
    if (!id) return;
    const channel = activeChatChannel();
    const revision = channelRevision.value;
    await workspaceApi(
      '/api/channels/' + channel + '/conversations/' + encodeURIComponent(id) + '/crm',
      'PATCH',
      data,
    );
    if (revision === channelRevision.value && id === activeConversationId.value)
      await loadActiveMessages();
  },
  onOpenMobileDetails: () => {
    ui.mobileDetailsOpen = true;
    draw();
  },
  onCloseMobileDetails: () => {
    ui.mobileDetailsOpen = false;
    draw();
  },
};

bindImageLightbox();
registerChatHooks({
  openChannel: openChannelChat,
  loadConversations,
  loadActiveMessages,
  refresh: draw,
});

effect(() => {
  void activeChannel.value;
  void conversations.value;
  void activeConversationId.value;
  void activeAiPaused.value;
  draw();
});
