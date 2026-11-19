"use strict";
(() => {
  // src/workspace-modules.ts
  var businessNiches = {
    general: "Geral",
    dentistry: "Odontologia",
    aesthetics: "Est\xE9tica",
    health: "Sa\xFAde",
    local_service: "Servi\xE7os locais",
    sales_infoproduct: "Vendas e infoprodutos",
    real_estate: "Im\xF3veis",
    law: "Advocacia"
  };
  function isHealthNiche(niche) {
    return niche === "dentistry" || niche === "aesthetics" || niche === "health";
  }

  // src/client/onboarding-page.ts
  var currentAccess = null;
  var getCurrentUser = () => typeof window !== "undefined" && window.currentUser ? window.currentUser : typeof currentUser !== "undefined" ? currentUser : null;
  var onboardingBusy = false;
  var lastScheduleMode;
  var lastAgendaReadiness;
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
  function renderOnboarding() {
    const access = currentAccess;
    if (!access) return;
    const niche = businessNiches[access.businessNiche] || businessNiches.general;
    const canManage = getCurrentUser()?.canManageWorkspace === true;
    const agenda = access.modules?.agenda === true;
    document.getElementById("businessProfileLabel").textContent = niche;
    document.getElementById("businessSubtitle").textContent = niche;
    document.getElementById("automaticServiceCard").classList.toggle("hidden", !canManage);
    document.getElementById("agendaReadinessItem").classList.toggle("hidden", !agenda);
    const details = document.getElementById("agendaModeDetails");
    details.classList.toggle("hidden", !agenda);
    const mode = ["pazo", "dedicated", "external_manual"].includes(access.schedule_mode) ? access.schedule_mode : "pazo";
    if (mode !== lastScheduleMode) document.getElementById("scheduleMode").value = mode;
    if (access.readiness.agenda !== lastAgendaReadiness) details.open = agenda && !access.readiness.agenda;
    lastScheduleMode = mode;
    lastAgendaReadiness = access.readiness.agenda;
    updateScheduleExplanation();
    const ready = access.can_activate ?? Object.values(access.readiness).every((value) => value !== false);
    const status = access.can_operate ? "IA ativa" : access.operational_enabled && !ready ? "Com pend\xEAncias" : "IA pausada";
    document.getElementById("operationalStatus").textContent = status;
    const activeChannels = [access.channels?.whatsapp.can_operate && "WhatsApp", access.channels?.instagram.can_operate && "Instagram"].filter(Boolean);
    document.getElementById("onboardingStatus").textContent = access.can_operate ? "Atendimento autom\xE1tico ativo em " + (activeChannels.join(" e ") || "WhatsApp") + "." : "";
    document.getElementById("conversionReadinessItem")?.classList.toggle("hidden", access.readiness.conversion === void 0);
    for (const [id, value] of [["readyConversion", access.readiness.conversion], ["readyTraining", access.readiness.training], ["readyWhatsapp", access.channels?.whatsapp.ready ?? access.readiness.whatsapp], ["readyInstagram", access.channels?.instagram.ready], ["readyAgenda", access.readiness.agenda]]) {
      const badge = document.getElementById(id);
      if (!badge) continue;
      badge.textContent = value ? "Pronto" : "Pendente";
      badge.classList.toggle("is-ready", Boolean(value));
      badge.classList.toggle("is-pending", !value);
    }
    const button = document.getElementById("workspaceOperationalButton");
    button.textContent = access.operational_enabled ? "Pausar IA" : "Ativar IA";
    button.disabled = onboardingBusy || !canManage || !access.operational_enabled && !ready;
    document.getElementById("saveAgendaReadinessBtn").disabled = onboardingBusy || !canManage;
    for (const element of document.querySelectorAll("[data-health-only]")) {
      element.classList.toggle("hidden", !isHealthNiche(access.businessNiche));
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
  async function onboardingAction(action, body) {
    if (onboardingBusy) return;
    onboardingBusy = true;
    try {
      const response = await fetch("/api/onboarding/" + action, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      await loadOnboarding();
      showToast("Etapa atualizada.");
    } catch (error) {
      showToast(error.message, "amber");
    } finally {
      onboardingBusy = false;
      await loadOnboarding();
    }
  }
  async function toggleWorkspaceOperational() {
    if (onboardingBusy || !currentAccess || !getCurrentUser()?.canManageWorkspace) return;
    onboardingBusy = true;
    renderOnboarding();
    const message = document.getElementById("workspaceOperationalMessage");
    message.textContent = "";
    try {
      const response = await fetch("/api/workspace/operational", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !currentAccess.operational_enabled })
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
  function updateScheduleExplanation() {
    const mode = document.getElementById("scheduleMode").value;
    const descriptions = { pazo: "Cadastre e mantenha seus compromissos na agenda do Pazo.", dedicated: "Defina no Pazo apenas os per\xEDodos reservados e mantenha-os livres tamb\xE9m na sua outra agenda.", external_manual: "Bloqueie no Pazo os hor\xE1rios ocupados na outra agenda. Atualize tamb\xE9m remarca\xE7\xF5es e cancelamentos; n\xE3o h\xE1 sincroniza\xE7\xE3o autom\xE1tica." };
    document.getElementById("scheduleExplanation").textContent = descriptions[mode];
    document.getElementById("maintenanceAcknowledgedLabel").classList.toggle("hidden", mode === "pazo");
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
    onboardingAction,
    toggleWorkspaceOperational,
    loadAgendaBlocks,
    saveAgendaBlock,
    downloadOccupationTemplate,
    previewOccupationImport,
    commitOccupationImport,
    updateScheduleExplanation,
    openBlockEditor,
    syncBlockPeriod,
    formatBlockPeriod
  });
})();
