import type { SupportedChannel } from '../channels/core/channels';
import { contactSearchRef, renderConversationList, filterChats } from './chat/conversation-list';
import {
  resetMessageHistory,
  closeImageLightbox,
  olderMessages,
  renderMessages,
  combineMessages,
  loadOlderMessages,
  toggleAudioPlayback,
  toggleAudioTranscript,
  openImageLightbox,
  messageHistory,
} from './chat/messages';
import { dashboardState } from './state';
import {
  resetAttachment,
  updateChatComposer,
  updateAiStatusUI,
  attachmentInput,
  handleSendMessage,
  handleToggleAi,
} from './chat/composer';
import { resetChatTracking, renderChatTracking, syncChatTrackingView } from './chat/tracking';
import { renderHtml, html } from './html';
import { activeChatChannel } from './chat/context';
import { chatApi } from './chat-api';
import { detectProcedureFromChat, openAppointmentModalForCurrentPatient } from './chat/appointment';
import { renderChatCrm } from './chat-crm';
import type { ClientConversationSummary } from './types';
import { conversationTab } from '../shared/dashboard-navigation';

let listRequest = 0;
let selectionRequest = 0;
let loadedAdditionalPages = false;
let nextCursor: string | null = null;
let listQuery = '';
let listWorkspace: string | undefined;
let searchTimer: ReturnType<typeof setTimeout> | undefined;

function normalizeConversation(row: ClientConversationSummary) {
  return {
    ...row,
    contact_wa_id: row.external_contact_id,
    last_status: row.last_status || 'received',
  };
}
export interface ImportedContact {
  contact_id: string;
  name: string | null;
  phone: string | null;
  username: string | null;
}
export interface MessagePageItem {
  id: number;
  created_at: string;
}
export const contactSearchTimerRef: { value: ReturnType<typeof setTimeout> | undefined } = {
  value: undefined,
};

function resetChatChannel(channel: SupportedChannel) {
  nextCursor = null;
  loadedAdditionalPages = false;
  selectionRequest++;
  clearTimeout(searchTimer);
  listQuery = '';
  contactSearchRef.value = { query: '', results: [] };
  clearTimeout(contactSearchTimerRef.value);
  resetMessageHistory();
  dashboardState.activeChannel = channel;
  dashboardState.conversations = [];
  dashboardState.activeConversationId = null;
  dashboardState.activePhone = null;
  dashboardState.activeAiPaused = false;
  dashboardState.highestKnownMsgId = 0;
  dashboardState.highestActiveMsgId = 0;
  resetAttachment();
  closeImageLightbox();
  renderQualification([]);
  resetChatTracking();
  const search = document.getElementById('searchInput');
  search.value = '';
  search.placeholder =
    channel === 'instagram' ? 'Pesquisar conversa ou @usuário…' : 'Pesquisar conversa ou telefone…';
  document.getElementById('messageInput').value = '';
  document.getElementById('activeContactName').textContent = 'Nenhuma conversa selecionada';
  document.getElementById('sideContactName').textContent = 'Nenhuma conversa selecionada';
  for (const id of ['activeContactPhone', 'sideContactPhone', 'activeAvatar', 'sideAvatar'])
    document.getElementById(id).textContent = '—';
  for (const id of [
    'activeAiBadge',
    'toggleAiBtn',
    'sideToggleAiBtn',
    'chatHandoffNotice',
    'sideHandoffNotice',
  ]) {
    document.getElementById(id)?.classList.add('hidden');
  }
  for (const id of ['btnClearChat', 'btnScheduleThisPatient'])
    document.getElementById(id).disabled = true;
  document.getElementById('sideAiStatusText').textContent = 'Aguardando seleção';
  document.getElementById('sideProcedureDetected').replaceChildren();
  document.getElementById('messagesArea').replaceChildren();
  updateChatComposer();
  renderHtml(
    document.getElementById('conversationList'),
    html`<p class="p-8 text-center text-pazo-muted text-xs" role="status">
      Sincronizando conversas…
    </p>`,
  );
}

