import { dashboardMounts } from './dashboard/mounts';
import { effect, signal } from '@preact/signals';
import { h } from 'preact';
import { mountScreen } from './components/mount';
import { fetchSupport, SupportError, type SendAttempt } from './support/api';
import { dashboardContext } from './core/context';
import type {
  SupportConversation,
  SupportHistory,
  SupportMessage,
  SupportSummary,
} from '../support/support-contract';
import { SupportPanel, type SupportPanelRefs } from './support/panel';

interface Conversation {
  id: string | null;
  isDraft: boolean;
  draft: string;
  scroll: number | null;
  data: SupportConversation | null;
  loading: boolean;
  error: string;
  loadError: boolean;
  attempt: SendAttempt | null;
  optimistic: SupportMessage | null;
}

interface PendingSend {
  threadId: string;
  until: number;
}

function blankConversation(id: string | null = null): Conversation {
  return {
    id,
    isDraft: id === null,
    draft: '',
    scroll: null,
    data: null,
    loading: false,
    error: '',
    loadError: false,
    attempt: null,
    optimistic: null,
  };
}

let viewRefs: SupportPanelRefs;
let panelOpen = document.body.classList.contains('pz-support-open');
const accountSlug = dashboardContext?.userSlug;
const openKey = accountSlug ? 'pazo_support_open:' + accountSlug : null;
const selectionKey = accountSlug ? 'pazo_support_selection:' + accountSlug : null;

const conversations = new Map<string, Conversation>();
let selected = blankConversation();
let showingHistory = false;
let pending: PendingSend | null = null;
let sending: Conversation | null = null;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let historyPage: SupportHistory | null = null;
let historyLoading = false;
let historyError = '';
let reloadHistory = false;
let rendered: {
  conversation: Conversation;
  data: SupportConversation | null;
  optimistic: SupportMessage | null;
} | null = null;

function isOpen() {
  return panelOpen;
}

function rememberSelection() {
  if (!selectionKey) return;
  try {
    sessionStorage.setItem(
      selectionKey,
      JSON.stringify({
        threadId:
          !selected.isDraft || sending === selected || pending?.threadId === selected.id
            ? selected.id
            : null,
        history: showingHistory,
        pending,
      }),
    );
  } catch {}
}

function previousSelection() {
  if (!selectionKey) return null;
  try {
    return JSON.parse(sessionStorage.getItem(selectionKey) ?? 'null');
  } catch {
    return null;
  }
}

function getConversation(id: string) {
  const existing = conversations.get(id);
  if (existing) return existing;
  const conversation = blankConversation(id);
  conversations.set(id, conversation);
  return conversation;
}

function setOpen(open: boolean, fromButton = false) {
  const { panel, launcher, toolbarTitle } = viewRefs;
  panelOpen = open;
  document.body.classList.toggle('pz-support-open', open);
  if (!open && (fromButton || panel.contains(document.activeElement)))
    launcher.focus({ preventScroll: true });
  if (fromButton && openKey) {
    try {
      if (open) sessionStorage.setItem(openKey, '1');
      else sessionStorage.removeItem(openKey);
    } catch {}
  }

  if (open) {
    updateView();
    if (fromButton) toolbarTitle.focus({ preventScroll: true });
    if (showingHistory) void loadHistory();
    if (selected.id && !selected.isDraft && selected !== sending) void loadConversation(selected);
  } else publish();
  schedulePoll();
}

function restorePanel() {
  const stored = previousSelection();
  const savedId = typeof stored?.threadId === 'string' ? stored.threadId : null;
  const { panel, toolbarTitle } = viewRefs;
  const focused = panel.contains(document.activeElement);
  pending =
    stored?.pending?.until > Date.now() && typeof stored.pending.threadId === 'string'
      ? stored.pending
      : null;
  if (savedId !== selected.id) {
    saveDraft();
    selected = savedId ? getConversation(savedId) : blankConversation();
  }
  showingHistory = stored?.history === true;
  let open = isOpen();
  try {
    if (openKey) open = sessionStorage.getItem(openKey) === '1';
  } catch {}
  if (focused && open) toolbarTitle.focus({ preventScroll: true });
  setOpen(open);
}

function updateView(moveFocus = false) {
  if (!showingHistory) renderConversation();
  else publish();
  if (moveFocus)
    (showingHistory ? viewRefs.historyTitle : viewRefs.showHistoryButton).focus({
      preventScroll: true,
    });
}

