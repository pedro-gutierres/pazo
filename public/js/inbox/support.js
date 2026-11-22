"use strict";
(() => {
  // src/client/support-history.ts
  var LABELS = ["Hoje", "Ontem", "Esta semana", "\xDAltimos 30 dias", "\xDAltimos 6 meses", "\xDAltimo ano"];
  var DAY_MS = 864e5;
  var brazilDay = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  });
  function calendarDay(timestamp) {
    const parts = Object.fromEntries(brazilDay.formatToParts(timestamp).map(({ type, value }) => [type, value]));
    return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
  }
  function groupSupportHistory(conversations2, now = Date.now()) {
    const today = calendarDay(now);
    const weekStart = today - (new Date(today).getUTCDay() + 6) % 7 * DAY_MS;
    const sixMonths = new Date(today);
    const dayOfMonth = sixMonths.getUTCDate();
    sixMonths.setUTCMonth(sixMonths.getUTCMonth() - 6, 1);
    const monthEnd = new Date(sixMonths);
    monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
    sixMonths.setUTCDate(Math.min(dayOfMonth, monthEnd.getUTCDate()));
    const starts = [today, today - DAY_MS, weekStart, today - 29 * DAY_MS, sixMonths.getTime()];
    const groups = LABELS.map((label) => ({ label, conversations: [] }));
    for (const conversation of conversations2) {
      const updated = calendarDay(Date.parse(conversation.updatedAt));
      const group = starts.findIndex((start) => updated >= start);
      groups[group === -1 ? groups.length - 1 : group].conversations.push(conversation);
    }
    return groups.filter((group) => group.conversations.length);
  }

  // src/client/support-panel.ts
  var SupportError = class extends Error {
    constructor(message, status, code, messageSaved = false) {
      super(message);
      this.status = status;
      this.code = code;
      this.messageSaved = messageSaved;
    }
    status;
    code;
    messageSaved;
  };
  function blankConversation(id = null) {
    return { id, isDraft: id === null, draft: "", scroll: null, data: null, loading: false, error: "", loadError: false, attempt: null, optimistic: null };
  }
  function byId(id) {
    return document.getElementById(id);
  }
  var panel = byId("supportPanel");
  var launcher = byId("supportOpenButton");
  var closeButton = byId("supportCloseButton");
  var toolbarTitle = byId("supportPanelTitle");
  var showHistoryButton = byId("supportShowHistoryButton");
  var newButton = byId("supportNewButton");
  var backButton = byId("supportBackButton");
  var chat = byId("supportChat");
  var conversationView = byId("supportConversationView");
  var historyView = byId("supportHistoryView");
  var transcript = byId("supportTranscript");
  var input = byId("supportMessageInput");
  var form = byId("supportForm");
  var historyTitle = byId("supportHistoryTitle");
  var historyList = byId("supportConversationList");
  var accountSlug = window.__PAZO_CONTEXT__?.userSlug;
  var openKey = accountSlug ? "pazo_support_open:" + accountSlug : null;
  var selectionKey = accountSlug ? "pazo_support_selection:" + accountSlug : null;
  var conversations = /* @__PURE__ */ new Map();
  var selected = blankConversation();
  var showingHistory = false;
  var pending = null;
  var sending = null;
  var pollTimer;
  var historyPage = null;
  var historyLoading = false;
  var historyError = "";
  var reloadHistory = false;
  var rendered = null;
  function isOpen() {
    return document.body.classList.contains("pazo-support-open");
  }
  function rememberSelection() {
    if (!selectionKey) return;
    try {
      sessionStorage.setItem(selectionKey, JSON.stringify({
        threadId: !selected.isDraft || sending === selected || pending?.threadId === selected.id ? selected.id : null,
        history: showingHistory,
        pending
      }));
    } catch {
    }
  }
  function previousSelection() {
    if (!selectionKey) return null;
    try {
      return JSON.parse(sessionStorage.getItem(selectionKey) ?? "null");
    } catch {
      return null;
    }
  }
  function getConversation(id) {
    const existing = conversations.get(id);
    if (existing) return existing;
    const conversation = blankConversation(id);
    conversations.set(id, conversation);
    return conversation;
  }
  function setOpen(open, fromButton = false) {
    document.body.classList.toggle("pazo-support-open", open);
    launcher.setAttribute("aria-expanded", String(open));
    if (!open && (fromButton || panel.contains(document.activeElement))) launcher.focus({ preventScroll: true });
    panel.toggleAttribute("inert", !open);
    panel.setAttribute("aria-hidden", String(!open));
    if (fromButton && openKey) {
      try {
        if (open) sessionStorage.setItem(openKey, "1");
        else sessionStorage.removeItem(openKey);
      } catch {
      }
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
    const savedId = typeof stored?.threadId === "string" ? stored.threadId : null;
    const focused = panel.contains(document.activeElement);
    pending = stored?.pending?.until > Date.now() && typeof stored.pending.threadId === "string" ? stored.pending : null;
    if (savedId !== selected.id) {
      saveDraft();
      selected = savedId ? getConversation(savedId) : blankConversation();
      input.value = selected.draft;
    }
    showingHistory = stored?.history === true;
    let open = isOpen();
    try {
      if (openKey) open = sessionStorage.getItem(openKey) === "1";
    } catch {
    }
    if (focused && open) toolbarTitle.focus({ preventScroll: true });
    setOpen(open);
  }
  function updateView(moveFocus = false) {
    chat.dataset.view = showingHistory ? "history" : "conversation";
    showHistoryButton.hidden = showingHistory;
    newButton.hidden = !showingHistory;
    closeButton.hidden = showingHistory;
    backButton.hidden = !showingHistory;
    if (!showingHistory) renderConversation();
    else renderHistory();
    const visible = showingHistory ? historyView : conversationView;
    const hidden = showingHistory ? conversationView : historyView;
    visible.removeAttribute("inert");
    visible.setAttribute("aria-hidden", "false");
    if (moveFocus) (showingHistory ? historyTitle : showHistoryButton).focus({ preventScroll: true });
    hidden.setAttribute("inert", "");
    hidden.setAttribute("aria-hidden", "true");
  }
  function setHistory(show) {
    saveDraft();
    showingHistory = show;
    rememberSelection();
    updateView(true);
    if (show) void loadHistory();
    else if (selected.id && !selected.isDraft && selected !== sending) void loadConversation(selected);
    schedulePoll();
  }
  function saveDraft() {
    selected.draft = input.value;
    if (!showingHistory && rendered?.conversation === selected) selected.scroll = transcript.scrollTop;
  }
  function selectConversation(conversation) {
    saveDraft();
    selected = conversation;
    input.value = selected.draft;
    showingHistory = false;
    rememberSelection();
    updateView(true);
    if (selected.id && !selected.isDraft && selected !== sending) void loadConversation(selected);
    schedulePoll();
  }
  function displayStatus(id, text) {
    const field = byId(id);
    if (field.textContent !== text) field.textContent = text;
    field.hidden = !text;
  }
  function renderConversation() {
    const { data, optimistic, error, loadError, loading } = selected;
    const isSending = sending === selected;
    const checking = !data && pending?.threadId === selected.id && pending !== null;
    const waiting = data?.turn?.status === "pending";
    const empty = selected.isDraft && !optimistic;
    const shiftComposer = conversationView.dataset.empty === "true" && !empty && isOpen() && !showingHistory && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const oldTop = shiftComposer ? form.getBoundingClientRect().top : 0;
    conversationView.dataset.empty = String(empty);
    conversationView.dataset.waiting = String(Boolean(isSending || checking || waiting));
    input.disabled = false;
    byId("supportSendButton").disabled = Boolean(sending || pending || waiting || loading || loadError || selected.id && !data && !selected.attempt || !input.value.trim());
    byId("supportRetryButton").hidden = data?.turn?.status !== "failed";
    byId("supportRetryButton").disabled = Boolean(sending || pending);
    byId("supportReloadButton").hidden = !loadError;
    const more = byId("supportHistoryButton");
    more.hidden = !data?.before;
    more.disabled = loading;
    displayStatus("supportNotice", error || (isSending || checking || waiting ? "Aguardando resposta\u2026" : loadError ? "N\xE3o foi poss\xEDvel carregar a conversa." : loading && !data ? "Carregando conversa\u2026" : data?.turn?.status === "failed" ? "Sua mensagem ficou registrada. N\xE3o foi poss\xEDvel obter a resposta." : ""));
    if (rendered?.conversation !== selected || rendered.data !== data || rendered.optimistic !== optimistic) {
      const changed = rendered?.conversation !== selected;
      const wasAtEnd = transcript.scrollHeight - transcript.clientHeight - transcript.scrollTop <= 48;
      const list = document.createDocumentFragment();
      const messages = data?.messages ?? [];
      for (const message of optimistic ? [...messages, optimistic] : messages) {
        const bubble = document.createElement("div");
        bubble.className = "pazo-support-bubble" + (message.role === "user" ? " is-user" : "");
        const author = document.createElement("span");
        author.className = "pazo-support-author";
        author.textContent = message.role === "user" ? "Voc\xEA" : "Assistente do Pazo";
        const text = document.createElement("p");
        text.textContent = message.content;
        bubble.append(author, text);
        list.append(bubble);
      }
      byId("supportMessagesArea").replaceChildren(list);
      if (changed) transcript.scrollTop = selected.scroll ?? transcript.scrollHeight;
      else if (wasAtEnd || optimistic) transcript.scrollTop = transcript.scrollHeight;
      rendered = { conversation: selected, data, optimistic };
    }
    if (shiftComposer && form.animate) {
      const offset = oldTop - form.getBoundingClientRect().top;
      if (offset) form.animate(
        [{ transform: "translateY(" + offset + "px)" }, { transform: "translateY(0)" }],
        { duration: 300, easing: "cubic-bezier(.22,1,.36,1)" }
      );
    }
  }
  function refreshConversationView(conversation) {
    if (selected === conversation && !showingHistory && isOpen()) renderConversation();
  }
  async function fetchSupport(path, body) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), body ? 45e3 : 1e4);
    try {
      const response = await fetch(path, {
        signal: controller.signal,
        cache: "no-store",
        ...body ? { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new SupportError(data.error || "N\xE3o foi poss\xEDvel acessar a conversa.", response.status, data.code, data.messageSaved);
      }
      return data;
    } finally {
      clearTimeout(timeout);
    }
  }
  function applyConversation(conversation, fresh, older = false) {
    const previous = conversation.data;
    if (previous) {
      const firstNew = fresh.messages[0]?.id;
      const known = new Map(previous.messages.map((message) => [message.id, message]));
      for (const message of fresh.messages) known.set(message.id, message);
      fresh.messages = [...known.values()].sort((a, b) => a.id.length - b.id.length || a.id.localeCompare(b.id));
      if (!older && firstNew !== fresh.messages[0]?.id) {
        fresh.before = previous.before;
      }
    }
    conversation.data = older && previous ? { ...previous, messages: fresh.messages, before: fresh.before } : fresh;
    conversation.loadError = false;
    conversation.isDraft = false;
    conversation.optimistic = null;
  }
  async function loadConversation(conversation, before) {
    if (!conversation.id || conversation.loading || conversation === sending) return;
    const id = conversation.id;
    conversation.loading = true;
    conversation.loadError = false;
    refreshConversationView(conversation);
    try {
      const params = new URLSearchParams({ threadId: id });
      if (before) params.set("before", before);
      const data = await fetchSupport("/api/support?" + params.toString());
      if (conversation === sending || data.threadId !== id) return;
      const anchored = Boolean(before && selected === conversation && !showingHistory && isOpen());
      const height = anchored ? transcript.scrollHeight : 0;
      const top = anchored ? transcript.scrollTop : 0;
      applyConversation(conversation, data, Boolean(before));
      if (pending?.threadId === id && data.turn?.status !== "pending" && !before) {
        pending = null;
        if (!data.turn) conversation.error = "";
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
      } else if (before) conversation.error = "N\xE3o foi poss\xEDvel carregar as mensagens anteriores.";
      else if (!conversation.data) conversation.loadError = true;
      else if (conversation.data.turn?.status === "pending" && conversation.data.turn.leaseUntil <= Date.now()) {
        conversation.data.turn = { ...conversation.data.turn, status: "failed" };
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
      if (showingHistory && sending.isDraft && !historyPage?.conversations.some((item) => item.id === sending.id)) {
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
    const conversation = pending ? getConversation(pending.threadId) : !showingHistory && selected.data?.turn?.status === "pending" ? selected : null;
    if (!conversation || conversation.loading) return;
    pollTimer = setTimeout(() => {
      void loadConversation(conversation);
    }, 1500);
  }
  function renderHistory() {
    const retry = byId("supportHistoryReloadButton");
    retry.hidden = !historyError;
    const more = byId("supportHistoryMoreButton");
    more.hidden = !historyPage?.before;
    more.disabled = historyLoading;
    displayStatus("supportHistoryNotice", historyError || (!historyPage ? "Carregando hist\xF3rico\u2026" : !historyPage.conversations.length ? "Suas conversas aparecer\xE3o aqui." : ""));
    const previousFocus = historyList.contains(document.activeElement) ? document.activeElement?.getAttribute("data-thread-id") : void 0;
    const scroll = historyView.scrollTop;
    const list = document.createDocumentFragment();
    let focusTarget;
    const ordered = [...historyPage?.conversations ?? []].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
    for (const group of groupSupportHistory(ordered)) {
      const section = document.createElement("section");
      const heading = document.createElement("h4");
      heading.textContent = group.label;
      const items = document.createElement("ul");
      for (const conversation of group.conversations) {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.threadId = conversation.id;
        button.textContent = conversation.title;
        if (conversation.id === selected.id) button.setAttribute("aria-current", "true");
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
    if (append && !historyPage?.before) return;
    historyLoading = true;
    historyError = "";
    renderHistory();
    try {
      const suffix = append ? "?before=" + encodeURIComponent(historyPage.before) : "";
      const page = await fetchSupport("/api/support/conversations" + suffix);
      if (append || preservePages && historyPage?.conversations.length > 30) {
        if (!append) page.before = historyPage.before;
        const entries = new Map(historyPage.conversations.map((item) => [item.id, item]));
        for (const item of page.conversations) entries.set(item.id, item);
        page.conversations = [...entries.values()];
      }
      historyPage = page;
    } catch {
      historyError = "N\xE3o foi poss\xEDvel carregar o hist\xF3rico.";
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
  function isPending(conversation) {
    return conversation.data?.turn?.status === "pending";
  }
  async function send(conversation, attempt) {
    if (sending || pending || isPending(conversation)) return;
    sending = conversation;
    conversation.error = "";
    conversation.attempt = attempt;
    conversation.draft = "";
    conversation.optimistic = attempt.message !== void 0 ? {
      id: "pending",
      role: "user",
      content: attempt.message,
      createdAt: ""
    } : null;
    input.value = "";
    pending = { threadId: attempt.threadId, until: Date.now() + 45e3 };
    rememberSelection();
    renderConversation();
    try {
      const state = await fetchSupport("/api/support/chat", attempt);
      applyConversation(conversation, state);
      conversation.attempt = null;
    } catch (error) {
      const saved = error instanceof SupportError && error.messageSaved;
      conversation.optimistic = null;
      if (!saved && attempt.message !== void 0 && !conversation.draft) {
        conversation.draft = attempt.message;
        if (selected === conversation) input.value = conversation.draft;
      }
      conversation.error = saved ? "Sua mensagem ficou registrada. A IA est\xE1 indispon\xEDvel no momento." : error instanceof SupportError ? error.message : "N\xE3o foi poss\xEDvel concluir. Confira sua conex\xE3o e tente novamente.";
      if (saved || !(error instanceof SupportError) || error.code === "REQUEST_PENDING" || error.status === 409) {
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
    launcher.addEventListener("click", () => setOpen(true, true));
    closeButton.addEventListener("click", () => {
      if (!showingHistory) setOpen(false, true);
    });
    showHistoryButton.addEventListener("click", () => setHistory(true));
    backButton.addEventListener("click", () => setHistory(false));
    newButton.addEventListener("click", () => selectConversation(blankConversation()));
    historyList.addEventListener("click", (event) => {
      const id = event.target.closest("button[data-thread-id]")?.dataset.threadId;
      if (id) selectConversation(getConversation(id));
    });
    byId("supportHistoryReloadButton").addEventListener("click", () => {
      void loadHistory();
    });
    byId("supportHistoryMoreButton").addEventListener("click", () => {
      void loadHistory(true);
    });
    byId("supportReloadButton").addEventListener("click", () => {
      void loadConversation(selected);
    });
    byId("supportHistoryButton").addEventListener("click", () => {
      if (selected.data?.before) void loadConversation(selected, selected.data.before);
    });
    byId("supportRetryButton").addEventListener("click", () => {
      const turn = selected.data?.turn;
      if (turn?.status === "failed" && selected.id) void send(selected, { threadId: selected.id, requestId: turn.requestId });
    });
    input.addEventListener("input", () => {
      selected.draft = input.value;
      renderConversation();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const message = input.value.trim();
      if (!message || byId("supportSendButton").disabled) return;
      const id = selected.id ?? crypto.randomUUID();
      if (!selected.id) {
        selected.id = id;
        conversations.set(id, selected);
      }
      const attempt = selected.attempt?.message === message ? selected.attempt : {
        threadId: id,
        requestId: crypto.randomUUID(),
        message,
        ...selected.isDraft ? { newThread: true } : {}
      };
      void send(selected, attempt);
    });
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) restorePanel();
    });
    const viewport = window.visualViewport;
    if (viewport) {
      const syncHeight = () => {
        const keyboardViewport = viewport.scale === 1 && viewport.height < window.innerHeight;
        if (keyboardViewport) document.body.style.setProperty("--pazo-dashboard-height", viewport.height + "px");
        else document.body.style.removeProperty("--pazo-dashboard-height");
      };
      viewport.addEventListener("resize", syncHeight);
      syncHeight();
    }
    restorePanel();
  }
  if (panel && launcher && closeButton) initSupportPanel();
})();