// 4. ATENDIMENTO WHATSAPP MULTI-CHAT
export async function loadConversations(isAutoRefresh = false, more = false) {
  const query = (document.getElementById('searchInput')?.value || '').trim().toLowerCase();
  const workspace = window.__PAZO_CONTEXT__?.workspaceSlug;
  const sameList = query === listQuery && workspace === listWorkspace;
  const cursor = more && sameList ? nextCursor : null;
  if (more && !cursor) return;
  const request = ++listRequest;
  const channel = activeChatChannel();
  const revision = dashboardState.channelRevision;
  try {
    const res = await chatApi.list(channel, query, cursor ?? undefined);
    const data = await res.json();
    if (request !== listRequest || revision !== dashboardState.channelRevision) return;
    if (
      query !== (document.getElementById('searchInput')?.value || '').trim().toLowerCase() ||
      workspace !== window.__PAZO_CONTEXT__?.workspaceSlug
    )
      return;
    if (!res.ok) throw new Error(data.error || 'Conversas indisponíveis.');
    if (data.server_time) syncServerTime(data.server_time);
    const rows = ((data.conversations ?? []) as ClientConversationSummary[]).map(
      normalizeConversation,
    );
    const existing = dashboardState.conversations;
    const keep = more || (isAutoRefresh && sameList);
    const merged = new Map<string, ClientConversationSummary>(
      (more ? existing : rows).map((row) => [row.id, row] as const),
    );
    if (keep) {
      for (const row of more ? rows : existing) {
        if (!merged.has(row.id)) merged.set(row.id, row);
      }
    }
    dashboardState.conversations = [...merged.values()];
    if (!keep) loadedAdditionalPages = false;
    if (more) loadedAdditionalPages = true;
    if (more || !loadedAdditionalPages) nextCursor = data.next_cursor ?? null;
    const active = existing.find((row) => row.id === dashboardState.activeConversationId);
    if (active && workspace === listWorkspace && !merged.has(active.id))
      dashboardState.conversations.push(active);
    listQuery = query;
    listWorkspace = workspace;
    const moreButton = document.getElementById('loadMoreConversations');
    if (moreButton) moreButton.hidden = !nextCursor;

    const countSpan = document.getElementById('chatCount');
    if (countSpan) countSpan.innerText = `${dashboardState.conversations.length} conversas ativas`;

    renderConversationList();
    updateChatComposer();

    if (dashboardState.activeConversationId) {
      const current = dashboardState.conversations.find(
        (c) => c.id === dashboardState.activeConversationId,
      );
      if (current && typeof current.ai_paused !== 'undefined') {
        dashboardState.activeAiPaused = current.ai_paused === 1;
        updateAiStatusUI();
      }
    }

    if (
      !dashboardState.activeConversationId &&
      dashboardState.conversations.length > 0 &&
      !isAutoRefresh &&
      !more
    ) {
      selectChat(dashboardState.conversations[0].id);
    }
  } catch (err) {
    if (request !== listRequest || revision !== dashboardState.channelRevision) return;
    if (more) showToast('Não foi possível carregar mais conversas.', 'rose');
    console.error('Erro ao carregar conversas:', err);
    const list = dashboardState.conversations || [];
    const container = document.getElementById('conversationList');
    if (container && list.length === 0) {
      renderHtml(
        container,
        html`<div class="p-8 text-center text-pazo-danger text-xs" role="alert">
          Erro ao sincronizar conversas. Tentando reconectar…
        </div>`,
      );
    }
  }
}

async function selectChat(conversationId) {
  const selection = ++selectionRequest;
  if (
    dashboardState.activeConversationId === conversationId &&
    dashboardState.highestActiveMsgId > 0
  )
    return;
  let target = dashboardState.conversations.find((c) => c.id === conversationId);
  if (!target) {
    const revision = dashboardState.channelRevision;
    try {
      const response = await chatApi.conversation(conversationId, activeChatChannel());
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (
        selection !== selectionRequest ||
        revision !== dashboardState.channelRevision ||
        document.body.dataset.view !== 'chat'
      )
        return;
      target = normalizeConversation(data.conversation);
      if (!dashboardState.conversations.some((row) => row.id === conversationId))
        dashboardState.conversations.push(target);
    } catch {
      if (selection === selectionRequest && revision === dashboardState.channelRevision)
        showToast('Não foi possível abrir a conversa.', 'rose');
      return;
    }
  }
  resetMessageHistory();
  dashboardState.activeConversationId = conversationId;
  dashboardState.activePhone = target.external_contact_id || target.contact_wa_id;
  resetAttachment();
  document.getElementById('messageInput').value = '';
  dashboardState.highestActiveMsgId = 0;
  renderQualification([]);
  resetChatTracking();

  const phone =
    activeChatChannel() === 'instagram' && target.contact_username
      ? '@' + target.contact_username
      : dashboardState.activePhone;
  const name = target.contact_name || phone;
  const initial = name[0].toUpperCase();

  document.getElementById('activeContactName').innerText = name;
  document.getElementById('activeContactPhone').innerText = phone;
  document.getElementById('activeAvatar').innerText = initial;

  document.getElementById('sideContactName').innerText = name;
  document.getElementById('sideContactPhone').innerText = phone;
  document.getElementById('sideAvatar').innerText = initial;

  // Habilita controles
  applyCommercialLocks();
  updateChatComposer();
  document.getElementById('btnScheduleThisPatient').disabled =
    currentAccess?.modules?.agenda !== true;
  document.getElementById('btnClearChat').disabled = false;

  // Atualiza imediatamente o status da IA para o contato selecionado
  dashboardState.activeAiPaused = target ? target.ai_paused === 1 : false;
  updateAiStatusUI();

  renderConversationList();

  renderHtml(
    document.getElementById('messagesArea'),
    html`<div class="h-full flex items-center justify-center text-pazo-muted text-xs">
      <i
        class="fa-solid fa-circle-notch fa-spin text-sm mr-2 text-pazo-accent"
        aria-hidden="true"
      ></i>
      Abrindo conversa…
    </div>`,
  );

  await loadActiveMessages();
}

