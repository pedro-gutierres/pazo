import { apiFetch } from './core/fetch';
import { dashboardContext } from './core/context';
import type {
  SupportConversation,
  SupportHistory,
  SupportMessage,
  SupportSummary,
} from '../support/support-contract';
import { groupSupportHistory } from './support-history';

interface SendAttempt {
  threadId: string;
  requestId: string;
  message?: string;
  newThread?: boolean;
}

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

class SupportError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly messageSaved = false,
  ) {
    super(message);
  }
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

function byId<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}

const panel = byId('supportPanel');
const launcher = byId<HTMLButtonElement>('supportOpenButton');
const closeButton = byId<HTMLButtonElement>('supportCloseButton');
const toolbarTitle = byId('supportPanelTitle');
const showHistoryButton = byId('supportShowHistoryButton');
const newButton = byId('supportNewButton');
const backButton = byId('supportBackButton');
const chat = byId('supportChat');
const conversationView = byId('supportConversationView');
const historyView = byId('supportHistoryView');
const transcript = byId('supportTranscript');
const input = byId<HTMLInputElement>('supportMessageInput');
const form = byId<HTMLFormElement>('supportForm');
const historyTitle = byId('supportHistoryTitle');
const historyList = byId('supportConversationList');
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
  return document.body.classList.contains('pz-support-open');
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
  document.body.classList.toggle('pz-support-open', open);
  launcher.setAttribute('aria-expanded', String(open));
  if (!open && (fromButton || panel.contains(document.activeElement)))
    launcher.focus({ preventScroll: true });
  panel.toggleAttribute('inert', !open);
  panel.setAttribute('aria-hidden', String(!open));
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
  }
  schedulePoll();
}

