import { dashboardMounts } from '../dashboard/mounts';
import { effect } from '@preact/signals';
import { h } from 'preact';
import type { ConversationAttribution, ConversationConversions } from '../../crm/tracking-contract';
import type { SupportedChannel } from '../../shared/types';
import { chatApi } from './chat-api';
import {
  type ChatActionContext,
  openImportedChatContact,
  saveConversationFollowup,
  sendChatMessage,
  toggleChatAi,
} from './chat-actions';
import { ChatScreen, type ChatScreenActions } from './chat-screen';
import {
  buildChatScreenState,
  createInitialChatUi,
  type ImportedContact,
  normalizeConversation,
} from './chat-state-builder';
import { activeChatChannel } from './chat-context';
import {
  buildMessageLogItems,
  type ChatMessage,
  closeImageLightbox,
  combineMessages,
  openImageLightbox,
} from './messages';
import { mountScreen } from '../components';
import { registerChatHooks } from '../core/chat-hooks';
import { syncServerTime } from '../core/clock';
import { dashboardContext } from '../core/context';
import { showToast } from '../core/feedback';
import { reportError } from '../core/report';
import { selectNavigationTab } from '../core/router';
import { apiFetch } from '../core/fetch';
import {
  activeAiPaused,
  activeChannel,
  activeChannelAccountId,
  activeConversationId,
  activePhone,
  channelRevision,
  conversations,
  currentAccess,
  highestActiveMsgId,
  highestKnownMsgId,
  setActiveChannel,
  setActiveChannelAccountId,
} from '../core/state';
import type { CrmDetail, FollowupDetail } from '../crm/crm-shared';
import { applyCommercialLocks } from '../onboarding/onboarding-page';
import type { ClientConversationSummary } from '../core/client-types';

export type { ImportedContact };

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

const ui = createInitialChatUi();

function updateConversation(id: string, changes: Partial<ClientConversationSummary>) {
  conversations.value = conversations.value.map((item) =>
    item.id === id ? { ...item, ...changes } : item,
  );
}

function draw() {
  const root = dashboardMounts.chatRoot;
  if (!root) return;
  mountScreen(
    root,
    h(ChatScreen, {
      state: buildChatScreenState(ui, { nextCursor, olderCursor }),
      actions,
    }),
  );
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

let accountsLoadedWorkspace: string | undefined;

async function ensureChatConnections() {
  const workspace = dashboardContext?.workspaceSlug;
  if (accountsLoadedWorkspace === workspace) return;
  accountsLoadedWorkspace = workspace;
  try {
    const res = await apiFetch('/api/connections');
    if (!res.ok) return;
    const data = (await res.json()) as {
      connections?: Array<{
        id: number;
        channel: SupportedChannel;
        label: string;
        status: string;
      }>;
    };
    if (workspace !== dashboardContext?.workspaceSlug) return;
    ui.channelAccounts = (data.connections ?? [])
      .filter((c) => c.status === 'connected')
      .map(({ id, channel, label }) => ({ id, channel, label }));
    draw();
  } catch {
    // Mantém lista sem filtro por conexão se /api/connections não responder.
  }
}

export async function loadConversations(isAutoRefresh = false, more = false) {
  void ensureChatConnections();
  const query = ui.search.trim().toLowerCase();
  const workspace = dashboardContext?.workspaceSlug;
  const accountId = activeChannelAccountId.value;
  const sameList = query === listQuery && workspace === listWorkspace;
  const cursor = more && sameList ? nextCursor : null;
  if (more && !cursor) return;
  const request = ++listRequest;
  const channel = activeChatChannel();
  const revision = channelRevision.value;
  try {
    const res = await chatApi.list(channel, query, cursor ?? undefined, accountId);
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
  activePhone.value = target.external_contact_id || null;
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

const actionContext: ChatActionContext = {
  ui,
  draw,
  updateConversation,
  loadActiveMessages,
  loadConversations,
  selectChat,
};

const actions: ChatScreenActions = {
  onChannel: (channel) => {
    const select = dashboardMounts.conversationChannel as HTMLSelectElement | null;
    if (!select || select.value === channel) return;
    select.value = channel;
    select.dispatchEvent(new Event('change'));
  },
  onAccountFilter: (accountId) => {
    setActiveChannelAccountId(accountId);
    nextCursor = null;
    loadedAdditionalPages = false;
    conversations.value = [];
    ui.listStatus = 'loading';
    draw();
    void loadConversations();
  },
  onSearch: handleSearchInput,
  onSelect: (id) => void selectChat(id),
  onOpenContact: (contact) => void openImportedChatContact(contact, actionContext),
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
  onSend: () => void sendChatMessage(actionContext),
  onToggleAi: () => void toggleChatAi(actionContext),
  onNavigate: (tab) => {
    selectNavigationTab(tab);
  },
  onSaveFollowup: (data) => saveConversationFollowup(data, actionContext),
  onOpenMobileDetails: () => {
    ui.mobileDetailsOpen = true;
    draw();
  },
  onCloseMobileDetails: () => {
    ui.mobileDetailsOpen = false;
    draw();
  },
};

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