function renderQualification(
  items: { question: string; evidence: { message_id: number; excerpt: string } | null }[],
) {
  const section = document.getElementById('chatQualification');
  const list = document.getElementById('chatQualificationItems');
  if (!section || !list) return;
  section.hidden = !items.length;
  list.replaceChildren(
    ...items.map(({ question, evidence }) => {
      const row = document.createElement('li');
      const label = document.createElement('strong');
      label.textContent = question;
      const detail = document.createElement('p');
      detail.textContent = evidence
        ? `Respondida segundo a IA · Mensagem ${evidence.message_id} · “${evidence.excerpt}”`
        : 'Pendente';
      row.append(label, detail);
      return row;
    }),
  );
}

export async function loadActiveMessages() {
  const conversationId = dashboardState.activeConversationId;
  if (!conversationId) return;
  const channel = activeChatChannel();
  const revision = dashboardState.channelRevision;
  try {
    const res = await chatApi.messages(conversationId, channel);
    const data = await res.json();
    if (
      !res.ok ||
      revision !== dashboardState.channelRevision ||
      conversationId !== dashboardState.activeConversationId
    )
      return;
    if (data.server_time) syncServerTime(data.server_time);
    const msgs = data.messages || [];

    dashboardState.activeAiPaused = data.conversation?.ai_paused === 1;
    const target = dashboardState.conversations.find((item) => item.id === conversationId);
    if (target && data.conversation) {
      target.ai_paused = data.conversation.ai_paused;
      target.handoff_reason = data.conversation.handoff_reason ?? null;
      target.handoff_at = data.conversation.handoff_at ?? null;
    }
    updateAiStatusUI();

    if (msgs.length > 0) {
      dashboardState.highestActiveMsgId = data.latest_id ?? Math.max(...msgs.map((m) => m.id));
    }

    if (channel === 'whatsapp') {
      if (!msgs.length) resetMessageHistory();
      messageHistory.currentMessages = msgs;
      if (!olderMessages.length) messageHistory.olderCursor = data.before ?? null;
      renderMessages(combineMessages(olderMessages, messageHistory.currentMessages));
    } else renderMessages(msgs);
    detectProcedureFromChat(msgs);
    renderQualification(data.qualification ?? []);
    renderChatTracking(data.attribution, data.conversions, Boolean(data.followup || data.crm));
    renderChatCrm(
      conversationId,
      data.crm,
      data.followup,
      async () => {
        if (
          revision === dashboardState.channelRevision &&
          conversationId === dashboardState.activeConversationId
        )
          await loadActiveMessages();
      },
      channel,
    );
  } catch (err) {
    console.error('Erro ao carregar mensagens:', err);
  }
}

async function handleClearCurrentChat() {
  const conversationId = dashboardState.activeConversationId;
  const revision = dashboardState.channelRevision;
  if (!conversationId) return;
  const channel = activeChatChannel();
  await window.pazoUI.runConfirmedAction(
    {
      title: 'Apagar histórico de mensagens?',
      action: 'Apagar histórico',
      danger: true,
    },
    async () => {
      try {
        const res = await chatApi.clear(conversationId, channel);
        if (!res.ok) throw new Error('Não foi possível limpar o histórico.');
        if (
          revision !== dashboardState.channelRevision ||
          conversationId !== dashboardState.activeConversationId
        )
          return;
        await loadActiveMessages();
        await loadConversations(true);
      } catch (err) {
        showToast('Não foi possível limpar o histórico.', 'rose');
      }
    },
  );
}

async function openImportedContact(contact: string) {
  const revision = dashboardState.channelRevision;
  try {
    const response = await chatApi.openContact(contact);
    const data = await response.json();
    if (!response.ok) throw new Error();
    if (revision !== dashboardState.channelRevision) return;
    await loadConversations(true);
    if (revision === dashboardState.channelRevision) await selectChat(data.conversation_id);
  } catch {
    showToast('Não foi possível abrir o contato.', 'rose');
  }
}