function setHistory(show: boolean) {
  saveDraft();
  showingHistory = show;
  rememberSelection();
  updateView(true);
  if (show) void loadHistory();
  else if (selected.id && !selected.isDraft && selected !== sending)
    void loadConversation(selected);
  schedulePoll();
}

function saveDraft() {
  if (!showingHistory && rendered?.conversation === selected)
    selected.scroll = viewRefs.transcript.scrollTop;
}

function selectConversation(conversation: Conversation) {
  saveDraft();
  selected = conversation;
  showingHistory = false;
  rememberSelection();
  updateView(true);
  if (selected.id && !selected.isDraft && selected !== sending) void loadConversation(selected);
  schedulePoll();
}

const emptyHistory: SupportSummary[] = [];
const emptyMessages: SupportMessage[] = [];

function canSend() {
  return Boolean(
    !sending &&
      !pending &&
      !isPending(selected) &&
      !selected.loading &&
      !selected.loadError &&
      (!selected.id || selected.data || selected.attempt) &&
      selected.draft.trim(),
  );
}

function snapshot() {
  const { data, optimistic, error, loadError, loading } = selected;
  const waiting =
    sending === selected ||
    (!data && pending !== null && pending.threadId === selected.id) ||
    isPending(selected);
  const messages = data?.messages ?? emptyMessages;
  return {
    open: isOpen(),
    history: showingHistory,
    selected: selected.id,
    draft: selected.draft,
    empty: selected.isDraft && !optimistic,
    messages: optimistic ? [...messages, optimistic] : messages,
    waiting,
    canSend: canSend(),
    notice:
      error ||
      (waiting
        ? 'Aguardando resposta…'
        : loadError
          ? 'Não foi possível carregar a conversa.'
          : loading && !data
            ? 'Carregando conversa…'
            : data?.turn?.status === 'failed'
              ? 'Sua mensagem ficou registrada. Não foi possível obter a resposta.'
              : ''),
    loadError,
    replyFailed: data?.turn?.status === 'failed',
    canRetry: !sending && !pending,
    moreMessages: Boolean(data?.before),
    loadingMessages: loading,
    historyNotice:
      historyError ||
      (!historyPage
        ? 'Carregando histórico…'
        : !historyPage.conversations.length
          ? 'Suas conversas aparecerão aqui.'
          : ''),
    historyError: Boolean(historyError),
    historyItems: historyPage?.conversations ?? emptyHistory,
    moreHistory: Boolean(historyPage?.before),
    loadingHistory: historyLoading,
  };
}

const supportView = signal(snapshot());
function publish() {
  supportView.value = snapshot();
}

function renderConversation() {
  const { transcript, form } = viewRefs;
  const { data, optimistic } = selected;
  const empty = selected.isDraft && !optimistic;
  const shiftComposer =
    supportView.value.empty &&
    !empty &&
    isOpen() &&
    !showingHistory &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const oldTop = shiftComposer ? form.getBoundingClientRect().top : 0;
  const changed = rendered?.conversation !== selected;
  const updateScroll = changed || rendered?.data !== data || rendered?.optimistic !== optimistic;
  const wasAtEnd = transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop <= 48;
  publish();
  if (updateScroll) {
    if (changed) transcript.scrollTop = selected.scroll ?? transcript.scrollHeight;
    else if (wasAtEnd || optimistic) transcript.scrollTop = transcript.scrollHeight;
    rendered = { conversation: selected, data, optimistic };
  }

  if (shiftComposer && form.animate) {
    const offset = oldTop - form.getBoundingClientRect().top;
    if (offset)
      form.animate(
        [{ transform: 'translateY(' + offset + 'px)' }, { transform: 'translateY(0)' }],
        { duration: 300, easing: 'cubic-bezier(.22,1,.36,1)' },
      );
  }
}

function refreshConversationView(conversation: Conversation) {
  if (selected === conversation && !showingHistory && isOpen()) renderConversation();
}

function applyConversation(conversation: Conversation, fresh: SupportConversation, older = false) {
  const previous = conversation.data;
  if (previous) {
    const firstNew = fresh.messages[0]?.id;
    const known = new Map(previous.messages.map((message) => [message.id, message]));
    for (const message of fresh.messages) known.set(message.id, message);
    fresh.messages = [...known.values()].sort(
      (a, b) => a.id.length - b.id.length || a.id.localeCompare(b.id),
    );
    if (!older && firstNew !== fresh.messages[0]?.id) {
      fresh.before = previous.before;
    }
  }
  conversation.data =
    older && previous ? { ...previous, messages: fresh.messages, before: fresh.before } : fresh;
  conversation.loadError = false;
  conversation.isDraft = false;
  conversation.optimistic = null;
}

