"use strict";
(() => {
  // src/dashboard-navigation.ts
  var channelNames = { whatsapp: "WhatsApp", instagram: "Instagram" };
  function channelTab(channel, page) {
    return `${channel}-${page}`;
  }
  function conversationTab(channel) {
    return channel === "instagram" ? "conversas/instagram" : "conversas";
  }
  function simulationTab(channel) {
    return "painel/simular/" + channel;
  }

  // src/client/onboarding-page.ts
  var currentAccess = null;
  var getCurrentUser = () => typeof window !== "undefined" && window.currentUser ? window.currentUser : typeof currentUser !== "undefined" ? currentUser : null;
  var onboardingBusy = false;
  var activationChannels = [];
  var onboardingRequestId = 0;
  var onboardingRequests = 0;
  async function loadOnboarding({ background = false } = {}) {
    if (background && onboardingRequests) return false;
    const requestId = ++onboardingRequestId;
    onboardingRequests++;
    let networkFailure = false, status = 0;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1e4);
    try {
      let response;
      try {
        response = await fetch("/api/onboarding", { signal: controller.signal });
      } catch (error) {
        networkFailure = true;
        throw error;
      }
      status = response.status;
      if (status === 401 || status === 403) {
        const error = new Error(status === 401 ? "Sua sess\xE3o expirou. Entre novamente para continuar." : "Seu acesso \xE0 conta est\xE1 indispon\xEDvel. Entre novamente para verificar.");
        throw error;
      }
      const data = await response.json();
      if (requestId !== onboardingRequestId) return false;
      if (!response.ok) throw new Error(data.error);
      if (!data.access || typeof data.access !== "object") throw new Error("INVALID_ONBOARDING_RESPONSE");
      const hadHistory = currentAccess && currentAccess.can_read_history;
      currentAccess = data.access;
      const renderFn = typeof window !== "undefined" && window.renderOnboarding && window.renderOnboarding !== renderOnboarding ? window.renderOnboarding : renderOnboarding;
      renderFn();
      setOnboardingRefreshNotice("");
      if (!hadHistory && currentAccess.can_read_history && typeof startPolling === "function") {
        startPolling();
        if (document.body.dataset.view === "chat") {
          await loadConversations(false);
        }
      }
      return true;
    } catch (error) {
      if (requestId !== onboardingRequestId) return false;
      const temporary = networkFailure || controller.signal.aborted || status === 429 || status >= 500;
      if (background && temporary) {
        setOnboardingRefreshNotice("Atualiza\xE7\xE3o autom\xE1tica temporariamente indispon\xEDvel. Seus dados em edi\xE7\xE3o foram mantidos. Tentaremos novamente.");
      } else {
        const message = status === 401 || status === 403 ? error.message : temporary ? "N\xE3o foi poss\xEDvel atualizar o status da conta. Verifique sua conex\xE3o e tente novamente." : "N\xE3o foi poss\xEDvel verificar o status da conta. Recarregue a p\xE1gina para tentar novamente.";
        showToast(message, "amber");
      }
      if (!temporary && status !== 401 && status !== 403) console.error("[ONBOARDING_REFRESH]", error);
      else console.warn("[ONBOARDING_REFRESH]", { status, networkFailure });
      return false;
    } finally {
      clearTimeout(timeout);
      onboardingRequests--;
    }
  }
  function setOnboardingRefreshNotice(message) {
    const notice = document.getElementById("onboardingRefreshNotice");
    if (notice) {
      notice.textContent = message;
      notice.classList.toggle("hidden", !message);
    }
  }
  function readinessAction(blocker, channel) {
    const actions = {
      business_data: { label: "Preencher informa\xE7\xF5es do neg\xF3cio", tab: "workspace-settings", focus: "trainingSchedule" },
      business_hours: { label: "Informar os hor\xE1rios da equipe", tab: "workspace-settings", focus: "trainingSchedule" },
      bookable_offer: { label: "Cadastrar um servi\xE7o com dura\xE7\xE3o", tab: "workspace-settings", focus: "addBusinessOffer" },
      agenda_setup: { label: "Habilitar Agenda", tab: "workspace-settings", focus: "wsEditAgenda" },
      agenda: { label: "Configurar disponibilidade na Agenda", tab: "agenda" },
      purchase_link: { label: "Adicionar link de compra", tab: channelTab(channel, "parametros") },
      whatsapp_connection: { label: "Conectar ou verificar WhatsApp", tab: "whatsapp-conexao" },
      instagram_connection: { label: "Conectar Instagram", tab: "instagram-conexao" }
    };
    return actions[blocker];
  }
  function renderChannelReadinessActions(access, canManage) {
    for (const channel of ["whatsapp", "instagram"]) {
      const list = document.getElementById(channel + "ReadinessActions");
      if (!list) continue;
      const actions = canManage ? (access.channels?.[channel]?.blockers ?? []).map((blocker) => readinessAction(blocker, channel)) : [];
      list.hidden = actions.length === 0;
      if (list.textContent === actions.map((action) => action.label).join("")) continue;
      list.replaceChildren(...actions.map((action) => {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "pazo-text-button";
        button.textContent = action.label;
        button.addEventListener("click", () => selectNavigationTab(action.tab, action));
        item.append(button);
        return item;
      }));
    }
  }
  var setupChannelSelect = document.getElementById("attendanceSetupChannel");
  var setupChannel;
  var setupChannelKey = () => "pazo_attendance_channel:" + (window.__PAZO_CONTEXT__?.workspaceSlug || getCurrentUser()?.tenantId || "");
  function selectSetupChannel(channel) {
    setupChannel = channel;
    try {
      sessionStorage.setItem(setupChannelKey(), setupChannel);
    } catch {
    }
    if (currentAccess) renderAttendanceSetup(currentAccess, getCurrentUser()?.canManageWorkspace === true);
  }
  setupChannelSelect?.addEventListener("change", () => {
    selectSetupChannel(setupChannelSelect.value === "instagram" ? "instagram" : "whatsapp");
  });
  window.openAttendanceSimulation = async (channel) => {
    selectSetupChannel(channel);
    const section = document.getElementById("attendanceSimulation");
    if (section?.hidden) await loadOnboarding();
    else void loadOnboarding();
    if (!section || section.hidden || document.body.dataset.view !== "painel" || setupChannel !== channel) return;
    section.scrollIntoView({ block: "start" });
    document.getElementById("simulationHeading")?.focus({ preventScroll: true });
  };
  function setupNextAction(access, channel) {
    const state = access.channels[channel];
    if (!access.setup.has_offer) return { label: "Cadastrar a primeira oferta", tab: "workspace-settings", focus: "addBusinessOffer" };
    if (!access.setup.has_business_info) return { label: "Adicionar informa\xE7\xF5es do neg\xF3cio", tab: "workspace-settings", focus: "trainingSchedule" };
    if (!state.objective_configured) return { label: "Definir o objetivo do canal", tab: channelTab(channel, "parametros") };
    if (state.blockers.length) return readinessAction(state.blockers[0], channel);
    if (state.can_operate) return { label: "Abrir conversas", tab: conversationTab(channel) };
    return { label: "Revisar ativa\xE7\xE3o" };
  }
  function renderAttendanceSetup(access, canManage) {
    const section = document.getElementById("attendanceSetup");
    const user = getCurrentUser();
    const workspace = [user?.userId, user?.tenantId, window.__PAZO_CONTEXT__?.workspaceSlug].join(":");
    section.hidden = !canManage || !access.setup;
    if (section.hidden) {
      window.syncAttendanceSimulation?.("whatsapp", false, false, workspace);
      return;
    }
    let savedChannel = null;
    try {
      savedChannel = sessionStorage.getItem(setupChannelKey());
    } catch {
    }
    if (!setupChannel && (savedChannel === "instagram" || savedChannel === "whatsapp")) setupChannel = savedChannel;
    const channel = setupChannel ?? (access.channels.instagram.objective_configured && !access.channels.whatsapp.objective_configured ? "instagram" : "whatsapp");
    setupChannelSelect.value = channel;
    const state = access.channels[channel];
    window.syncAttendanceSimulation?.(channel, state.readiness.training, canManage, workspace);
    const parameters = channelTab(channel, "parametros");
    const objective = {
      qualify_handoff: ["Qualificar e encaminhar \xE0 equipe", "A IA segue as perguntas da Base de Atendimento. A equipe assume na pr\xF3pria conversa."],
      sell_link: ["Enviar link de compra", "A IA responde \xE0s d\xFAvidas e compartilha o link salvo conforme suas orienta\xE7\xF5es."],
      schedule: ["Agendar um hor\xE1rio", "A IA oferece os servi\xE7os agend\xE1veis e os hor\xE1rios dispon\xEDveis na Agenda."],
      support_triage: ["Fazer triagem de suporte", "A IA identifica o problema e responde com a Base de Atendimento."]
    }[state.objective];
    const action = setupNextAction(access, channel);
    document.getElementById("attendanceSetupHeading").textContent = state.objective_configured ? channelNames[channel] + " \xB7 " + objective[0] : "Configurar atendimento";
    document.getElementById("attendanceSetupSummary").textContent = !access.setup.has_offer ? "Cadastre o nome e uma breve descri\xE7\xE3o do que voc\xEA vende. A IA usa esses dados nos dois canais." : !access.setup.has_business_info ? "Informe hor\xE1rios da equipe, pagamento, localiza\xE7\xE3o ou outras informa\xE7\xF5es que a IA pode comunicar." : state.objective_configured ? objective[1] : "Escolha o resultado que a IA deve buscar neste canal.";
    const button = document.getElementById("attendanceSetupNext");
    button.textContent = action.label;
    button.onclick = () => action.tab ? selectNavigationTab(action.tab, action) : toggleWorkspaceOperational();
    const simulation = document.getElementById("attendanceSetupSimulation");
    simulation.hidden = false;
    simulation.classList.remove("hidden");
    simulation.onclick = () => selectNavigationTab(simulationTab(channel));
    document.getElementById("attendanceSetupEditChannel").onclick = () => selectNavigationTab(parameters);
  }
  function renderOnboarding() {
    const access = currentAccess;
    if (!access) return;
    const profileLabel = access.modules?.health ? "Sa\xFAde" : "Neg\xF3cio";
    const canManage = getCurrentUser()?.canManageWorkspace === true;
    const agenda = access.modules?.agenda === true;
    const lbl = document.getElementById("businessProfileLabel");
    if (lbl) lbl.textContent = profileLabel;
    const sub = document.getElementById("businessSubtitle");
    if (sub) sub.textContent = profileLabel;
    document.getElementById("automaticServiceCard").classList.toggle("hidden", !canManage);
    const ready = access.can_activate ?? Object.values(access.readiness).every((value) => value !== false);
    const status = access.can_operate ? "IA ativa" : access.operational_enabled && !ready ? "Com pend\xEAncias" : "IA desabilitada";
    document.getElementById("operationalStatus").textContent = status;
    const activeChannels = [access.channels?.whatsapp.can_operate && "WhatsApp", access.channels?.instagram.can_operate && "Instagram"].filter(Boolean);
    document.getElementById("onboardingStatus").textContent = access.can_operate ? "Atendimento autom\xE1tico ativo em " + (activeChannels.join(" e ") || "WhatsApp") + "." : "";
    for (const [id, value] of [
      ["readyWhatsapp", access.channels?.whatsapp.ready ?? access.readiness.whatsapp],
      ["readyInstagram", access.channels?.instagram.ready]
    ]) {
      const badge = document.getElementById(id);
      if (!badge) continue;
      badge.textContent = value ? "Pronto" : "Pendente";
      badge.classList.toggle("is-ready", Boolean(value));
      badge.classList.toggle("is-pending", !value);
    }
    const button = document.getElementById("workspaceOperationalButton");
    button.textContent = access.operational_enabled ? "Pausar IA" : "Revisar ativa\xE7\xE3o";
    button.disabled = onboardingBusy || !canManage || !access.operational_enabled && !ready;
    document.getElementById("confirmWorkspaceActivation").disabled = onboardingBusy;
    document.getElementById("workspaceActiveChannelNotice").hidden = !access.operational_enabled || access.channels?.whatsapp?.ready && access.channels?.instagram?.ready;
    for (const notice of document.querySelectorAll("[data-attendance-active-notice]")) {
      notice.hidden = !access.operational_enabled;
    }
    renderChannelReadinessActions(access, canManage);
    renderAttendanceSetup(access, canManage);
    for (const element of document.querySelectorAll('[data-module="health"]')) {
      element.classList.toggle("hidden", access.modules?.health !== true);
    }
    for (const element of document.querySelectorAll("[data-agenda-only]")) {
      element.classList.toggle("hidden", !agenda);
    }
    applyCommercialLocks();
    if (typeof window.syncWorkspaceGatingUI === "function") window.syncWorkspaceGatingUI();
    if (window.pazoState?.activePhone && typeof updateAiStatusUI === "function") updateAiStatusUI();
  }
  function applyCommercialLocks() {
    if (!currentAccess) return;
    const agenda = currentAccess.modules?.agenda === true;
    const canManage = getCurrentUser()?.canManageWorkspace === true;
    for (const id of ["btnNewAppointmentAgenda", "btnScheduleThisPatient"]) {
      const button = document.getElementById(id);
      if (button) button.disabled = !agenda;
    }
    window.updateChatComposer?.();
    const aiToggle = document.getElementById("toggleAiBtn");
    if (aiToggle) aiToggle.disabled = !window.pazoState?.activePhone;
    const form = document.getElementById("agendaBlockForm");
    if (form) for (const control of form.elements) control.disabled = !agenda || !canManage;
    for (const element of document.querySelectorAll("#professionalsModal input,#professionalsModal select,#btnSaveProfessional")) {
      element.disabled = !agenda || !canManage;
    }
  }
  function cancelWorkspaceActivation(restoreFocus = true) {
    activationChannels = [];
    document.getElementById("activationReview").hidden = true;
    if (restoreFocus) document.getElementById("workspaceOperationalButton").focus();
  }
  async function toggleWorkspaceOperational(confirm = false) {
    if (onboardingBusy || !currentAccess || !getCurrentUser()?.canManageWorkspace) return;
    const enabled = !currentAccess.operational_enabled;
    const message = document.getElementById("workspaceOperationalMessage");
    message.textContent = "";
    if (enabled && !confirm) {
      const { channels: channels2 } = currentAccess;
      activationChannels = ["whatsapp", "instagram"].filter((channel) => channels2[channel].ready);
      if (!activationChannels.length) return;
      document.getElementById("activationReviewChannels").replaceChildren(...activationChannels.map((channel) => {
        const item = document.createElement("li");
        item.textContent = [channelNames[channel], channels2[channel].account_label].filter(Boolean).join(" \xB7 ");
        return item;
      }));
      document.getElementById("activationReview").hidden = false;
      document.getElementById("activationReviewTitle").focus();
      return;
    }
    if (confirm && (!enabled || !activationChannels.length)) {
      cancelWorkspaceActivation();
      return;
    }
    const channels = activationChannels;
    cancelWorkspaceActivation(false);
    onboardingBusy = true;
    renderOnboarding();
    try {
      const response = await fetch("/api/workspace/operational", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(enabled ? { enabled, channels } : { enabled })
      });
      const data = await response.json();
      if (data.access) window.currentAccess = data.access;
      if (!response.ok) throw new Error(data.error);
      message.textContent = currentAccess.operational_enabled ? "Atendimento autom\xE1tico ativado." : "Atendimento autom\xE1tico pausado.";
    } catch (error) {
      message.textContent = error.message || "N\xE3o foi poss\xEDvel atualizar o atendimento autom\xE1tico.";
    } finally {
      onboardingBusy = false;
      renderOnboarding();
    }
  }
  async function loadAgendaBlocks() {
    const select = document.getElementById("blockProfessional");
    if (!select) return;
    select.replaceChildren();
    for (const professional of professionals.filter((p) => p.active)) {
      const option = document.createElement("option");
      option.value = professional.id;
      option.textContent = professional.name;
      select.append(option);
    }
    const response = await fetch("/api/agenda/blocks");
    if (!response.ok) return;
    const data = await response.json();
    const list = document.getElementById("agendaBlocksList");
    list.replaceChildren();
    for (const block of data.blocks) {
      const row = document.createElement("div");
      row.className = "pazo-block-item";
      const text = document.createElement("div");
      const name = document.createElement("p");
      name.className = "pazo-block-name";
      name.textContent = block.professional_name;
      const period = document.createElement("p");
      period.className = "pazo-block-time";
      period.textContent = formatBlockPeriod(block.starts_at, block.ends_at);
      text.append(name, period);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "pazo-text-button";
      button.textContent = "Remover";
      button.setAttribute("aria-label", "Remover bloqueio de " + block.professional_name);
      button.disabled = !currentAccess.can_prepare || !currentUser.canManageWorkspace;
      button.onclick = async () => {
        try {
          const res = await fetch("/api/agenda/blocks", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: block.id }) });
          const result = await res.json();
          if (!res.ok) throw new Error(result.error);
          await loadAgendaBlocks();
        } catch (error) {
          showToast(error.message, "amber");
        }
      };
      row.append(text, button);
      list.append(row);
    }
    if (!data.blocks.length) {
      const empty = document.createElement("p");
      empty.className = "pazo-field-hint";
      empty.textContent = "Nenhum hor\xE1rio bloqueado.";
      list.append(empty);
    }
    applyCommercialLocks();
    window.pazoUI?.refresh();
  }
  async function saveAgendaBlock(event) {
    event.preventDefault();
    if (!syncBlockPeriod()) return;
    try {
      const response = await fetch("/api/agenda/blocks", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ professionalId: Number(document.getElementById("blockProfessional").value), startsAt: document.getElementById("blockStart").value, endsAt: document.getElementById("blockEnd").value }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      await loadAgendaBlocks();
      document.getElementById("blockEditor").open = false;
      showToast("Hor\xE1rio bloqueado.");
    } catch (error) {
      showToast(error.message, "amber");
    }
  }
  var occupationImportPreview = null;
  function downloadOccupationTemplate() {
    const name = professionals.find((p) => p.active)?.name || "Nome do profissional";
    const csv = '\uFEFFprofissional,inicio,fim\n"' + name.replace(/"/g, '""') + '",2030-01-01 10:00,2030-01-01 11:00\n';
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "ocupacoes-pazo.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  }
  async function previewOccupationImport() {
    occupationImportPreview = null;
    document.getElementById("commitOccupationBtn").disabled = true;
    try {
      const file = document.getElementById("occupationCsv").files[0];
      if (!file || file.size > 1e5) throw new Error("Selecione um CSV de at\xE9 100 KB.");
      const response = await fetch("/api/agenda/import/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ csv: await file.text() }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      occupationImportPreview = data;
      const container = document.getElementById("occupationImportPreview");
      container.replaceChildren();
      const notice = document.createElement("p");
      notice.textContent = data.notice;
      container.append(notice);
      for (const row of data.rows) {
        const line = document.createElement("p");
        line.textContent = row.professionalName + ": " + row.startsAt + " at\xE9 " + row.endsAt;
        container.append(line);
      }
      document.getElementById("commitOccupationBtn").disabled = false;
    } catch (error) {
      showToast(error.message, "amber");
    }
  }
  async function commitOccupationImport() {
    if (!occupationImportPreview) return;
    const button = document.getElementById("commitOccupationBtn");
    button.disabled = true;
    try {
      const response = await fetch("/api/agenda/import/commit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ batchId: occupationImportPreview.batchId, confirmed: true }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      occupationImportPreview = null;
      document.getElementById("occupationImportPreview").textContent = "Bloqueios importados. Confira a lista de ocupa\xE7\xF5es acima.";
      await loadAgendaBlocks();
    } catch (error) {
      button.disabled = false;
      showToast(error.message, "amber");
    }
  }
  function openBlockEditor() {
    const editor = document.getElementById("blockEditor");
    editor.open = true;
    if (!document.getElementById("blockDate").value) document.getElementById("blockDate").value = window.pazoUI.today();
    if (!document.getElementById("blockStartTime").value) document.getElementById("blockStartTime").value = "09:00";
    if (!document.getElementById("blockEndTime").value) document.getElementById("blockEndTime").value = "10:00";
    syncBlockPeriod();
    window.pazoUI.refresh();
    document.getElementById("agendaBlocksSection").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function syncBlockPeriod() {
    const date = document.getElementById("blockDate").value, start = document.getElementById("blockStartTime").value, end = document.getElementById("blockEndTime").value;
    const multiple = document.getElementById("blockMultipleDays").checked, endDate = document.getElementById("blockEndDate");
    document.getElementById("blockEndDateLabel").classList.toggle("hidden", !multiple);
    endDate.required = multiple;
    endDate.min = date;
    if (!multiple || !endDate.value) endDate.value = date;
    const startsAt = date && start ? date + "T" + start : "", endsAt = (multiple ? endDate.value : date) && end ? (multiple ? endDate.value : date) + "T" + end : "";
    document.getElementById("blockStart").value = startsAt;
    document.getElementById("blockEnd").value = endsAt;
    const valid = Boolean(startsAt && endsAt && endsAt > startsAt);
    document.getElementById("blockPeriodError").textContent = startsAt && endsAt && !valid ? "O t\xE9rmino precisa ser depois do in\xEDcio. Para atravessar a meia-noite, marque \u201CTermina em outro dia\u201D." : "";
    window.pazoUI?.refresh();
    return valid;
  }
  function formatBlockPeriod(start, end) {
    const format = (value) => {
      const [date, time] = value.split(/[ T]/);
      const [year, month, day] = date.split("-");
      return day + "/" + month + "/" + year + " \xE0s " + time;
    };
    return start.slice(0, 10) === end.slice(0, 10) ? format(start) + "\u2013" + end.slice(11, 16) : format(start) + " at\xE9 " + format(end);
  }
  Object.defineProperty(window, "currentAccess", { configurable: true, get: () => currentAccess, set: (value) => {
    currentAccess = value;
  } });
  Object.assign(window, {
    loadOnboarding,
    setOnboardingRefreshNotice,
    renderOnboarding,
    applyCommercialLocks,
    toggleWorkspaceOperational,
    cancelWorkspaceActivation,
    loadAgendaBlocks,
    saveAgendaBlock,
    downloadOccupationTemplate,
    previewOccupationImport,
    commitOccupationImport,
    openBlockEditor,
    syncBlockPeriod,
    formatBlockPeriod
  });
})();