function restorePanel() {
  const stored = previousSelection();
  const savedId = typeof stored?.threadId === 'string' ? stored.threadId : null;
  const focused = panel.contains(document.activeElement);
  pending =
    stored?.pending?.until > Date.now() && typeof stored.pending.threadId === 'string'
      ? stored.pending
      : null;
  if (savedId !== selected.id) {
    saveDraft();
    selected = savedId ? getConversation(savedId) : blankConversation();
    input.value = selected.draft;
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
  chat.dataset.view = showingHistory ? 'history' : 'conversation';
  showHistoryButton.hidden = showingHistory;
  newButton.hidden = !showingHistory;
  closeButton.hidden = showingHistory;
  backButton.hidden = !showingHistory;
  if (!showingHistory) renderConversation();
  else renderHistory();
  const visible = showingHistory ? historyView : conversationView;
  const hidden = showingHistory ? conversationView : historyView;
  visible.removeAttribute('inert');
  visible.setAttribute('aria-hidden', 'false');
  if (moveFocus) (showingHistory ? historyTitle : showHistoryButton).focus({ preventScroll: true });
  hidden.setAttribute('inert', '');
  hidden.setAttribute('aria-hidden', 'true');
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
  selected.draft = input.value;
  if (!showingHistory && rendered?.conversation === selected)
    selected.scroll = transcript.scrollTop;
}

function selectConversation(conversation: Conversation) {
  saveDraft();
  selected = conversation;
  input.value = selected.draft;
  showingHistory = false;
  rememberSelection();
  updateView(true);
  if (selected.id && !selected.isDraft && selected !== sending) void loadConversation(selected);
  schedulePoll();
}

function displayStatus(id: string, text: string) {
  const field = byId(id);
  if (field.textContent !== text) field.textContent = text;
  field.hidden = !text;
}

function renderConversation() {
  const { data, optimistic, error, loadError, loading } = selected;
  const isSending = sending === selected;
  const checking = !data && pending?.threadId === selected.id && pending !== null;
  const waiting = data?.turn?.status === 'pending';
  const empty = selected.isDraft && !optimistic;
  const shiftComposer =
    conversationView.dataset.empty === 'true' &&
    !empty &&
    isOpen() &&
    !showingHistory &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const oldTop = shiftComposer ? form.getBoundingClientRect().top : 0;
  conversationView.dataset.empty = String(empty);
  conversationView.dataset.waiting = String(Boolean(isSending || checking || waiting));
  input.disabled = false;
  byId<HTMLButtonElement>('supportSendButton').disabled = Boolean(
    sending ||
      pending ||
      waiting ||
      loading ||
      loadError ||
      (selected.id && !data && !selected.attempt) ||
      !input.value.trim(),
  );
  byId('supportRetryButton').hidden = data?.turn?.status !== 'failed';
  byId<HTMLButtonElement>('supportRetryButton').disabled = Boolean(sending || pending);
  byId('supportReloadButton').hidden = !loadError;
  const more = byId<HTMLButtonElement>('supportHistoryButton');
  more.hidden = !data?.before;
  more.disabled = loading;
  displayStatus(
    'supportNotice',
    error ||
      (isSending || checking || waiting
        ? 'Aguardando resposta…'
        : loadError
          ? 'Não foi possível carregar a conversa.'
          : loading && !data
            ? 'Carregando conversa…'
            : data?.turn?.status === 'failed'
              ? 'Sua mensagem ficou registrada. Não foi possível obter a resposta.'
              : ''),
  );

  if (
    rendered?.conversation !== selected ||
    rendered.data !== data ||
    rendered.optimistic !== optimistic
  ) {
    const changed = rendered?.conversation !== selected;
    const wasAtEnd = transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop <= 48;
    const list = document.createDocumentFragment();
    const messages = data?.messages ?? [];
    for (const message of optimistic ? [...messages, optimistic] : messages) {
      const bubble = document.createElement('div');
      bubble.className = 'pz-support-bubble' + (message.role === 'user' ? ' is-user' : '');
      const author = document.createElement('span');
      author.className = 'pz-support-author';
      author.textContent = message.role === 'user' ? 'Você' : 'Assistente do Pazo';
      const text = document.createElement('p');
      text.textContent = message.content;
      bubble.append(author, text);
      list.append(bubble);
    }
    byId('supportMessagesArea').replaceChildren(list);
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

async function fetchSupport<T>(path: string, body?: SendAttempt): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), body ? 45_000 : 10_000);
  try {
    const response = await apiFetch(path, {
      signal: controller.signal,
      cache: 'no-store',
      ...(body
        ? {
            method: 'POST',
            keepalive: true,
            headers: { 'content-type': 'application/json' },
            // A tela aberta ajuda o suporte a orientar a partir de onde a pessoa está.
            body: JSON.stringify({ ...body, screen: location.hash.slice(1) || 'overview' }),
          }
        : {}),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new SupportError(
        data.error || 'Não foi possível acessar a conversa.',
        response.status,
        data.code,
        data.messageSaved,
      );
    }
    return data as T;
  } finally {
    clearTimeout(timeout);
  }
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
          replacement.draft = input.value;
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

function renderHistory() {
  const retry = byId('supportHistoryReloadButton');
  retry.hidden = !historyError;
  const more = byId<HTMLButtonElement>('supportHistoryMoreButton');
  more.hidden = !historyPage?.before;
  more.disabled = historyLoading;
  displayStatus(
    'supportHistoryNotice',
    historyError ||
      (!historyPage
        ? 'Carregando histórico…'
        : !historyPage.conversations.length
          ? 'Suas conversas aparecerão aqui.'
          : ''),
  );

  const previousFocus = historyList.contains(document.activeElement)
    ? document.activeElement?.getAttribute('data-thread-id')
    : undefined;
  const scroll = historyView.scrollTop;
  const list = document.createDocumentFragment();
  let focusTarget: HTMLButtonElement | undefined;
  const ordered = [...(historyPage?.conversations ?? [])].sort(
    (a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id),
  );
  for (const group of groupSupportHistory(ordered)) {
    const section = document.createElement('section');
    const heading = document.createElement('h4');
    heading.textContent = group.label;
    const items = document.createElement('ul');
    for (const conversation of group.conversations) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.threadId = conversation.id;
      button.textContent = conversation.title;
      if (conversation.id === selected.id) button.setAttribute('aria-current', 'true');
      if (conversation.id === previousFocus) focusTarget = button;
      item.append(button);
      items.append(item);
    }
    section.append(heading, items);
    list.append(section);
  }
  historyList.replaceChildren(list);
  historyView.scrollTop = scroll;
  focusTarget?.focus({ preventScroll: true });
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
  renderHistory();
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
    renderHistory();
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
  input.value = '';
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
      if (selected === conversation) input.value = conversation.draft;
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

function initSupportPanel() {
  launcher.addEventListener('click', () => setOpen(true, true));
  closeButton.addEventListener('click', () => {
    if (!showingHistory) setOpen(false, true);
  });
  showHistoryButton.addEventListener('click', () => setHistory(true));
  backButton.addEventListener('click', () => setHistory(false));
  newButton.addEventListener('click', () => selectConversation(blankConversation()));
  historyList.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const id = event.target.closest<HTMLButtonElement>('button[data-thread-id]')?.dataset.threadId;
    if (id) selectConversation(getConversation(id));
  });
  byId('supportHistoryReloadButton').addEventListener('click', () => {
    void loadHistory();
  });
  byId('supportHistoryMoreButton').addEventListener('click', () => {
    void loadHistory(true);
  });
  byId('supportReloadButton').addEventListener('click', () => {
    void loadConversation(selected);
  });
  byId('supportHistoryButton').addEventListener('click', () => {
    if (selected.data?.before) void loadConversation(selected, selected.data.before);
  });
  byId('supportRetryButton').addEventListener('click', () => {
    const turn = selected.data?.turn;
    if (turn?.status === 'failed' && selected.id)
      void send(selected, { threadId: selected.id, requestId: turn.requestId });
  });
  input.addEventListener('input', () => {
    selected.draft = input.value;
    renderConversation();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const message = input.value.trim();
    if (!message || byId<HTMLButtonElement>('supportSendButton').disabled) return;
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

if (panel && launcher && closeButton) initSupportPanel();