async function loadConversation(conversation: Conversation, before?: string) {
  if (!conversation.id || conversation.loading || conversation === sending) return;
  const id = conversation.id;
  conversation.loading = true;
  conversation.loadError = false;
  refreshConversationView(conversation);
  try {
    const params = new URLSearchParams({ threadId: id });
    if (before) params.set('before', before);
    const data = await fetchSupport<SupportConversation>('/api/support?' + params.toString());
    if (conversation === sending || data.threadId !== id) return;
    const anchored = Boolean(before && selected === conversation && !showingHistory && isOpen());
    const { transcript } = viewRefs;
    const height = anchored ? transcript.scrollHeight : 0;
    const top = anchored ? transcript.scrollTop : 0;
    applyConversation(conversation, data, Boolean(before));
    if (pending?.threadId === id && data.turn?.status !== 'pending' && !before) {
      pending = null;
      if (!data.turn) conversation.error = '';
      if (showingHistory && isOpen()) void loadHistory(false, true);
    }
    rememberSelection();
    refreshConversationView(conversation);
    if (anchored) transcript.scrollTop = top + transcript.scrollHeight - height;
  } catch (error) {
    if (conversation === sending) return;
    if (error instanceof SupportError && error.status === 404) {
      if (!conversation.attempt && !(pending?.threadId === id && pending.until > Date.now())) {
        conversations.delete(id);
        if (selected === conversation) {
          const replacement = blankConversation();
          replacement.draft = conversation.draft;
          selected = replacement;
          rememberSelection();
          refreshConversationView(replacement);
        }
      }
    } else if (before) conversation.error = 'Não foi possível carregar as mensagens anteriores.';
    else if (!conversation.data) conversation.loadError = true;
    else if (
      conversation.data.turn?.status === 'pending' &&
      conversation.data.turn.leaseUntil <= Date.now()
    ) {
      conversation.data.turn = { ...conversation.data.turn, status: 'failed' };
    }
  } finally {
    conversation.loading = false;
    refreshConversationView(conversation);
    schedulePoll();
  }
}

function schedulePoll() {
  clearTimeout(pollTimer);
  if (!isOpen()) return;
  if (sending) {
    const activeSending = sending;
    if (
      showingHistory &&
      activeSending.isDraft &&
      !historyPage?.conversations.some((item) => item.id === activeSending.id)
    ) {
      pollTimer = setTimeout(() => {
        void loadHistory(false, true);
      }, 1500);
    }
    return;
  }
  if (pending && pending.until <= Date.now()) {
    const interrupted = getConversation(pending.threadId);
    pending = null;
    rememberSelection();
    if (!interrupted.loading) {
      void loadConversation(interrupted);
      return;
    }
  }
  const conversation = pending
    ? getConversation(pending.threadId)
    : !showingHistory && selected.data?.turn?.status === 'pending'
      ? selected
      : null;
  if (!conversation || conversation.loading) return;
  pollTimer = setTimeout(() => {
    void loadConversation(conversation);
  }, 1500);
}

async function loadHistory(append = false, preservePages = false) {
  if (historyLoading) {
    if (!append) reloadHistory = true;
    return;
  }
  const previousPage = historyPage;
  const beforeCursor = previousPage?.before ?? null;
  if (append && !beforeCursor) return;
  historyLoading = true;
  historyError = '';
  publish();
  try {
    const suffix = append && beforeCursor ? '?before=' + encodeURIComponent(beforeCursor) : '';
    const page = await fetchSupport<SupportHistory>('/api/support/conversations' + suffix);
    if (previousPage && (append || (preservePages && previousPage.conversations.length > 30))) {
      if (!append) page.before = previousPage.before;
      const entries = new Map<string, SupportSummary>(
        previousPage.conversations.map((item) => [item.id, item]),
      );
      for (const item of page.conversations) entries.set(item.id, item);
      page.conversations = [...entries.values()];
    }
    historyPage = page;
  } catch {
    historyError = 'Não foi possível carregar o histórico.';
  } finally {
    historyLoading = false;
    publish();
    if (reloadHistory && showingHistory && isOpen()) {
      reloadHistory = false;
      void loadHistory(false, true);
    }
    schedulePoll();
  }
}

