"use strict";
(() => {
  // src/client/onboarding-page.ts
  var currentAccess = null;
  var getCurrentUser = () => typeof window !== "undefined" && window.currentUser ? window.currentUser : typeof currentUser !== "undefined" ? currentUser : null;
  var onboardingBusy = false;
  var lastScheduleMode;
  var lastAgendaReadiness;
  var commercialLabels = { free: "Plano Free ativo. Conecte o WhatsApp e configure seu atendimento.", preparing: "Configura\xE7\xE3o do neg\xF3cio em andamento. Conecte o WhatsApp para iniciar o atendimento real.", trial: "Seu teste gratuito est\xE1 ativo.", active: "Seu plano est\xE1 ativo e operacional.", ended: "O atendimento est\xE1 pausado. Confira seu plano na p\xE1gina Plano.", legacy: "Seu atendimento est\xE1 operacional." };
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
      if (typeof window !== "undefined") window.currentAccess = currentAccess;
      const renderFn = typeof window !== "undefined" && window.renderOnboarding && window.renderOnboarding !== renderOnboarding ? window.renderOnboarding : renderOnboarding;
      renderFn(data.trial_enabled);
      setOnboardingRefreshNotice("");
      const user = getCurrentUser();
      if ((!user || user.canManageClinic !== false) && (!background || document.body.dataset.view === "plan")) {
        const loadBillingFn = typeof window !== "undefined" && window.loadBilling && window.loadBilling !== loadBilling ? window.loadBilling : loadBilling;
        await loadBillingFn({ signal: controller.signal });
      }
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
  function renderOnboarding(trialEnabled) {
    if (typeof window !== "undefined" && window.renderOnboarding && window.renderOnboarding !== renderOnboarding) {
      return window.renderOnboarding(trialEnabled);
    }
    const access = currentAccess;
    const profile = (access.profile.kind === "solo" ? "Profissional aut\xF4nomo" : access.profile.kind === "clinic" ? "Cl\xEDnica" : "Neg\xF3cio") + (access.profile.sector === "both" ? " \xB7 Odontologia e Est\xE9tica" : access.profile.sector === "aesthetics" ? " \xB7 Est\xE9tica" : access.profile.sector === "dentistry" ? " \xB7 Odontologia" : "");
    document.getElementById("businessProfileLabel").textContent = profile;
    document.getElementById("businessSubtitle").textContent = profile;
    document.getElementById("onboardingStatus").textContent = commercialLabels[access.status] || "";
    const trial = access.trial;
    document.getElementById("operationalQuota").textContent = access.status === "trial" && trial.started_at ? trial.used + " / " + trial.limit + " respostas usadas \xB7 At\xE9 " + new Date(trial.ends_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) : access.status === "free" ? "Plano Free: at\xE9 50 respostas com IA por m\xEAs." : "Confira os detalhes na p\xE1gina Plano.";
    for (const [id, ready] of [["readyTraining", access.readiness.training], ["readyWhatsapp", access.readiness.whatsapp], ["readyAgenda", access.readiness.agenda]]) {
      const badge2 = document.getElementById(id);
      badge2.textContent = ready ? "Pronto \u2713" : "Pendente";
      badge2.classList.toggle("is-ready", Boolean(ready));
      badge2.classList.toggle("is-pending", !ready);
    }
    document.getElementById("reviewTrainingBtn").classList.toggle("hidden", Boolean(access.readiness.training));
    const scheduleMode = ["pazo", "dedicated", "external_manual"].includes(access.schedule_mode) ? access.schedule_mode : "pazo";
    if (lastScheduleMode !== scheduleMode) {
      document.getElementById("scheduleMode").value = scheduleMode;
      lastScheduleMode = scheduleMode;
    }
    if (lastAgendaReadiness !== access.readiness.agenda) {
      document.getElementById("agendaModeDetails").open = !access.readiness.agenda;
      lastAgendaReadiness = access.readiness.agenda;
    }
    const canManage = getCurrentUser()?.canManageClinic !== false;
    document.getElementById("prepareTrialBtn").classList.toggle("hidden", true);
    document.getElementById("prepareTrialBtn").disabled = onboardingBusy || !canManage;
    document.getElementById("reviewTrainingBtn").disabled = onboardingBusy || !canManage;
    document.getElementById("saveAgendaReadinessBtn").disabled = onboardingBusy || !access.can_prepare || !canManage;
    const planActivation = ["active", "free"].includes(access.status) || access.status === "preparing" && access.tiered;
    document.getElementById("activateTrialBtn").disabled = onboardingBusy || !trialEnabled && !planActivation || !canManage || !["preparing", "active", "free"].includes(access.status) || !Object.values(access.readiness).every(Boolean);
    document.getElementById("activateTrialBtn").textContent = planActivation ? "Ativar atendimento do plano" : "Ativar teste de 7 dias";
    document.getElementById("activationAcknowledgmentText").textContent = planActivation ? "Autorizo o atendimento real pelo n\xFAmero conectado dentro dos limites do meu plano." : "Quero iniciar agora os sete dias e autorizo o atendimento pelo n\xFAmero conectado.";
    const readyCount = Object.values(access.readiness).filter(Boolean).length;
    const pending = [["training", "personalizar o treinamento"], ["agenda", "revisar a agenda e a equipe"], ["whatsapp", "conectar o WhatsApp"]].filter(([key]) => !access.readiness[key]).map(([, label]) => label);
    const progress = document.getElementById("activationProgress");
    progress.setAttribute("aria-valuenow", String(readyCount));
    progress.firstElementChild.style.width = readyCount / 3 * 100 + "%";
    const preparation = readyCount + " de 3 etapas prontas" + (pending.length ? " \u2014 falta" + (pending.length === 1 ? " apenas " : " ") + pending.join(" e ") + "." : " \u2014 tudo pronto para ativar!");
    document.getElementById("activationSummary").textContent = preparation + (planActivation ? " Seu plano est\xE1 dispon\xEDvel. Confirme abaixo para autorizar o atendimento." : access.status === "trial" ? " Seu teste j\xE1 est\xE1 em andamento; concluir a prepara\xE7\xE3o n\xE3o reinicia o prazo." : " Os 7 dias gr\xE1tis s\xF3 come\xE7am com sua confirma\xE7\xE3o de ativa\xE7\xE3o.");
    document.getElementById("activationAvailability").textContent = !trialEnabled && !planActivation ? "Selecione seu plano para ativar o atendimento." : pending.length ? "Conclua " + (pending.length === 1 ? "a etapa pendente" : "as etapas pendentes") + " para ativar." : "";
    document.getElementById("activationSection").classList.add("hidden");
    document.getElementById("trialTerms").classList.toggle("hidden", planActivation);
    updateScheduleExplanation();
    const badge = document.getElementById("trialStatusWidget");
    badge.classList.remove("hidden");
    badge.classList.add("flex");
    document.getElementById("trialDaysBadge").textContent = { free: "Conta gratuita", preparing: "Em prepara\xE7\xE3o", trial: "Teste ativo", active: "Plano ativo", ended: "Ver meu plano", legacy: "Minha conta" }[access.status];
    document.getElementById("trialMessagesBadge").textContent = access.status === "trial" ? trial.used + "/" + trial.limit + " respostas" : "";
    document.getElementById("globalTrialExpiredBanner").classList.toggle("hidden", access.status !== "ended");
    document.getElementById("trialExpiredTitle").textContent = "Atendimento pausado";
    document.getElementById("trialExpiredSubtitle").textContent = "Seu hist\xF3rico continua dispon\xEDvel. Confira seu plano para retomar.";
    applyCommercialLocks();
  }
  function applyCommercialLocks() {
    if (!currentAccess) return;
    const canManage = getCurrentUser()?.canManageClinic !== false;
    for (const id of ["btnNewAppointmentAgenda", "btnScheduleThisPatient"]) {
      const button = document.getElementById(id);
      if (button) {
        button.disabled = !currentAccess.can_operate;
        button.title = currentAccess.can_operate ? "Criar agendamento" : "Dispon\xEDvel com atendimento real ativo";
      }
    }
    const real = currentAccess.can_operate;
    for (const id of ["messageInput", "sendBtn", "toggleAiBtn"]) {
      const element = document.getElementById(id);
      if (element) element.disabled = !real || !activePhone;
    }
    const notice = document.getElementById("agendaAccessNotice");
    if (notice) notice.textContent = currentAccess.status === "free" ? "Agenda de demonstra\xE7\xE3o. Prepare seu atendimento para configurar hor\xE1rios e profissionais." : !real ? currentAccess.status === "preparing" ? "Prepare os hor\xE1rios antes de ativar o atendimento." : "Agenda dispon\xEDvel para consulta. O atendimento real est\xE1 pausado." : "";
    const form = document.getElementById("agendaBlockForm");
    if (form) for (const control of form.elements) control.disabled = !currentAccess.can_prepare || !canManage;
    for (const button of document.querySelectorAll("#viewAgenda button[onclick]")) {
      if (/handleConclude|handleDeleteAppointment/.test(button.getAttribute("onclick"))) button.disabled = !real;
    }
    for (const element of document.querySelectorAll('#appointmentDetailsModal select,#appointmentDetailsModal textarea,#btnSaveAppointmentDetails,#appointmentDetailsModal button[onclick*="handleDelete"]')) element.disabled = !real;
    for (const element of document.querySelectorAll("#professionalsModal input,#professionalsModal select,#btnSaveProfessional")) element.disabled = !currentAccess.can_prepare || !canManage;
    for (const element of document.querySelectorAll('#settingsPanelWhatsapp form input,#settingsPanelWhatsapp form button[type="submit"],#settingsPanelWhatsapp button[onclick*="launchMetaEmbeddedSignup"]')) element.disabled = !currentAccess.can_prepare || !canManage || element.id === "btnLaunchEmbeddedSignup" && !clinicWhatsappState?.embedded_signup?.enabled;
    const scenario = document.getElementById("waNumberScenario");
    if (scenario) scenario.disabled = !currentAccess.can_prepare || !canManage;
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
  async function activateOperationalTrial() {
    if (!document.getElementById("activationAcknowledged").checked) return showToast("Confirme que deseja iniciar agora.", "amber");
    await onboardingAction(["active", "free"].includes(currentAccess.status) || currentAccess.tiered ? "start-paid" : "activate");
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
      button.disabled = !currentAccess.can_prepare || !currentUser.canManageClinic;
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
  Object.assign(window, {
    get currentAccess() {
      return currentAccess;
    },
    set currentAccess(v) {
      currentAccess = v;
    },
    commercialLabels,
    loadOnboarding,
    setOnboardingRefreshNotice,
    renderOnboarding,
    applyCommercialLocks,
    onboardingAction,
    activateOperationalTrial,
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
