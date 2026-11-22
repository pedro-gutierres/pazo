"use strict";
(() => {
  // src/client/support-panel.ts
  var supportState = null;
  var supportBusy = false;
  var supportRefreshing = null;
  var supportRevision = 0;
  var supportLoadError = "";
  var supportOlderMessages = [];
  var supportHistoryCursor;
  var supportHistoryLoading = false;
  var supportRenderKey = "";
  var supportNotice = "";
  var supportAttempt = null;
  var supportSavedRetry = null;
  var supportPanel = document.getElementById("supportPanel");
  var supportLauncher = document.getElementById("supportOpenButton");
  var supportClose = document.getElementById("supportCloseButton");
  var supportAccountSlug = window.__PAZO_CONTEXT__?.userSlug;
  var supportStorageKey = supportAccountSlug ? "pazo_support_open:" + supportAccountSlug : null;
  function isSupportOpen() {
    return document.body.classList.contains("pazo-support-open");
  }
  function setSupportPanelOpen(open, initiatedByUser = false) {
    document.body.classList.toggle("pazo-support-open", open);
    supportLauncher.setAttribute("aria-expanded", String(open));
    if (!open && (initiatedByUser || supportPanel.contains(document.activeElement))) {
      supportLauncher.focus({ preventScroll: true });
    }
    supportPanel.toggleAttribute("inert", !open);
    supportPanel.setAttribute("aria-hidden", String(!open));
    if (initiatedByUser && supportStorageKey) {
      try {
        if (open) sessionStorage.setItem(supportStorageKey, "1");
        else sessionStorage.removeItem(supportStorageKey);
      } catch {
      }
    }
    if (open) {
      if (initiatedByUser) document.getElementById("supportPanelTitle").focus({ preventScroll: true });
      void refreshSupportState();
    }
  }
  function restoreSupportPanel() {
    let open = isSupportOpen();
    if (supportStorageKey) {
      try {
        open = sessionStorage.getItem(supportStorageKey) === "1";
      } catch {
      }
    }
    setSupportPanelOpen(open);
  }
  function initSupportPanel() {
    supportLauncher.addEventListener("click", () => setSupportPanelOpen(true, true));
    supportClose.addEventListener("click", () => setSupportPanelOpen(false, true));
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) restoreSupportPanel();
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
    restoreSupportPanel();
  }
  function renderSupportView() {
    const input = document.getElementById("supportMessageInput");
    const reset = document.getElementById("supportResetButton");
    reset.hidden = !supportState?.threadId;
    reset.disabled = supportBusy;
    input.disabled = supportBusy || !supportState;
    document.getElementById("supportSendButton").disabled = input.disabled;
    const notice = document.getElementById("supportNotice");
    const status = supportNotice || (!supportState ? supportLoadError || "Carregando conversa\u2026" : "");
    if (notice.textContent !== status) notice.textContent = status;
    notice.hidden = !status;
    document.getElementById("supportReloadButton").hidden = Boolean(supportState) || !supportLoadError;
    updateSupportRetryButton();
    const historyButton = document.getElementById("supportHistoryButton");
    historyButton.hidden = !supportHistoryBefore();
    historyButton.disabled = supportHistoryLoading || supportBusy;
    renderSupportMessages([...supportOlderMessages, ...supportState?.messages ?? []]);
  }
  function supportHistoryBefore() {
    return supportHistoryCursor === void 0 ? supportState?.before : supportHistoryCursor;
  }
  function updateSupportRetryButton() {
    const retry = document.getElementById("supportRetryButton");
    retry.hidden = !supportSavedRetry || Boolean(document.getElementById("supportMessageInput").value.trim());
    retry.disabled = supportBusy || !supportState;
  }
  async function loadOlderSupportMessages() {
    const before = supportHistoryBefore();
    if (!before || supportHistoryLoading || supportBusy) return;
    const revision = supportRevision;
    const threadId = supportState.threadId;
    supportHistoryLoading = true;
    renderSupportView();
    try {
      const data = await fetchSupport("/api/support?before=" + encodeURIComponent(before));
      if (revision !== supportRevision || threadId !== supportState?.threadId || data.threadId !== threadId) return;
      const known = new Set([...supportOlderMessages, ...supportState.messages].map((turn) => turn.id));
      supportOlderMessages = [...data.messages.filter((turn) => !known.has(turn.id)), ...supportOlderMessages];
      supportHistoryCursor = data.before ?? null;
      supportNotice = "";
      const container = document.getElementById("supportTranscript");
      const previousHeight = container.scrollHeight;
      const previousScroll = container.scrollTop;
      renderSupportView();
      container.scrollTop = previousScroll + container.scrollHeight - previousHeight;
    } catch {
      if (revision === supportRevision) supportNotice = "N\xE3o foi poss\xEDvel carregar as mensagens anteriores. Tente novamente.";
    } finally {
      supportHistoryLoading = false;
      renderSupportView();
    }
  }
  function renderSupportMessages(messages) {
    const thread = supportState?.threadId ?? "";
    const key = JSON.stringify([thread, messages]);
    if (supportRenderKey === key) return;
    supportRenderKey = key;
    const container = document.getElementById("supportTranscript");
    const previousScroll = container.scrollTop;
    const stickToEnd = container.dataset.thread !== thread || container.scrollHeight - container.clientHeight - previousScroll <= 48;
    container.dataset.thread = thread;
    const items = document.createDocumentFragment();
    for (const turn of messages) {
      const bubble = document.createElement("div");
      bubble.className = "pazo-support-bubble" + (turn.role === "user" ? " is-user" : "");
      const author = document.createElement("span");
      author.className = "pazo-support-author";
      author.textContent = turn.role === "user" ? "Voc\xEA" : "Assistente do Pazo";
      const content = document.createElement("p");
      content.textContent = turn.content;
      bubble.append(author, content);
      items.append(bubble);
    }
    document.getElementById("supportMessagesArea").replaceChildren(items);
    container.scrollTop = stickToEnd ? container.scrollHeight : previousScroll;
  }
  function applySupportState(data) {
    const changedThread = supportState?.threadId !== data.threadId;
    if (changedThread) {
      if (supportState?.threadId) supportSavedRetry = null;
      supportOlderMessages = [];
      supportHistoryCursor = void 0;
    } else if (supportHistoryCursor !== void 0) {
      const latest = new Set(data.messages.map((turn) => turn.id));
      supportOlderMessages = [...supportOlderMessages, ...supportState.messages].filter((turn) => !latest.has(turn.id));
    }
    supportState = data;
  }
  async function fetchSupport(path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), body ? 45e3 : 1e4);
    try {
      const response = await fetch(path, {
        signal: controller.signal,
        cache: "no-store",
        ...body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = new Error(data.error || "N\xE3o foi poss\xEDvel acessar a conversa. Tente novamente.");
        error.status = response.status;
        error.code = data.code;
        error.messageSaved = data.messageSaved === true;
        throw error;
      }
      if (!Array.isArray(data.messages)) {
        throw new Error("N\xE3o foi poss\xEDvel carregar a conversa. Tente novamente.");
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }
  async function refreshSupportState({ background = false, afterMutation = false } = {}) {
    if (supportRefreshing && afterMutation) await supportRefreshing.catch(() => {
    });
    if (supportRefreshing || supportBusy) return;
    const revision = supportRevision;
    if (!background) {
      supportLoadError = "";
      renderSupportView();
    }
    const request = fetchSupport("/api/support");
    supportRefreshing = request;
    try {
      const data = await request;
      if (supportRevision === revision) {
        supportLoadError = "";
        applySupportState(data);
      }
    } catch {
      if (supportRevision === revision) supportLoadError = "N\xE3o foi poss\xEDvel atualizar a conversa. Tente novamente.";
    } finally {
      supportRefreshing = null;
      if (supportRevision === revision) renderSupportView();
    }
  }
  async function changeSupportState(path, body, { pending, onSuccess, onError } = {}) {
    if (supportBusy) return;
    supportBusy = true;
    supportRevision++;
    supportNotice = pending;
    renderSupportView();
    let refresh = false;
    try {
      const data = await fetchSupport(path, body);
      applySupportState(data);
      onSuccess?.(data);
      supportNotice = "";
    } catch (error) {
      refresh = [409, 502].includes(error.status);
      supportNotice = error.messageSaved ? "Sua mensagem ficou registrada. A IA est\xE1 indispon\xEDvel no momento." : error.status === 429 ? "Aguarde um momento antes de tentar novamente." : error.status ? error.message : "N\xE3o foi poss\xEDvel concluir. Confira sua conex\xE3o e tente novamente.";
      onError?.(error);
    } finally {
      supportBusy = false;
      renderSupportView();
      if (refresh) await refreshSupportState({ background: true, afterMutation: true });
    }
  }
  async function handleSupportSubmit(event) {
    event.preventDefault();
    const input = document.getElementById("supportMessageInput");
    if (input.disabled || !input.value.trim()) return;
    const message = input.value.trim();
    if (supportAttempt?.message !== message) supportAttempt = { message, requestId: crypto.randomUUID(), threadId: supportState.threadId };
    await sendSupportAttempt(supportAttempt);
  }
  async function retrySavedSupportMessage() {
    if (!supportSavedRetry || supportBusy || !supportState || document.getElementById("supportMessageInput").value.trim()) return;
    await sendSupportAttempt(supportSavedRetry);
  }
  async function sendSupportAttempt(attempt) {
    const input = document.getElementById("supportMessageInput");
    await changeSupportState("/api/support/chat", attempt, {
      pending: "Enviando mensagem\u2026",
      onSuccess: () => {
        supportSavedRetry = null;
        supportAttempt = null;
        input.value = "";
      },
      onError: (error) => {
        if (error.messageSaved) {
          supportSavedRetry = attempt;
          supportAttempt = null;
          input.value = "";
        } else if (error.status >= 400 && error.status < 500 && error.status !== 429 && error.code !== "REQUEST_PENDING") {
          supportAttempt = null;
          if (supportSavedRetry === attempt) supportSavedRetry = null;
        }
      }
    });
    const focused = document.activeElement;
    const canRestoreFocus = focused?.tagName === "BODY" || focused?.id === "supportMessageInput" || focused?.id === "supportSendButton";
    if (isSupportOpen() && !input.disabled && canRestoreFocus) {
      input.focus({ preventScroll: true });
    }
  }
  async function resetSupportConversation() {
    if (supportBusy || !supportState?.threadId) return;
    await changeSupportState("/api/support/reset", { threadId: supportState.threadId }, {
      pending: "Iniciando nova conversa\u2026",
      onSuccess: () => {
        supportAttempt = null;
        supportSavedRetry = null;
        document.getElementById("supportMessageInput").value = "";
      }
    });
  }
  Object.assign(window, {
    updateSupportRetryButton,
    loadOlderSupportMessages,
    refreshSupportState,
    handleSupportSubmit,
    retrySavedSupportMessage,
    resetSupportConversation
  });
  if (supportPanel && supportLauncher && supportClose) initSupportPanel();
})();