function isPending(conversation: Conversation) {
  return conversation.data?.turn?.status === 'pending';
}

async function send(conversation: Conversation, attempt: SendAttempt) {
  if (sending || pending || isPending(conversation)) return;
  sending = conversation;
  conversation.error = '';
  conversation.attempt = attempt;
  conversation.draft = '';
  conversation.optimistic =
    attempt.message !== undefined
      ? {
          id: 'pending',
          role: 'user',
          content: attempt.message,
          createdAt: '',
        }
      : null;
  pending = { threadId: attempt.threadId, until: Date.now() + 45_000 };
  rememberSelection();
  renderConversation();

  try {
    const state = await fetchSupport<SupportConversation>('/api/support/chat', attempt);
    applyConversation(conversation, state);
    conversation.attempt = null;
  } catch (error) {
    const saved = error instanceof SupportError && error.messageSaved;
    conversation.optimistic = null;
    if (!saved && attempt.message !== undefined && !conversation.draft) {
      conversation.draft = attempt.message;
    }
    conversation.error = saved
      ? 'Sua mensagem ficou registrada. A IA está indisponível no momento.'
      : error instanceof SupportError
        ? error.message
        : 'Não foi possível concluir. Confira sua conexão e tente novamente.';
    if (
      saved ||
      !(error instanceof SupportError) ||
      error.code === 'REQUEST_PENDING' ||
      error.status === 409
    ) {
      sending = null;
      await loadConversation(conversation);
      if (conversation.data?.turn?.requestId === attempt.requestId && isPending(conversation)) {
        schedulePoll();
      }
    }
  } finally {
    if (sending === conversation) sending = null;
    if (pending?.threadId === attempt.threadId && !isPending(conversation)) pending = null;
    rememberSelection();
    if (isOpen() && !showingHistory) renderConversation();
    if (isOpen() && showingHistory) void loadHistory(false, true);
    schedulePoll();
  }
}

const actions = {
  refsReady: (refs: SupportPanelRefs) => {
    viewRefs = refs;
  },
  onOpen: () => setOpen(true, true),
  onClose: () => {
    if (!showingHistory) setOpen(false, true);
  },
  onHistory: setHistory,
  onSelect: (id: string | null) =>
    selectConversation(id ? getConversation(id) : blankConversation()),
  onMoreHistory: () => {
    void loadHistory(true);
  },
  onReloadHistory: () => {
    void loadHistory();
  },
  onReloadConversation: () => {
    void loadConversation(selected);
  },
  onEarlierMessages: () => {
    if (selected.data?.before) void loadConversation(selected, selected.data.before);
  },
  onRetry: () => {
    const turn = selected.data?.turn;
    if (turn?.status === 'failed' && selected.id)
      void send(selected, { threadId: selected.id, requestId: turn.requestId });
  },
  onDraft: (draft: string) => {
    selected.draft = draft;
    renderConversation();
  },
  onSubmit: () => {
    if (!canSend()) return;
    const message = selected.draft.trim();
    const id = selected.id ?? crypto.randomUUID();
    if (!selected.id) {
      selected.id = id;
      conversations.set(id, selected);
    }
    const attempt =
      selected.attempt?.message === message
        ? selected.attempt
        : {
            threadId: id,
            requestId: crypto.randomUUID(),
            message,
            ...(selected.isDraft ? { newThread: true } : {}),
          };
    void send(selected, attempt);
  },
};

function initSupportPanel(root: HTMLElement) {
  effect(() => {
    mountScreen(root, h(SupportPanel, { ...actions, state: supportView.value }));
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) restorePanel();
  });
  const viewport = window.visualViewport;
  if (viewport) {
    const syncHeight = () => {
      const keyboardViewport = viewport.scale === 1 && viewport.height < window.innerHeight;
      if (keyboardViewport)
        document.body.style.setProperty('--pz-dashboard-height', viewport.height + 'px');
      else document.body.style.removeProperty('--pz-dashboard-height');
    };
    viewport.addEventListener('resize', syncHeight);
    syncHeight();
  }
  restorePanel();
}

const supportRoot = dashboardMounts.supportRoot;
if (supportRoot) initSupportPanel(supportRoot);