document.getElementById('chatAttachButton')?.addEventListener('click', () => {
  if (attachmentInput()?.files?.length) {
    resetAttachment();
    updateChatComposer();
  } else attachmentInput()?.click();
});
attachmentInput()?.addEventListener('change', () => {
  const file = attachmentInput()?.files?.[0];
  const status = document.getElementById('chatAttachmentStatus');
  if (status && file) {
    status.textContent = file.name + ' · Clique no clipe para remover.';
    status.hidden = false;
    document.getElementById('chatAttachButton')?.setAttribute('aria-label', 'Remover anexo');
  } else resetAttachment();
  updateChatComposer();
});

const imageLightboxModalEl = document.getElementById('imageLightboxModal');
imageLightboxModalEl?.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeImageLightbox();
});
imageLightboxModalEl?.addEventListener('click', (event) => {
  if (
    event.target === imageLightboxModalEl ||
    (event.target instanceof Element && event.target.closest('[data-close-image-lightbox]'))
  ) {
    closeImageLightbox();
  }
});

// Bind page controls once; rendered rows use delegation so refreshes keep working.
document.getElementById('searchInput')?.addEventListener('input', () => {
  filterChats();
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => void loadConversations(true), 250);
});
document.getElementById('loadMoreConversations')?.addEventListener('click', () => {
  void loadConversations(true, true);
});
document.getElementById('chatSendForm')?.addEventListener('submit', handleSendMessage);
for (const id of ['toggleAiBtn', 'sideToggleAiBtn'])
  document.getElementById(id)?.addEventListener('click', handleToggleAi);
document
  .getElementById('btnScheduleThisPatient')
  ?.addEventListener('click', openAppointmentModalForCurrentPatient);
document.getElementById('btnClearChat')?.addEventListener('click', handleClearCurrentChat);
document.getElementById('conversationList')?.addEventListener('click', (event) => {
  const row = event.target.closest('[data-chat-id]');
  if (row) selectChat(row.dataset.chatId);
  else {
    const contact = event.target.closest('[data-imported-contact]')?.dataset.importedContact;
    if (contact) void openImportedContact(contact);
  }
});
document.getElementById('messagesArea')?.addEventListener('click', (event) => {
  const control = event.target.closest('[data-chat-action]');
  if (!control) return;
  const id = Number(control.dataset.msgId);
  if (control.dataset.chatAction === 'older') void loadOlderMessages(control as HTMLButtonElement);
  if (control.dataset.chatAction === 'play') toggleAudioPlayback(id);
  if (control.dataset.chatAction === 'transcript') toggleAudioTranscript(id);
  if (control.dataset.chatAction === 'image')
    openImageLightbox(
      id,
      control.dataset.attachment === undefined ? undefined : Number(control.dataset.attachment),
    );
});
document.getElementById('messagesArea')?.addEventListener(
  'error',
  (event) => {
    if (event.target.matches('img[data-chat-action="image"]')) {
      event.target.classList.add('hidden');
      event.target.nextElementSibling?.classList.remove('hidden');
    }
  },
  true,
);
document.getElementById('viewChat')?.addEventListener('click', (event) => {
  const action = event.target.closest('[data-chat-nav]')?.dataset.chatNav;
  if (action === 'business-config') goToTrainingAndHighlightMissing();
});

async function openChannelChat(channel: SupportedChannel, conversationId?: string) {
  if (activeChatChannel() !== channel) resetChatChannel(channel);
  if (!currentAccess?.can_read_history) return;
  const revision = dashboardState.channelRevision;
  await loadConversations(Boolean(conversationId));
  if (
    conversationId &&
    revision === dashboardState.channelRevision &&
    document.body.dataset.view === 'chat'
  ) {
    await selectChat(conversationId);
  }
}

async function openCrmChat(id: string, channel: SupportedChannel = 'whatsapp') {
  await window.selectNavigationTab?.(conversationTab(channel), { conversationId: id });
}

Object.assign(window, {
  openChannelChat,
  openCrmChat,
  updateChatComposer,
  loadConversations,
  renderConversationList,
  selectChat,
  loadActiveMessages,
  syncChatTrackingView,
  toggleAudioPlayback,
  toggleAudioTranscript,
  openImageLightbox,
  closeImageLightbox,
  updateAiStatusUI,
  handleSendMessage,
  handleToggleAi,
  openAppointmentModalForCurrentPatient,
  handleClearCurrentChat,
  filterChats,
});
