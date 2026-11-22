"use strict";
(() => {
  // src/funnel-contract.ts
  var funnelDescriptions = {
    schedule_paid: {
      label: "Agendar atendimento pago",
      summary: "Informe as condi\xE7\xF5es de pagamento e reserve um hor\xE1rio na Agenda.",
      example: "Ol\xE1! Quanto custa o atendimento? Quero marcar um hor\xE1rio."
    },
    schedule_free: {
      label: "Agendar atendimento gratuito",
      summary: "Convide o contato para uma cortesia e reserve um hor\xE1rio na Agenda.",
      example: "Ol\xE1! Como fa\xE7o para marcar uma avalia\xE7\xE3o gratuita?"
    },
    qualify_handoff: {
      label: "Qualificar e encaminhar",
      summary: "Fa\xE7a perguntas de qualifica\xE7\xE3o e transfira a conversa ou agende uma reuni\xE3o com a equipe.",
      example: "Ol\xE1! Tenho interesse. Como funciona o atendimento?"
    },
    sell_link: {
      label: "Enviar link de pagamento",
      summary: "Ajude o contato a escolher uma oferta e envie o link de pagamento.",
      example: "Oi! Gostaria de comprar. Como fa\xE7o?"
    },
    support_triage: {
      label: "Fazer triagem de suporte",
      summary: "Responda \xE0s d\xFAvidas frequentes e encaminhe casos \xE0 equipe conforme sua regra.",
      example: "Oi! Estou com um problema e preciso de ajuda."
    }
  };

  // src/dashboard-navigation.ts
  var channelNames = { whatsapp: "WhatsApp", instagram: "Instagram" };
  function channelTab(channel, page) {
    return page === "parametros" ? "funis/" + channel : channel + "-conexao";
  }
  function conversationTab(channel) {
    return channel === "instagram" ? "conversas/instagram" : "conversas";
  }
  function simulationTab(channel) {
    return "funis/" + channel + "/simular";
  }

  // src/client/onboarding-page.ts
  var currentAccess = null;
  var getCurrentUser = () => typeof window !== "undefined" && window.currentUser ? window.currentUser : typeof currentUser !== "undefined" ? currentUser : null;
  var onboardingBusy = false;
  var onboardingRequestId = 0;
  var onboardingRequests = 0;
  async function loadOnboarding({ background = false } = {}) {
    if (background && (onboardingRequests || onboardingBusy)) return false;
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
  var attendanceChannels = ["whatsapp", "instagram"];
  function readinessAction(blocker, channel) {
    const parameters = channelTab(channel, "parametros");
    const actions = {
      business_info: {
        label: "Adicionar informa\xE7\xF5es do neg\xF3cio",
        tab: "workspace-settings",
        focus: "trainingSchedule",
        hint: "Informe hor\xE1rios da equipe, formas de pagamento, endere\xE7o ou outra informa\xE7\xE3o que a IA pode comunicar."
      },
      bookable_offer: { label: "Cadastrar um servi\xE7o com dura\xE7\xE3o", tab: "offers", focus: "addBusinessOffer" },
      funnel: {
        label: "Selecionar o funil do canal",
        tab: parameters,
        focus: "cfgFunnel" + (channel === "instagram" ? "-instagram" : ""),
        hint: "Escolha um funil salvo ou crie um na se\xE7\xE3o do canal."
      },
      agenda_setup: { label: "Habilitar Agenda", tab: "workspace-settings", focus: "wsEditAgenda" },
      agenda: { label: "Configurar disponibilidade na Agenda", tab: "agenda", focus: "agendaProfessionalsLink" },
      closer_professional: {
        label: "Revisar o profissional do funil",
        tab: parameters,
        focus: "cfgFunnel" + (channel === "instagram" ? "-instagram" : ""),
        hint: "Abra o funil para selecionar um profissional ativo na Agenda."
      },
      whatsapp_connection: { label: "Conectar ou verificar WhatsApp", tab: "whatsapp-conexao", focus: "waNumberScenario" },
      instagram_connection: { label: "Conectar Instagram", tab: "instagram-conexao", focus: "settingsInstagramConnect" }
    };
    return actions[blocker];
  }
  var setupChannelSelect = document.getElementById("attendanceSetupChannel");
  var setupChannel;
  var review;
  var selectionVersion = 0;
  var setupChannelKey = () => "pazo_attendance_channel:" + (window.__PAZO_CONTEXT__?.workspaceSlug || getCurrentUser()?.tenantId || "");
  function selectedChannel(access) {
    if (setupChannel) return setupChannel;
    try {
      const saved = sessionStorage.getItem(setupChannelKey());
      if (saved === "whatsapp" || saved === "instagram") return saved;
    } catch {
    }
    return access.channels.instagram.funnel && !access.channels.whatsapp.funnel ? "instagram" : "whatsapp";
  }
  function selectSetupChannel(channel) {
    if (currentAccess && selectedChannel(currentAccess) !== channel) {
      selectionVersion++;
      cancelWorkspaceActivation();
      document.getElementById("workspaceOperationalMessage").textContent = "";
    }
    setupChannel = channel;
    try {
      sessionStorage.setItem(setupChannelKey(), channel);
    } catch {
    }
    if (currentAccess) renderAttendanceSetup(currentAccess, getCurrentUser()?.canManageWorkspace === true);
  }
  setupChannelSelect?.addEventListener("change", () => {
    const channel = setupChannelSelect.value === "instagram" ? "instagram" : "whatsapp";
    selectNavigationTab(simulationTab(channel));
  });
  window.openAttendanceSimulation = async (channel) => {
    selectSetupChannel(channel);
    const section = document.getElementById("attendanceSimulation");
    if (section?.hidden) await loadOnboarding();
    else void loadOnboarding();
    if (!section || section.hidden || document.body.dataset.view !== "funis" || location.hash !== "#" + simulationTab(channel) || setupChannel !== channel) return;
    section.scrollIntoView({ block: "start" });
    document.getElementById("simulationHeading")?.focus({ preventScroll: true });
  };
  function configurationBlocker(state) {
    return state.blockers.find((blocker) => blocker !== "whatsapp_connection" && blocker !== "instagram_connection");
  }
  window.correctAttendanceSimulationSetup = () => {
    if (!currentAccess) return;
    const channel = selectedChannel(currentAccess);
    if (window.hasPendingFunnel?.(channel)) {
      selectNavigationTab(channelTab(channel, "parametros"), { focus: "btnSaveConfig" + (channel === "instagram" ? "-instagram" : "") });
      return;
    }
    const blocker = configurationBlocker(currentAccess.channels[channel]);
    if (blocker) {
      const action = readinessAction(blocker, channel);
      selectNavigationTab(action.tab, action);
    }
  };
  function renderAttendanceSetup(access, canManage) {
    const section = document.getElementById("attendanceSetup");
    if (!section) return;
    const user = getCurrentUser();
    const workspace = [user?.userId, user?.tenantId, window.__PAZO_CONTEXT__?.workspaceSlug].join(":");
    section.hidden = !canManage;
    if (!canManage) {
      window.syncAttendanceSimulation?.("whatsapp", false, false, workspace);
      return;
    }
    const channel = selectedChannel(access);
    const state = access.channels[channel];
    const objective = state.funnel && funnelDescriptions[state.funnel.objective_type];
    const pending = window.hasPendingFunnel?.(channel);
    const blocker = configurationBlocker(state);
    setupChannelSelect.value = channel;
    window.syncAttendanceSimulation?.(
      channel,
      state.can_simulate && !pending,
      canManage,
      workspace,
      Object.fromEntries(attendanceChannels.map((key) => {
        const funnel = access.channels[key].funnel;
        return [key, funnel ? funnel.id + ":" + funnel.updated_at : ""];
      }))
    );
    const simulation = window.attendanceSimulationProgress?.(channel) ?? "pending";
    const states = [
      state.funnel ? "done" : "pending",
      access.setup.has_business_info ? "done" : "pending",
      state.can_simulate ? "done" : "pending",
      simulation === "tested" ? "done" : simulation === "skipped" || state.enabled ? "optional" : "pending",
      state.ready || state.connected && !state.blockers.some((item) => item.endsWith("_connection")) ? "done" : "pending",
      state.enabled ? "done" : "pending"
    ];
    const currentStep = states.indexOf("pending");
    const optionalSimulation = currentStep === 3;
    const connection = channel === "whatsapp" ? "whatsapp_connection" : "instagram_connection";
    const action = pending ? {
      label: "Salvar v\xEDnculo para simular",
      tab: channelTab(channel, "parametros"),
      focus: "btnSaveConfig" + (channel === "instagram" ? "-instagram" : "")
    } : blocker ? readinessAction(blocker, channel) : optionalSimulation ? { label: "Testar com mensagem sugerida", hint: objective?.example } : !state.ready ? readinessAction(connection, channel) : state.can_operate ? { label: "Abrir conversas", tab: conversationTab(channel) } : { label: "Revisar ativa\xE7\xE3o do " + channelNames[channel] };
    document.getElementById("attendanceSetupHeading").textContent = state.funnel ? channelNames[channel] + " \xB7 " + state.funnel.name : "Configurar atendimento";
    document.getElementById("attendanceSetupSummary").textContent = objective ? objective.summary : "Prepare como a IA vai atender neste canal.";
    for (const [index, item] of [...section.querySelectorAll("#attendanceSetupSteps li")].entries()) {
      const status = states[index];
      item.dataset.status = index === currentStep ? "current" : status;
      if (index === currentStep) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
      item.querySelector("[data-step-mark]").textContent = status === "done" ? "\u2713" : String(index + 1);
      item.querySelector("[data-step-status]").textContent = status === "done" ? "Conclu\xEDda" : status === "optional" ? "Opcional" : "";
    }
    document.getElementById("attendanceSetupNextLabel").textContent = state.can_operate ? "Atendimento ativo" : "Pr\xF3xima a\xE7\xE3o";
    document.getElementById("attendanceSetupHint").textContent = action.hint || "";
    document.getElementById("attendanceSetupHint").hidden = !action.hint;
    const next = document.getElementById("attendanceSetupNext");
    next.textContent = action.label;
    next.disabled = onboardingBusy && !action.tab && !optionalSimulation;
    next.onclick = () => {
      if (action.tab) selectNavigationTab(action.tab, action);
      else if (optionalSimulation) {
        selectNavigationTab(simulationTab(channel));
        if (objective) window.prepareAttendanceSimulation?.(objective.example);
      } else void operateChannel(channel, next);
    };
    const skip = document.getElementById("attendanceSetupSkip");
    skip.hidden = !optionalSimulation;
    skip.onclick = () => window.skipAttendanceSimulation?.();
    const simulate = document.getElementById("attendanceSetupSimulation");
    simulate.hidden = pending || !state.can_simulate || optionalSimulation;
    simulate.onclick = () => selectNavigationTab(simulationTab(channel));
    document.getElementById("attendanceSetupEditChannel").onclick = () => selectNavigationTab(channelTab(channel, "parametros"));
    const editFunnel = document.getElementById("attendanceSetupEditFunnel");
    editFunnel.hidden = !state.funnel;
    editFunnel.classList.toggle("hidden", !state.funnel);
    editFunnel.onclick = () => selectNavigationTab("funis", { funnelId: state.funnel?.id, returnChannel: channel });
    const offers = document.getElementById("attendanceSetupOffers");
    offers.hidden = !state.requires_catalog;
    offers.classList.toggle("hidden", !state.requires_catalog);
  }
  window.refreshAttendanceJourney = () => {
    if (currentAccess) renderAttendanceSetup(currentAccess, getCurrentUser()?.canManageWorkspace === true);
  };
  function renderChannelStatus(access, canManage) {
    const card = document.getElementById("automaticServiceCard");
    if (!card) return;
    card.hidden = !canManage;
    const active = attendanceChannels.filter((channel) => access.channels[channel].can_operate);
    const statusEl = document.getElementById("onboardingStatus");
    if (statusEl) {
      statusEl.textContent = active.length ? "Atendimento autom\xE1tico ativo em " + active.map((channel) => channelNames[channel]).join(" e ") + "." : "";
    }
    for (const channel of attendanceChannels) {
      const state = access.channels[channel];
      const status = document.getElementById(channel + "AttendanceStatus");
      status.textContent = state.can_operate ? "IA ativa" : state.enabled ? "Atendimento interrompido" : state.ready ? "IA desabilitada" : "Com pend\xEAncias";
      status.classList.toggle("is-ready", state.can_operate);
      status.classList.toggle("is-pending", !state.ready);
      document.getElementById(channel + "AttendanceAccount").textContent = state.account_label || "Conta ainda n\xE3o conectada";
      const list = document.getElementById(channel + "ReadinessActions");
      const actions = state.blockers.map((blocker) => readinessAction(blocker, channel));
      list.hidden = !actions.length;
      if (list.textContent !== actions.map((action) => action.label).join("")) {
        list.replaceChildren(...actions.map((action) => {
          const item = document.createElement("li");
          const button2 = document.createElement("button");
          button2.type = "button";
          button2.className = "pazo-text-button";
          button2.textContent = action.label;
          button2.onclick = () => {
            selectSetupChannel(channel);
            selectNavigationTab(action.tab, action);
          };
          item.append(button2);
          return item;
        }));
      }
      const button = document.getElementById(channel + "OperationalButton");
      button.textContent = (state.enabled ? "Pausar " : "Revisar ativa\xE7\xE3o do ") + channelNames[channel];
      button.hidden = !state.enabled && !state.ready;
      button.disabled = onboardingBusy;
      button.onclick = () => {
        selectSetupChannel(channel);
        void operateChannel(channel, button);
      };
    }
    document.getElementById("confirmWorkspaceActivation").disabled = onboardingBusy;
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
    renderChannelStatus(access, canManage);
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
  var reviewSource;
  function cancelWorkspaceActivation(restoreFocus = false) {
    review = void 0;
    const panel = document.getElementById("activationReview");
    if (panel) panel.hidden = true;
    if (restoreFocus && reviewSource && !reviewSource.hidden) reviewSource.focus();
    reviewSource = void 0;
  }
  window.closeAttendanceReview = () => {
    selectionVersion++;
    cancelWorkspaceActivation();
  };
  document.getElementById("cancelWorkspaceActivation")?.addEventListener("click", () => cancelWorkspaceActivation(true));
  document.getElementById("confirmWorkspaceActivation")?.addEventListener("click", () => {
    if (review) void operateChannel(review.channel, reviewSource, review.id);
  });
  async function operateChannel(channel, trigger, id) {
    if (onboardingBusy || !currentAccess || !getCurrentUser()?.canManageWorkspace) return;
    if (!currentAccess.channels[channel].enabled && window.hasPendingFunnel?.(channel)) {
      const message2 = document.getElementById("workspaceOperationalMessage");
      message2.textContent = "Salve o v\xEDnculo antes de revisar a ativa\xE7\xE3o.";
      return;
    }
    const enabled = !currentAccess.channels[channel].enabled;
    if (id && !enabled) {
      cancelWorkspaceActivation(true);
      return;
    }
    const opening = enabled && !id;
    const message = document.getElementById("workspaceOperationalMessage");
    message.textContent = "";
    cancelWorkspaceActivation();
    const version = selectionVersion;
    onboardingBusy = true;
    renderOnboarding();
    try {
      const endpoint = "/api/workspace/operational";
      const response = await (opening ? fetch(endpoint + "?channel=" + channel, { cache: "no-store" }) : fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ channel, enabled, reviewId: id })
      }));
      const data = await response.json();
      if (data.access) {
        onboardingRequestId++;
        currentAccess = data.access;
      }
      if (version !== selectionVersion || document.body.dataset.view !== "funis" || document.getElementById("funnelChannels")?.hidden) return;
      if (!response.ok) throw new Error(data.error);
      if (!opening) {
        message.textContent = enabled ? "Atendimento ativado no " + channelNames[channel] + "." : "Atendimento pausado no " + channelNames[channel] + ".";
        return;
      }
      const state = currentAccess.channels[channel];
      const objective = state.funnel && funnelDescriptions[state.funnel.objective_type];
      if (!objective) return;
      review = data.review;
      reviewSource = trigger;
      document.getElementById("activationReviewTitle").textContent = "Revisar ativa\xE7\xE3o do " + channelNames[channel];
      document.getElementById("activationReviewAccount").textContent = state.account_label;
      document.getElementById("activationReviewObjective").textContent = state.funnel.name + " \xB7 " + objective.label;
      document.getElementById("activationReviewSummary").textContent = objective.summary + " A IA come\xE7a a responder \xE0s pr\xF3ximas mensagens reais quando voc\xEA confirmar.";
      document.getElementById("confirmWorkspaceActivation").textContent = "Ativar " + channelNames[channel];
      const panel = document.getElementById("activationReview");
      panel.hidden = false;
      panel.scrollIntoView({ block: "nearest" });
      document.getElementById("activationReviewTitle").focus({ preventScroll: true });
    } catch (error) {
      if (version === selectionVersion) {
        message.textContent = error.message || "N\xE3o foi poss\xEDvel atualizar o atendimento autom\xE1tico.";
        message.scrollIntoView({ block: "nearest" });
      }
    } finally {
      onboardingBusy = false;
      renderOnboarding();
      if (!opening && version === selectionVersion && document.body.dataset.view === "funis") {
        const button = document.getElementById(channel + "OperationalButton");
        if (!button.hidden) button.focus({ preventScroll: true });
      }
    }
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
