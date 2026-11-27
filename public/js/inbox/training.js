"use strict";
(() => {
  // src/client/config-api.ts
  var business = "/api/business/config";
  var channelPath = (channel) => `/api/channels/${channel}/config`;
  var patch = (url, value, workspace) => fetch(url, {
    method: "PATCH",
    headers: { "content-type": "application/json", ...workspace ? { "X-Workspace-Slug": workspace } : {} },
    body: JSON.stringify(value)
  });
  var configApi = {
    business: () => fetch(business),
    channel: (channel, workspace) => fetch(channelPath(channel), { headers: { "X-Workspace-Slug": workspace } }),
    saveBusiness: (value) => patch(business, value),
    saveChannel: (channel, value, workspace) => patch(channelPath(channel), value, workspace)
  };

  // src/client/state.ts
  var dashboardState = new Proxy({}, {
    get(_target, prop) {
      if (typeof window !== "undefined") {
        const key = String(prop);
        if (window.pazoState && key in window.pazoState) {
          const val = window.pazoState[key];
          if (val !== void 0 && val !== null) return val;
        }
        return window[key];
      }
      return void 0;
    },
    set(_target, prop, value) {
      if (typeof window !== "undefined") {
        const key = String(prop);
        if (window.pazoState && key in window.pazoState) {
          try {
            window.pazoState[key] = value;
          } catch {
          }
        }
        window[key] = value;
      }
      return true;
    }
  });

  // src/shared/dashboard-navigation.ts
  var channelNames = { whatsapp: "WhatsApp", instagram: "Instagram" };

  // src/client/funnels-api.ts
  function funnelWorkspace() {
    return window.__PAZO_CONTEXT__?.workspaceSlug || window.currentUser?.tenantId || "";
  }
  var path = "/api/funnels";
  var headers = (workspace) => ({ "content-type": "application/json", "X-Workspace-Slug": workspace });
  var funnelsApi = {
    async list(workspace) {
      const response = await fetch(path, { headers: headers(workspace) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "N\xE3o foi poss\xEDvel carregar os funis.");
      return result.funnels;
    },
    async get(workspace, id) {
      const response = await fetch(path + "/" + encodeURIComponent(id), { headers: headers(workspace) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "N\xE3o foi poss\xEDvel carregar o funil.");
      return result.funnel;
    },
    write(workspace, id, method, body) {
      return fetch(id ? path + "/" + encodeURIComponent(id) : path, {
        method,
        headers: headers(workspace),
        body: JSON.stringify(body)
      });
    }
  };
  function confirmFunnelAction(title, message, action, opener) {
    return window.pazoUI.confirmAction({ title, message, action, danger: action === "Excluir funil", opener });
  }
  function confirmFunnelImpact(result) {
    const lines = result.impact.map(({ channel, pauses }) => channelNames[channel] + (pauses ? " \xB7 A IA ser\xE1 pausada at\xE9 voc\xEA resolver as pend\xEAncias e reativar o atendimento." : " \xB7 As pr\xF3ximas respostas usar\xE3o o funil atualizado."));
    return confirmFunnelAction("Revisar mudan\xE7a no atendimento", lines.join("\n"), "Aplicar mudan\xE7a");
  }

  // src/funnels/contract.ts
  var funnelAdaptiveSummaries = {
    schedule_service: {
      solo: "Conduz o lead at\xE9 um atendimento agendado com voc\xEA, para um servi\xE7o pago ou gratuito.\n\nA IA consulta a disponibilidade na sua Agenda Pazo, organiza os hor\xE1rios e agenda o servi\xE7o diretamente com voc\xEA.",
      team: "Conduz o lead at\xE9 um atendimento agendado com sua equipe, para um servi\xE7o pago ou gratuito.\n\nA IA consulta a disponibilidade na Agenda Pazo, organiza os hor\xE1rios e direciona o lead para um profissional que realiza o servi\xE7o.",
      neutral: "Conduz o lead at\xE9 um atendimento agendado com voc\xEA ou sua equipe, para um servi\xE7o pago ou gratuito.\n\nA IA consulta a disponibilidade na Agenda Pazo, organiza os hor\xE1rios e direciona o lead para um profissional que realiza o servi\xE7o."
    },
    qualify_handoff: {
      solo: "A IA faz as perguntas que voc\xEA definir. Se o lead for qualificado, ela envia um contato de WhatsApp para continuar o atendimento ou agenda uma reuni\xE3o com voc\xEA.",
      team: "A IA faz as perguntas que voc\xEA definir. Se o lead for qualificado, ela envia um contato de WhatsApp para continuar o atendimento ou agenda uma reuni\xE3o com sua equipe.",
      neutral: "A IA faz as perguntas que voc\xEA definir. Se o lead for qualificado, ela envia um contato de WhatsApp para continuar o atendimento ou agenda uma reuni\xE3o com voc\xEA ou sua equipe."
    },
    sell_link: {
      solo: "A IA conduz o cliente at\xE9 a compra de um ou mais produtos f\xEDsicos ou digitais.\n\nQuando o link de pagamento oferece verifica\xE7\xE3o autom\xE1tica, o sistema externo confirma o pagamento. Nos demais casos, voc\xEA confirma o pagamento antes de liberar o produto.",
      team: "A IA conduz o cliente at\xE9 a compra de um ou mais produtos f\xEDsicos ou digitais.\n\nQuando o link de pagamento oferece verifica\xE7\xE3o autom\xE1tica, o sistema externo confirma o pagamento. Nos demais casos, sua equipe confirma o pagamento antes de liberar o produto.",
      neutral: "A IA conduz o cliente at\xE9 a compra de um ou mais produtos f\xEDsicos ou digitais.\n\nQuando o link de pagamento oferece verifica\xE7\xE3o autom\xE1tica, o sistema externo confirma o pagamento. Nos demais casos, voc\xEA ou sua equipe confirma o pagamento antes de liberar o produto."
    },
    support_triage: {
      solo: "A IA tira d\xFAvidas e presta suporte aos seus clientes. Ela consulta suas Configura\xE7\xF5es e todo o seu cat\xE1logo de produtos e servi\xE7os para responder \xE0s perguntas e adaptar o pr\xF3ximo passo \xE0 conversa com cada cliente.",
      team: "A IA presta suporte ao seu neg\xF3cio. Ela consulta as Configura\xE7\xF5es e todo o cat\xE1logo de produtos e servi\xE7os para responder \xE0s perguntas e adaptar o pr\xF3ximo passo \xE0 conversa com cada cliente.",
      neutral: "A IA presta suporte ao seu neg\xF3cio. Ela consulta as Configura\xE7\xF5es e todo o cat\xE1logo de produtos e servi\xE7os para responder \xE0s perguntas e adaptar o pr\xF3ximo passo \xE0 conversa com cada cliente."
    }
  };
  var funnelDescriptions = {
    schedule_service: {
      label: "Agendar servi\xE7o",
      summary: funnelAdaptiveSummaries.schedule_service.neutral
    },
    qualify_handoff: {
      label: "Qualificar e agendar",
      summary: funnelAdaptiveSummaries.qualify_handoff.neutral
    },
    sell_link: {
      label: "Vender produto",
      summary: funnelAdaptiveSummaries.sell_link.neutral
    },
    support_triage: {
      label: "Prestar suporte geral",
      summary: funnelAdaptiveSummaries.support_triage.neutral
    }
  };

  // src/client/funnel-channel-form.ts
  function mountChannelForm(channel) {
    const field = (id) => document.getElementById(id + (channel === "instagram" ? "-instagram" : ""));
    const form = field("funnelBindingForm");
    if (!form) return null;
    let loadedWorkspace = "";
    let loadRevision = 0;
    let availableFunnels = [];
    let savedFunnel = null;
    const selector = field("channelFunnel");
    const catalogActions = field("allowCatalogActions");
    let savedCatalogActions = false;
    let saving = false;
    const pending = () => !form.hidden && (selector.value || null) !== savedFunnel;
    const hasChanges = () => !form.hidden && (pending() || catalogActions.checked !== savedCatalogActions);
    function renderFunnelHint() {
      const selected = availableFunnels.find((funnel) => funnel.id === selector?.value);
      const saved = availableFunnels.find((funnel) => funnel.id === savedFunnel);
      const savedLabel = document.getElementById(channel + "SavedFunnel");
      if (savedLabel) {
        savedLabel.textContent = saved ? "Em uso: " + saved.name + " \xB7 " + funnelDescriptions[saved.objective_type].label : "";
        savedLabel.hidden = !saved;
      }
      const changed = pending();
      field("saveFunnelBinding").disabled = saving || !hasChanges();
      window.refreshAttendanceSimulation?.();
      window.refreshAttendanceControls?.();
      const message = field("funnelBindingHint");
      if (message) {
        const hint = selected ? funnelDescriptions[selected.objective_type].label : availableFunnels.length ? "Selecione um funil para preparar o atendimento." : "";
        message.textContent = [hint, changed ? "Salve a sele\xE7\xE3o para aplicar o funil." : ""].filter(Boolean).join(" ");
        message.hidden = !message.textContent;
      }
      const edit = form.querySelector("[data-edit-linked-funnel]");
      if (edit) {
        edit.hidden = !selected;
        edit.classList.toggle("hidden", !selected);
      }
    }
    function renderOptions(value) {
      if (!selector) return;
      selector.replaceChildren();
      for (const funnel of [{ id: "", name: "Sem funil selecionado" }, ...availableFunnels]) {
        const option = document.createElement("option");
        option.value = funnel.id;
        option.textContent = funnel.name;
        selector.append(option);
      }
      selector.value = value && availableFunnels.some((funnel) => funnel.id === value) ? value : "";
      renderFunnelHint();
    }
    selector?.addEventListener("change", renderFunnelHint);
    catalogActions.addEventListener("change", renderFunnelHint);
    async function loadChannelConfig(directory) {
      const workspace = funnelWorkspace();
      const revision = ++loadRevision;
      const button = field("saveFunnelBinding");
      const status = field("funnelBindingStatus");
      const form2 = field("funnelBindingForm");
      button.disabled = true;
      form2.hidden = true;
      status.hidden = false;
      status.textContent = "Carregando atendimento\u2026";
      try {
        const [response, funnels] = await Promise.all([configApi.channel(channel, workspace), directory]);
        const data = await response.json();
        if (revision !== loadRevision || workspace !== funnelWorkspace()) return;
        if (!response.ok) throw new Error(data.error || "N\xE3o foi poss\xEDvel carregar o canal.");
        loadedWorkspace = workspace;
        dashboardState.currentConfig = {
          ...dashboardState.currentConfig,
          channels: { ...dashboardState.currentConfig?.channels, [channel]: data.config }
        };
        availableFunnels = funnels;
        savedFunnel = data.config.funnel_id ?? null;
        savedCatalogActions = catalogActions.checked = data.config.allow_catalog_actions === true;
        form2.hidden = false;
        renderOptions(savedFunnel);
        status.hidden = true;
      } catch {
        if (revision !== loadRevision || workspace !== funnelWorkspace()) return;
        status.textContent = "N\xE3o foi poss\xEDvel carregar o v\xEDnculo deste canal. Reabra a p\xE1gina para tentar novamente.";
      }
    }
    async function saveFunnelBinding() {
      const button = field("saveFunnelBinding");
      if (button.disabled || !hasChanges()) return;
      const revision = loadRevision;
      const workspace = funnelWorkspace();
      const current = () => revision === loadRevision && workspace === funnelWorkspace();
      const patch2 = {
        ...pending() ? { funnel_id: selector.value || null, previous_funnel_id: savedFunnel } : {},
        ...catalogActions.checked !== savedCatalogActions ? { allow_catalog_actions: catalogActions.checked } : {}
      };
      saving = true;
      button.disabled = true;
      try {
        let res = await configApi.saveChannel(channel, patch2, workspace);
        let data = await res.json();
        if (!current()) return;
        if (data.code === "FUNNEL_CONFIRMATION") {
          if (!await confirmFunnelImpact(data) || !current()) return;
          res = await configApi.saveChannel(channel, { ...patch2, confirmation: data.confirmation }, workspace);
          data = await res.json();
        }
        if (!current()) return;
        if (!res.ok) throw new Error(data.error || "N\xE3o foi poss\xEDvel salvar o v\xEDnculo.");
        dashboardState.currentConfig = { ...dashboardState.currentConfig, channels: { ...dashboardState.currentConfig?.channels, [channel]: data.config } };
        savedFunnel = data.config.funnel_id ?? null;
        savedCatalogActions = data.config.allow_catalog_actions === true;
        await loadOnboarding();
        if (!current()) return;
        renderFunnelHint();
        showToast("Configura\xE7\xF5es do canal salvas.", "emerald");
      } catch (err) {
        if (current()) showToast(err.message, "rose");
      } finally {
        saving = false;
        if (loadedWorkspace === funnelWorkspace() && !form.hidden) renderFunnelHint();
      }
    }
    form.querySelector("[data-edit-linked-funnel]")?.addEventListener("click", () => {
      const funnelId = selector.value;
      if (funnelId) selectNavigationTab("funis", { funnelId, returnChannel: channel });
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void saveFunnelBinding();
    });
    function refreshOptions(funnels) {
      if (loadedWorkspace !== funnelWorkspace() || form.hidden) return;
      const selected = selector.value;
      availableFunnels = funnels;
      renderOptions(selected);
      window.pazoUI?.refresh();
    }
    return {
      load: loadChannelConfig,
      pending,
      refreshOptions
    };
  }
  var channelForms = { whatsapp: mountChannelForm("whatsapp"), instagram: mountChannelForm("instagram") };
  window.loadFunnelChannels = async () => {
    const directory = funnelsApi.list(funnelWorkspace());
    await Promise.all([channelForms.whatsapp?.load(directory), channelForms.instagram?.load(directory)]);
    window.pazoUI?.refresh();
  };
  window.hasPendingFunnel = (channel) => channelForms[channel]?.pending() === true;
  window.refreshFunnelOptions = (funnels) => {
    for (const form of Object.values(channelForms)) form?.refreshOptions(funnels);
  };

  // src/shared/dates.ts
  function durationMinutes(value) {
    if (typeof value !== "string") return null;
    const match = value.trim().toLowerCase().match(/^(?:(\d{1,2})\s*h(?:\s*(\d{1,2})(?:\s*min)?)?|(\d{1,3})(?:\s*(?:min|m))?)$/);
    if (!match) return null;
    const minutes = match[1] ? Number(match[1]) * 60 + Number(match[2] || 0) : Number(match[3]);
    return minutes > 0 && minutes <= 720 ? minutes : null;
  }

  // src/shared/business-rules.ts
  function hasText(value) {
    return typeof value === "string" && value.trim().length > 0;
  }
  function hasBusinessHours(cfg) {
    if (!cfg) return false;
    return cfg.team_structure === "team" || cfg.hours_mode === "always" || hasText(cfg.hours);
  }
  function businessDataBlockers(cfg, agenda) {
    if (!cfg || !hasText(cfg.clinic_name)) return ["business_data"];
    if (!agenda) {
      const ready = hasBusinessHours(cfg) || hasText(cfg.online_service_details) || hasText(cfg.extra) || Array.isArray(cfg.procedure_items) && cfg.procedure_items.some((item) => item && item.checked !== false && hasText(item.name));
      return ready ? [] : ["business_data"];
    }
    const blockers = [];
    if (!hasBusinessHours(cfg)) blockers.push("business_hours");
    if (!bookableOffers(cfg).length) blockers.push("bookable_offer");
    return blockers;
  }
  function bookableOffers(cfg) {
    const offers = Array.isArray(cfg?.procedure_items) ? cfg.procedure_items : [];
    return offers.filter((offer) => offer && offer.checked !== false && (!offer.kind || offer.kind === "service") && hasText(offer.name) && durationMinutes(offer.duration) !== null);
  }

  // src/client/training-page.ts
  function requiresSchedulingData(channel) {
    const channels = currentAccess?.channels;
    if (!channels) return currentAccess?.modules?.agenda !== false;
    return channel ? channels[channel].requires_catalog : Object.values(channels).some((item) => item.requires_catalog);
  }
  function getMissingListFromConfig(cfg, agenda = requiresSchedulingData()) {
    const solo = (cfg?.team_structure ?? currentAccess?.team_structure) === "solo";
    if (!cfg?.clinic_name?.trim()) return [solo ? "Seu nome" : "Nome do neg\xF3cio"];
    const labels = {
      business_data: "Hor\xE1rio, servi\xE7o ou oferta",
      business_hours: solo ? "Seus dias e hor\xE1rios" : "Dias e hor\xE1rios da equipe",
      bookable_offer: "Ao menos um servi\xE7o com dura\xE7\xE3o"
    };
    return businessDataBlockers(cfg, agenda).map((blocker) => labels[blocker]);
  }
  function isCrucialTrainingComplete(channel) {
    return (channel ? currentAccess?.channels?.[channel]?.readiness?.training : void 0) ?? currentAccess?.readiness?.training ?? getMissingListFromConfig(dashboardState.currentConfig).length === 0;
  }
  function goToTrainingAndHighlightMissing() {
    selectNavigationTab("workspace-settings");
    setTimeout(() => {
      updateTrainingValidationHighlights();
      const mainConfig = document.getElementById("viewWorkspaceSettings");
      if (mainConfig) mainConfig.scrollTo({ top: 0, behavior: "smooth" });
    }, 120);
  }
  function updateTrainingValidationHighlights() {
    const banner = document.getElementById("configCrucialStatusBanner");
    if (!banner) return;
    banner.hidden = true;
    banner.textContent = "";
  }
  function updateCrucialTrainingLockUI() {
    const missingSaved = getMissingListFromConfig(dashboardState.currentConfig, requiresSchedulingData(dashboardState.activeChannel));
    const complete = missingSaved.length === 0;
    const missingText = missingSaved.length > 0 ? "Complete em Configura\xE7\xF5es: " + missingSaved.join(" \u2022 ") + "." : "As informa\xE7\xF5es essenciais est\xE3o salvas.";
    const sidebarBadge = document.getElementById("sidebarAiGlobalBadge");
    if (sidebarBadge) {
      sidebarBadge.className = "hidden";
    }
    const chatBanner = document.getElementById("chatCrucialLockBanner");
    const chatDetails = document.getElementById("chatCrucialLockDetails");
    if (chatBanner) {
      if (complete || !currentUser?.canManageWorkspace) chatBanner.classList.add("hidden");
      else chatBanner.classList.remove("hidden");
    }
    if (chatDetails) {
      chatDetails.innerText = missingText;
    }
    const agendaBanner = document.getElementById("agendaCrucialLockBanner");
    const agendaDetails = document.getElementById("agendaCrucialLockDetails");
    if (agendaBanner) {
      if (complete || !currentUser?.canManageWorkspace) agendaBanner.classList.add("hidden");
      else agendaBanner.classList.remove("hidden");
    }
    if (agendaDetails) {
      agendaDetails.innerText = missingText;
    }
    const newAppBtn = document.getElementById("btnNewAppointmentAgenda");
    if (newAppBtn) {
      newAppBtn.title = complete ? "Criar agendamento" : "Preencha as informa\xE7\xF5es essenciais para agendar";
    }
    const schedPatientBtn = document.getElementById("btnScheduleThisPatient");
    if (schedPatientBtn && dashboardState.activePhone) {
      schedPatientBtn.disabled = !complete;
      schedPatientBtn.title = complete ? "Agendar consulta deste paciente" : "Complete os dados do neg\xF3cio para agendar";
    }
    if (dashboardState.activePhone) {
      updateAiStatusUI();
    }
    renderConversationList();
    if (typeof applyCommercialLocks === "function") applyCommercialLocks();
    if (typeof window.syncSettingsWarningBadge === "function") window.syncSettingsWarningBadge();
    if (typeof window.syncAdaptiveTeamCopy === "function") window.syncAdaptiveTeamCopy();
  }
  var businessWorkspaceMeta = {
    hasOtherMembersOrInvites: false,
    activeProfessionalsCount: 0,
    workspaceLoaded: false
  };
  function radioValue(name) {
    const checked = document.querySelector(`input[name="${name}"]:checked`);
    return String(checked?.value || "");
  }
  function setRadioValue(name, value) {
    for (const input of document.querySelectorAll(`input[name="${name}"]`)) {
      input.checked = value !== null && input.value === value;
    }
  }
  function soloTransitionBlockerMessage() {
    if (businessWorkspaceMeta.activeProfessionalsCount > 1) {
      return 'Este neg\xF3cio possui mais de 1 profissional ativo na Agenda. Desative os profissionais extras em Agenda \u2192 Profissionais antes de mudar para "Trabalho sozinho".';
    }
    if (businessWorkspaceMeta.hasOtherMembersOrInvites) {
      return 'Este neg\xF3cio ainda possui outros usu\xE1rios ou convites pendentes abaixo. Remova os acessos extras antes de mudar para "Trabalho sozinho".';
    }
    return "";
  }
  function hasExistingBusinessProfile(cfg) {
    if (!cfg) return businessWorkspaceMeta.health === true || businessWorkspaceMeta.hasOtherMembersOrInvites;
    return Boolean(
      cfg.team_structure || cfg.solo_identity_mode || cfg.service_mode || typeof cfg.has_physical_address === "boolean" || cfg.hours_mode || cfg.solo_profile_name?.trim() || cfg.hours?.trim() || Array.isArray(cfg.schedule_days) && cfg.schedule_days.some((d) => d?.enabled) || cfg.address?.trim() || cfg.parking?.trim() || cfg.online_service_details?.trim() || cfg.doctor_name?.trim() || cfg.doctor_cro?.trim() || cfg.insurance?.trim() || cfg.clinical_rules?.trim() || businessWorkspaceMeta.health === true || businessWorkspaceMeta.hasOtherMembersOrInvites
    );
  }
  function hydrateBusinessProfileChoices(cfg) {
    if (!document.getElementById("businessConfigForm")) return;
    if (!hasExistingBusinessProfile(cfg)) {
      setRadioValue("wsTeamStructure", null);
      setRadioValue("wsHealthMode", null);
      setRadioValue("wsServiceMode", null);
      setRadioValue("wsHasPhysicalAddress", null);
      setRadioValue("wsHoursMode", null);
      setRadioValue("wsSoloIdentityMode", "personal");
      syncBusinessSettingsFlow();
      return;
    }
    const healthVal = businessWorkspaceMeta.workspaceLoaded ? businessWorkspaceMeta.health ? "yes" : "no" : currentAccess?.modules?.health ? "yes" : cfg?.doctor_name || cfg?.doctor_cro || cfg?.clinical_rules ? "yes" : "no";
    const teamVal = cfg?.team_structure || "team";
    const serviceVal = cfg?.service_mode || "in_person";
    const physicalVal = typeof cfg?.has_physical_address === "boolean" ? cfg.has_physical_address ? "yes" : "no" : cfg?.address?.trim() || cfg?.parking?.trim() || serviceVal !== "online" ? "yes" : "no";
    const hoursVal = cfg?.hours_mode === "always" ? "always" : "scheduled";
    const identityVal = cfg?.solo_identity_mode || (cfg?.clinic_name?.trim() && cfg?.solo_profile_name?.trim() && cfg.clinic_name.trim() !== cfg.solo_profile_name.trim() ? "brand" : "personal");
    setRadioValue("wsTeamStructure", teamVal);
    setRadioValue("wsHealthMode", healthVal);
    setRadioValue("wsServiceMode", serviceVal);
    setRadioValue("wsHasPhysicalAddress", physicalVal);
    setRadioValue("wsHoursMode", hoursVal);
    setRadioValue("wsSoloIdentityMode", identityVal);
    syncBusinessSettingsFlow();
  }
  function setBusinessWorkspaceMeta(meta) {
    businessWorkspaceMeta.health = meta.health === true;
    businessWorkspaceMeta.hasOtherMembersOrInvites = meta.hasOtherMembersOrInvites === true;
    if (typeof meta.activeProfessionalsCount === "number") {
      businessWorkspaceMeta.activeProfessionalsCount = meta.activeProfessionalsCount;
    }
    businessWorkspaceMeta.modules = meta.modules;
    businessWorkspaceMeta.workspaceLoaded = true;
    if (dashboardState.currentConfig) {
      hydrateBusinessProfileChoices(dashboardState.currentConfig);
    } else {
      syncBusinessSettingsFlow();
    }
  }
  function setVisible(el, visible) {
    if (!el) return;
    el.hidden = !visible;
    el.classList.toggle("hidden", !visible);
  }
  function syncBusinessSettingsFlow() {
    const team = radioValue("wsTeamStructure");
    const health = radioValue("wsHealthMode");
    const service = radioValue("wsServiceMode");
    const physical = radioValue("wsHasPhysicalAddress");
    const hours = radioValue("wsHoursMode");
    const soloIdentity = radioValue("wsSoloIdentityMode") || "personal";
    const isSolo = team === "solo";
    const isTeam = team === "team";
    const profileReadyForOp = Boolean(team && health && service && physical);
    setVisible(document.getElementById("wsStepHealth"), Boolean(team));
    setVisible(document.getElementById("wsStepService"), Boolean(team && health));
    setVisible(document.getElementById("wsStepPhysicalAddress"), Boolean(team && health && service));
    setVisible(document.getElementById("wsStepHours"), Boolean(isSolo && profileReadyForOp));
    const healthQ = document.getElementById("wsHealthQuestionLabel");
    const healthYes = document.getElementById("wsHealthYesLabel");
    const serviceQ = document.getElementById("wsServiceQuestionLabel");
    const physicalQ = document.getElementById("wsPhysicalQuestionLabel");
    const physicalYes = document.getElementById("wsPhysicalYesLabel");
    const physicalNo = document.getElementById("wsPhysicalNoLabel");
    if (healthQ) healthQ.textContent = isSolo ? "Voc\xEA faz parte do nicho de sa\xFAde?" : "O neg\xF3cio faz parte do nicho de sa\xFAde?";
    if (healthYes) healthYes.textContent = isSolo ? "Sim, fa\xE7o parte da \xE1rea de sa\xFAde" : "Sim, faz parte da \xE1rea de sa\xFAde";
    if (serviceQ) serviceQ.textContent = isSolo ? "Como voc\xEA atende seus clientes?" : "Como o neg\xF3cio atende os clientes?";
    if (physicalQ) physicalQ.textContent = isSolo ? "Voc\xEA possui endere\xE7o f\xEDsico?" : "O neg\xF3cio possui endere\xE7o f\xEDsico?";
    if (physicalYes) physicalYes.textContent = isSolo ? "Sim, possuo endere\xE7o f\xEDsico" : "Sim, possui endere\xE7o f\xEDsico";
    if (physicalNo) physicalNo.textContent = isSolo ? "N\xE3o possuo endere\xE7o f\xEDsico" : "N\xE3o possui endere\xE7o f\xEDsico";
    const soloBlocker = isSolo ? soloTransitionBlockerMessage() : "";
    const soloBlockedNotice = document.getElementById("wsSoloBlockedNotice");
    if (soloBlockedNotice) {
      soloBlockedNotice.textContent = soloBlocker;
      setVisible(soloBlockedNotice, Boolean(soloBlocker));
    }
    const hoursQuestionLabel = document.getElementById("wsHoursQuestionLabel");
    if (hoursQuestionLabel) {
      hoursQuestionLabel.textContent = "Como funcionam os seus hor\xE1rios?";
    }
    setVisible(document.getElementById("wsHoursAlwaysWarning"), Boolean(isSolo && profileReadyForOp && hours === "always"));
    const showSchedule = Boolean(isSolo && profileReadyForOp && hours === "scheduled");
    const showAddress = Boolean(profileReadyForOp && physical === "yes");
    const showParking = Boolean(showAddress && (service === "in_person" || service === "hybrid"));
    const showLocation = showAddress || showParking;
    const showOnline = Boolean(profileReadyForOp && (service === "online" || service === "hybrid"));
    const showDelay = profileReadyForOp;
    const businessNameWrap = document.getElementById("businessNameFieldWrap");
    const soloBrandNameSlot = document.getElementById("soloBrandNameSlot");
    const teamBusinessNameSlot = document.getElementById("teamBusinessNameSlot");
    const lblBusinessNameField = document.getElementById("lblBusinessNameField");
    if (businessNameWrap && soloBrandNameSlot && teamBusinessNameSlot) {
      if (isSolo && soloIdentity === "brand") {
        if (businessNameWrap.parentElement !== soloBrandNameSlot) soloBrandNameSlot.appendChild(businessNameWrap);
        if (lblBusinessNameField) lblBusinessNameField.textContent = "Nome da marca / neg\xF3cio *";
        setVisible(soloBrandNameSlot, true);
      } else {
        if (businessNameWrap.parentElement !== teamBusinessNameSlot) teamBusinessNameSlot.appendChild(businessNameWrap);
        if (lblBusinessNameField) lblBusinessNameField.textContent = "Nome do neg\xF3cio *";
        setVisible(soloBrandNameSlot, false);
      }
    }
    const councilWrap = document.getElementById("councilFieldWrap");
    const soloCouncilSlot = document.getElementById("soloCouncilSlot");
    const teamCouncilSlot = document.getElementById("teamCouncilSlot");
    const lblCouncilField = document.getElementById("lblCouncilField");
    if (lblCouncilField) {
      lblCouncilField.textContent = isSolo ? "Seu registro profissional (CRO / CRM)" : "Registro profissional (CRO / CRM)";
    }
    if (councilWrap && soloCouncilSlot && teamCouncilSlot) {
      if (isSolo && health === "yes") {
        if (councilWrap.parentElement !== soloCouncilSlot) soloCouncilSlot.appendChild(councilWrap);
        setVisible(soloCouncilSlot, true);
        setVisible(teamCouncilSlot, false);
      } else {
        if (councilWrap.parentElement !== teamCouncilSlot) teamCouncilSlot.appendChild(councilWrap);
        setVisible(soloCouncilSlot, false);
        setVisible(teamCouncilSlot, !isSolo);
      }
    }
    const holidayWrap = document.getElementById("holidayControlWrap");
    const soloHolidaySlot = document.getElementById("soloHolidaySlot");
    const teamHolidaySlot = document.getElementById("teamHolidaySlot");
    const lblHolidayService = document.getElementById("lblHolidayService");
    if (holidayWrap && soloHolidaySlot && teamHolidaySlot) {
      if (isTeam) {
        if (holidayWrap.parentElement !== teamHolidaySlot) teamHolidaySlot.appendChild(holidayWrap);
        if (lblHolidayService) lblHolidayService.textContent = "O neg\xF3cio atende em feriados";
        setVisible(teamHolidaySlot, profileReadyForOp);
      } else {
        if (holidayWrap.parentElement !== soloHolidaySlot) soloHolidaySlot.appendChild(holidayWrap);
        if (lblHolidayService) lblHolidayService.textContent = "Atende em feriados";
        setVisible(teamHolidaySlot, false);
      }
    }
    setVisible(document.getElementById("businessSoloSection"), isSolo);
    setVisible(document.getElementById("businessTeamIdentitySection"), isTeam);
    setVisible(document.getElementById("soloScheduleSlot"), showSchedule);
    setVisible(document.getElementById("businessScheduleBlock"), showSchedule);
    const breakEnabled = document.getElementById("cfgSoloBreakEnabled")?.checked === true;
    const showBreakBlock = Boolean(isSolo && showSchedule);
    const showBreakFields = Boolean(showBreakBlock && breakEnabled);
    setVisible(document.getElementById("soloBreakBlock"), showBreakBlock);
    setVisible(document.getElementById("soloBreakFields"), showBreakFields);
    const breakStartEl = document.getElementById("cfgSoloBreakStart");
    const breakEndEl = document.getElementById("cfgSoloBreakEnd");
    if (breakStartEl) breakStartEl.disabled = !showBreakFields;
    if (breakEndEl) breakEndEl.disabled = !showBreakFields;
    setVisible(document.getElementById("businessHealthSection"), Boolean(team && health === "yes"));
    const healthSummary = document.getElementById("businessHealthSummary");
    if (healthSummary) {
      healthSummary.textContent = isSolo ? "Atendimento cl\xEDnico e conv\xEAnios" : "Profissional respons\xE1vel e sa\xFAde";
    }
    setVisible(document.getElementById("healthDoctorNameWrap"), !isSolo);
    const showOperation = showLocation || showOnline || showDelay || Boolean(isTeam && profileReadyForOp);
    setVisible(document.getElementById("businessOperationSection"), showOperation);
    const opSummary = document.getElementById("businessOperationSummary");
    if (opSummary) {
      if (showAddress && showOnline) opSummary.textContent = "Endere\xE7o e atendimento online";
      else if (showOnline) opSummary.textContent = "Atendimento online";
      else if (showAddress) opSummary.textContent = "Localiza\xE7\xE3o e atendimento";
      else opSummary.textContent = "Atendimento e comparecimento";
    }
    setVisible(document.getElementById("businessLocationBlock"), showLocation);
    setVisible(document.getElementById("businessAddressBlock"), showAddress);
    setVisible(document.getElementById("businessParkingBlock"), showParking);
    setVisible(document.getElementById("businessOnlineBlock"), showOnline);
    setVisible(document.getElementById("businessDelayBlock"), showDelay);
    const readyToSave = isSolo ? Boolean(profileReadyForOp && hours) : profileReadyForOp;
    setVisible(document.getElementById("businessSaveBar"), readyToSave);
    const saveBtn = document.getElementById("btnSaveBusinessConfig");
    if (saveBtn) saveBtn.disabled = Boolean(soloBlocker);
    const showMembers = isTeam || businessWorkspaceMeta.hasOtherMembersOrInvites;
    setVisible(document.getElementById("wsMembersCard"), showMembers);
    setVisible(document.getElementById("wsMembersSoloNotice"), Boolean(isSolo && businessWorkspaceMeta.hasOtherMembersOrInvites));
    window.pazoUI?.refresh();
  }
  async function loadClinicConfig() {
    try {
      const response = await configApi.business();
      if (!response.ok) throw new Error("N\xE3o foi poss\xEDvel carregar os dados do neg\xF3cio.");
      const data = await response.json();
      dashboardState.currentConfig = data.config || {};
      for (const [id, value] of Object.entries({
        cfgBusinessName: dashboardState.currentConfig.clinic_name || "",
        cfgSoloName: dashboardState.currentConfig.solo_profile_name || (dashboardState.currentConfig.solo_identity_mode === "personal" ? dashboardState.currentConfig.clinic_name : "") || dashboardState.currentConfig.doctor_name || (hasExistingBusinessProfile(dashboardState.currentConfig) ? "" : dashboardState.currentConfig.clinic_name || ""),
        cfgSoloBreakStart: dashboardState.currentConfig.solo_break_start || "12:00",
        cfgSoloBreakEnd: dashboardState.currentConfig.solo_break_end || "13:00",
        cfgDoctorName: dashboardState.currentConfig.doctor_name,
        cfgDoctorCro: dashboardState.currentConfig.doctor_cro,
        cfgInsurance: dashboardState.currentConfig.insurance,
        cfgDelayTolerance: dashboardState.currentConfig.delay_tolerance,
        cfgAddress: dashboardState.currentConfig.address,
        cfgParking: dashboardState.currentConfig.parking,
        cfgClinicalRules: dashboardState.currentConfig.clinical_rules,
        cfgOnlineServiceDetails: dashboardState.currentConfig.online_service_details
      })) {
        const field = document.getElementById(id);
        if (field) field.value = value || "";
      }
      const soloBreakCheck = document.getElementById("cfgSoloBreakEnabled");
      if (soloBreakCheck) soloBreakCheck.checked = dashboardState.currentConfig.solo_break_enabled === true;
      if (dashboardState.currentConfig.clinic_name) {
        const topBadge = document.getElementById("topClinicNameBadge");
        if (topBadge) topBadge.innerText = dashboardState.currentConfig.clinic_name;
      }
      const cfgHoursEl = document.getElementById("cfgHours");
      if (cfgHoursEl) cfgHoursEl.value = dashboardState.currentConfig.hours || "";
      if (document.getElementById("cfgHolidayService")) {
        document.getElementById("cfgHolidayService").checked = !!dashboardState.currentConfig.holiday_service;
      }
      loadStructuredTraining(dashboardState.currentConfig);
      hydrateBusinessProfileChoices(dashboardState.currentConfig);
      updateCrucialTrainingLockUI();
      updateTrainingValidationHighlights();
    } catch (err) {
      console.error("Erro ao carregar configura\xE7\xF5es da cl\xEDnica:", err);
    }
  }
  async function saveBusinessConfig() {
    const form = document.getElementById("businessConfigForm");
    window.pazoUI.formError(form);
    const wsNameEl = document.getElementById("wsEditName");
    const workspaceName = wsNameEl?.value.trim() || "";
    if (wsNameEl && (workspaceName.length < 2 || workspaceName.length > 120)) {
      window.pazoUI.formError(form, "O nome do workspace deve ter entre 2 e 120 caracteres.");
      return;
    }
    const healthMode = radioValue("wsHealthMode");
    const teamStructure = radioValue("wsTeamStructure");
    const serviceMode = radioValue("wsServiceMode");
    const hasPhysicalMode = radioValue("wsHasPhysicalAddress");
    const hoursMode = radioValue("wsHoursMode");
    const soloIdentityMode = radioValue("wsSoloIdentityMode") || "personal";
    const isSolo = teamStructure === "solo";
    if (!healthMode || !teamStructure || !serviceMode || !hasPhysicalMode || isSolo && !hoursMode) {
      window.pazoUI.formError(form, "Responda todas as perguntas de perfil antes de salvar.");
      return;
    }
    const isHealth = healthMode === "yes";
    const hasPhysicalAddress = hasPhysicalMode === "yes";
    const isScheduled = isSolo && hoursMode === "scheduled";
    const soloName = (document.getElementById("cfgSoloName")?.value || "").trim();
    const commercialName = (document.getElementById("cfgBusinessName")?.value || "").trim();
    if (isSolo) {
      const blocker = soloTransitionBlockerMessage();
      if (blocker) {
        window.pazoUI.formError(form, blocker);
        return;
      }
      if (soloIdentityMode === "brand" && (commercialName.length < 2 || commercialName.length > 120)) {
        window.pazoUI.formError(form, "Informe o nome da marca / neg\xF3cio (entre 2 e 120 caracteres) no card Sobre voc\xEA.");
        return;
      }
      if (soloName.length < 2 || soloName.length > 120) {
        window.pazoUI.formError(form, "Informe o seu nome (entre 2 e 120 caracteres) no card Sobre voc\xEA.");
        return;
      }
    } else if (commercialName.length < 2 || commercialName.length > 120) {
      window.pazoUI.formError(form, "Informe o nome do neg\xF3cio (entre 2 e 120 caracteres) no card Sobre o neg\xF3cio.");
      return;
    }
    const scheduleDays = trainingScheduleDays();
    if (isScheduled && !unstructuredHours) {
      const enabledDays = scheduleDays.filter((d) => d.enabled);
      if (isSolo && enabledDays.length === 0) {
        window.pazoUI.formError(form, "Marque pelo menos um dia de atendimento nos seus hor\xE1rios.");
        return;
      }
      if (enabledDays.some((d) => d.startHour + ":" + d.startMinute >= d.endHour + ":" + d.endMinute)) {
        return showToast("Revise os hor\xE1rios: o t\xE9rmino deve ser depois do in\xEDcio.", "amber");
      }
    }
    const soloBreakEnabled = isSolo && isScheduled && document.getElementById("cfgSoloBreakEnabled")?.checked === true;
    const soloBreakStart = (document.getElementById("cfgSoloBreakStart")?.value || "").trim();
    const soloBreakEnd = (document.getElementById("cfgSoloBreakEnd")?.value || "").trim();
    if (soloBreakEnabled) {
      if (!soloBreakStart || !soloBreakEnd || soloBreakStart >= soloBreakEnd) {
        window.pazoUI.formError(form, "Informe um intervalo de almo\xE7o v\xE1lido, com in\xEDcio anterior ao t\xE9rmino.");
        return;
      }
    }
    const btn = document.getElementById("btnSaveBusinessConfig");
    const btnText = document.getElementById("btnSaveBusinessConfigText");
    if (btnText) btnText.innerText = "Salvando configura\xE7\xF5es...";
    if (btn) btn.disabled = true;
    const holidayService = document.getElementById("cfgHolidayService")?.checked || false;
    const attendanceName = isSolo ? soloIdentityMode === "brand" ? commercialName : soloName : commercialName;
    const businessPayload = {
      clinic_name: attendanceName,
      team_structure: teamStructure,
      service_mode: serviceMode,
      has_physical_address: hasPhysicalAddress,
      delay_tolerance: document.getElementById("cfgDelayTolerance")?.value.trim() || null
    };
    if (isSolo) {
      businessPayload.solo_identity_mode = soloIdentityMode;
      businessPayload.hours_mode = hoursMode;
      businessPayload.solo_profile_name = soloName;
      businessPayload.solo_break_enabled = soloBreakEnabled;
      businessPayload.solo_break_start = soloBreakEnabled ? soloBreakStart : null;
      businessPayload.solo_break_end = soloBreakEnabled ? soloBreakEnd : null;
    } else {
      businessPayload.holiday_service = holidayService;
    }
    if (isHealth) {
      businessPayload.doctor_name = isSolo ? soloName : document.getElementById("cfgDoctorName")?.value.trim() || null;
      businessPayload.doctor_cro = document.getElementById("cfgDoctorCro")?.value.trim() || null;
      businessPayload.insurance = document.getElementById("cfgInsurance")?.value.trim() || null;
      businessPayload.clinical_rules = document.getElementById("cfgClinicalRules")?.value.trim() || null;
    }
    if (hasPhysicalAddress) {
      businessPayload.address = document.getElementById("cfgAddress")?.value.trim() || null;
      if (serviceMode === "in_person" || serviceMode === "hybrid") {
        businessPayload.parking = document.getElementById("cfgParking")?.value.trim() || null;
      }
    }
    if (serviceMode === "online" || serviceMode === "hybrid") {
      businessPayload.online_service_details = document.getElementById("cfgOnlineServiceDetails")?.value.trim() || null;
    }
    if (isScheduled) {
      if (!unstructuredHours) businessPayload.schedule_days = scheduleDays;
      businessPayload.hours = document.getElementById("cfgHours")?.value.trim() || null;
      businessPayload.holiday_service = holidayService;
    }
    try {
      const res = await configApi.saveBusiness(businessPayload);
      const data = await res.json();
      if (data.success) {
        const baseModules = businessWorkspaceMeta.modules || currentAccess?.modules || {
          agenda: true,
          tracking: true,
          crm: true,
          followup: false
        };
        try {
          const wsRes = await fetch("/api/workspace/settings", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              ...workspaceName ? { name: workspaceName } : {},
              modules: {
                ...baseModules,
                health: isHealth
              }
            })
          });
          if (wsRes.ok) {
            businessWorkspaceMeta.health = isHealth;
            businessWorkspaceMeta.modules = { ...baseModules, health: isHealth };
            businessWorkspaceMeta.workspaceLoaded = true;
            if (isSolo) businessWorkspaceMeta.activeProfessionalsCount = 1;
            if (workspaceName) {
              const topBadge = document.getElementById("topClinicNameBadge");
              if (topBadge) topBadge.innerText = workspaceName;
            }
            if (typeof window.loadSidebarWorkspaces === "function") {
              await window.loadSidebarWorkspaces();
            }
          }
        } catch (_) {
        }
        dashboardState.currentConfig = data.config;
        await loadOnboarding();
        if (typeof window.loadProfessionals === "function") {
          await window.loadProfessionals();
        }
        if (data.config.clinic_name) {
          const topBadge = document.getElementById("topClinicNameBadge");
          if (topBadge) topBadge.innerText = data.config.clinic_name;
        }
        syncBusinessSettingsFlow();
        updateCrucialTrainingLockUI();
        updateTrainingValidationHighlights();
        showToast("Configura\xE7\xF5es salvas.", "emerald");
      } else {
        window.pazoUI.formError(form, data.error || "N\xE3o foi poss\xEDvel salvar as configura\xE7\xF5es.");
      }
    } catch (err) {
      window.pazoUI.formError(form, err.message || "N\xE3o foi poss\xEDvel salvar as configura\xE7\xF5es.");
    } finally {
      if (btnText) btnText.innerText = "Salvar configura\xE7\xF5es";
      if (btn) btn.disabled = false;
    }
  }
  var TRAINING_DAYS = [[1, "Segunda-feira"], [2, "Ter\xE7a-feira"], [3, "Quarta-feira"], [4, "Quinta-feira"], [5, "Sexta-feira"], [6, "S\xE1bado"], [0, "Domingo"]];
  var unstructuredHours = null;
  function trainingOptions(values, current, empty = "N\xE3o especificar") {
    return '<option value="">' + empty + "</option>" + [.../* @__PURE__ */ new Set([...values, ...current && !values.includes(current) ? [current] : []])].map((v) => '<option value="' + escapeHtml(v) + '"' + (v === current ? " selected" : "") + ">" + escapeHtml(v) + "</option>").join("");
  }
  function trainingScheduleDays() {
    return [...document.querySelectorAll("[data-training-day]")].map((row) => ({ day: Number(row.dataset.trainingDay), enabled: row.querySelector("input")?.checked, ...Object.fromEntries([...row.querySelectorAll("select")].map((el) => [el.dataset.part, el.value])) }));
  }
  function syncTrainingSchedule() {
    unstructuredHours = null;
    const days = trainingScheduleDays();
    let invalid = false;
    const text = [];
    for (const day of days) {
      const row = document.querySelector('[data-training-day="' + day.day + '"]');
      if (!row) continue;
      row.classList.toggle("is-disabled", !day.enabled);
      const dt = row.querySelector(".pazo-day-times");
      if (dt) dt.hidden = !day.enabled;
      for (const select of row.querySelectorAll("select")) select.disabled = !day.enabled;
      if (day.enabled) {
        const start = day.startHour + ":" + day.startMinute, end = day.endHour + ":" + day.endMinute;
        if (start >= end) invalid = true;
        text.push(TRAINING_DAYS.find((d) => d[0] === day.day)[1] + ": " + start + " \xE0s " + end);
      }
    }
    const cfgHours = document.getElementById("cfgHours");
    if (cfgHours) cfgHours.value = invalid ? "" : text.join(" | ");
    const schedErr = document.getElementById("trainingScheduleError");
    if (schedErr) schedErr.textContent = invalid ? "O hor\xE1rio final deve ser maior que o inicial em todos os dias marcados." : !text.length ? "Marque pelo menos um dia de atendimento." : "";
    updateTrainingValidationHighlights();
    window.pazoUI?.refresh();
  }
  function renderTrainingSchedule(config) {
    const schedEl = document.getElementById("trainingSchedule");
    if (!schedEl) return;
    const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0")), minutes = ["00", "10", "20", "30", "40", "50"];
    const stored = Array.isArray(config.schedule_days) ? config.schedule_days : null;
    const hasStandardHours = /^Segunda a Sexta, das 08:00 às 18:00$/i.test(config.hours || "");
    schedEl.innerHTML = TRAINING_DAYS.map(([day, label]) => {
      const value = stored?.find((d) => d.day === day) || { enabled: hasStandardHours && Number(day) > 0 && Number(day) < 6, startHour: "08", startMinute: "00", endHour: "18", endMinute: "00" };
      const fields = ["startHour", "startMinute", "endHour", "endMinute"].map((part, i) => '<label><span class="pazo-sr-only">' + label + " " + part + '</span><select data-part="' + part + '" aria-label="' + label + " " + part + '" onchange="syncTrainingSchedule()">' + (part.endsWith("Hour") ? hours : minutes).map((v) => '<option value="' + v + '"' + (v === value[part] ? " selected" : "") + ">" + v + "</option>").join("") + "</select></label>");
      return '<div class="pazo-training-day" data-training-day="' + day + '"><label class="pazo-day-label"><input type="checkbox" onchange="syncTrainingSchedule()" ' + (value.enabled ? "checked" : "") + "> " + label + '</label><div class="pazo-day-times"><span>Das</span>' + fields[0] + ":" + fields[1] + "<span>\xE0s</span>" + fields[2] + ":" + fields[3] + "</div></div>";
    }).join("");
    for (const row of document.querySelectorAll("[data-training-day]")) {
      const d = stored?.find((d2) => d2.day === Number(row.dataset.trainingDay));
      for (const select of row.querySelectorAll("select")) select.value = d?.[select.dataset.part] || (select.dataset.part === "startHour" ? "08" : select.dataset.part === "endHour" ? "18" : "00");
    }
    syncTrainingSchedule();
    if (!stored && config.hours && !hasStandardHours) {
      unstructuredHours = config.hours;
      const cfgH = document.getElementById("cfgHours");
      if (cfgH) cfgH.value = config.hours;
      const errEl = document.getElementById("trainingScheduleError");
      if (errEl) errEl.textContent = "Texto anterior preservado: " + config.hours + ". Revise os dias abaixo para substituir pelos hor\xE1rios estruturados.";
    }
  }
  function renderTrainingChecks(container, options, current, target) {
    const box = document.getElementById(container);
    if (!box) return;
    const saved = (current || "").split(" | ");
    const known = options.filter((v) => saved.includes(v));
    const extra = saved.filter((v) => v && !options.includes(v));
    box.innerHTML = [...options, ...extra].map((v) => '<label class="pazo-quick-choice"><input type="checkbox" value="' + escapeHtml(v) + '" ' + (known.includes(v) || extra.includes(v) ? "checked" : "") + "> " + escapeHtml(v) + "</label>").join("");
    box.onchange = () => {
      const targetEl = document.getElementById(target);
      if (targetEl) targetEl.value = [...box.querySelectorAll("input")].filter((e) => e.checked).map((e) => e.value).join(" | ");
    };
  }
  function loadStructuredTraining(config) {
    const el = (id) => document.getElementById(id);
    const parkEl = el("cfgParking");
    if (parkEl) parkEl.value = config.parking || "";
    const delayEl = el("cfgDelayTolerance");
    if (delayEl) {
      delayEl.innerHTML = trainingOptions(["Toler\xE2ncia de 10 minutos", "Toler\xE2ncia de 15 minutos", "Toler\xE2ncia de 20 minutos", "Toler\xE2ncia de 30 minutos", "Sem toler\xE2ncia para atrasos (sujeito a reagendamento)"], config.delay_tolerance || "");
      delayEl.value = config.delay_tolerance || "";
    }
    renderTrainingSchedule(config);
    const councilEl = document.getElementById("trainingCouncil");
    if (councilEl) {
      const cro = config.doctor_cro || "", match = cro.match(/^(CRO|CRM|CRBM|COREN|COFFITO)-([A-Z]{2})\s+(.+)$/);
      councilEl.innerHTML = '<div class="pazo-council-fields"><label>Conselho<select id="trainingCouncilType">' + trainingOptions(["CRO", "CRM", "CRBM", "COREN", "COFFITO"], match?.[1] || "", "N\xE3o informar") + '</select></label><label>UF<select id="trainingCouncilState">' + trainingOptions("AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" "), match?.[2] || "SP") + '</select></label><label>N\xFAmero<input id="trainingCouncilNumber" maxlength="30" value="' + escapeHtml(match?.[3] || "") + '"></label></div><p id="unstructuredCouncil" class="pazo-field-hint"></p>';
      document.getElementById("trainingCouncilType").value = match?.[1] || "";
      document.getElementById("trainingCouncilState").value = match?.[2] || "SP";
      const cfgDocCro = document.getElementById("cfgDoctorCro");
      if (cfgDocCro) cfgDocCro.value = cro;
      if (cro && !match) document.getElementById("unstructuredCouncil").textContent = "Registro anterior preservado: " + cro;
      const syncCouncil = () => {
        const type = document.getElementById("trainingCouncilType").value, uf = document.getElementById("trainingCouncilState").value, num = document.getElementById("trainingCouncilNumber").value.trim();
        if (cfgDocCro) cfgDocCro.value = type && uf && num ? type + "-" + uf + " " + num : "";
        document.getElementById("unstructuredCouncil").textContent = "";
        document.getElementById("trainingCouncilState").disabled = !type;
        document.getElementById("trainingCouncilNumber").disabled = !type;
        document.getElementById("trainingCouncilState").parentElement.hidden = !type;
        document.getElementById("trainingCouncilNumber").parentElement.hidden = !type;
        window.pazoUI?.refresh();
      };
      councilEl.oninput = syncCouncil;
      councilEl.onchange = syncCouncil;
      document.getElementById("trainingCouncilState").parentElement.hidden = !match;
      document.getElementById("trainingCouncilNumber").parentElement.hidden = !match;
      document.getElementById("trainingCouncilState").disabled = !match;
      document.getElementById("trainingCouncilNumber").disabled = !match;
    }
    const insuranceEl = document.getElementById("trainingInsurance");
    if (insuranceEl) {
      const insuranceOptions = ["Atendimento exclusivamente particular", "Particular com emiss\xE3o de recibo/nota para reembolso", "Atendemos planos e conv\xEAnios"];
      const insurance = config.insurance || "", mode = insuranceOptions.find((v) => insurance.startsWith(v)) || insurance;
      insuranceEl.innerHTML = '<label>Modalidade<select id="trainingInsuranceMode">' + trainingOptions(insuranceOptions, mode) + '</select></label><label id="trainingInsuranceNamesLabel">Nomes dos conv\xEAnios<input id="trainingInsuranceNames" maxlength="500" value="' + escapeHtml(insurance.startsWith(insuranceOptions[2] + ": ") ? insurance.slice(insuranceOptions[2].length + 2) : "") + '"></label>';
      document.getElementById("trainingInsuranceMode").value = mode;
      const syncInsurance = () => {
        const mode2 = document.getElementById("trainingInsuranceMode").value;
        document.getElementById("trainingInsuranceNamesLabel").hidden = mode2 !== insuranceOptions[2];
        const cfgIns = document.getElementById("cfgInsurance");
        if (cfgIns) cfgIns.value = mode2 + (mode2 === insuranceOptions[2] && document.getElementById("trainingInsuranceNames").value.trim() ? ": " + document.getElementById("trainingInsuranceNames").value.trim() : "");
      };
      insuranceEl.onchange = syncInsurance;
      insuranceEl.oninput = syncInsurance;
      syncInsurance();
    }
    if (document.getElementById("trainingParking")) {
      renderTrainingChecks("trainingParking", ["Estacionamento pr\xF3prio gratuito", "Estacionamento conveniado", "Servi\xE7o de Valet / Manobrista", "F\xE1cil estacionamento no local", "Pr\xF3ximo a metr\xF4 / transporte p\xFAblico", "Acessibilidade para mobilidade reduzida"], config.parking, "cfgParking");
    }
    window.pazoUI?.refresh();
  }
  Object.assign(window, {
    getMissingListFromConfig,
    isCrucialTrainingComplete,
    goToTrainingAndHighlightMissing,
    updateTrainingValidationHighlights,
    updateCrucialTrainingLockUI,
    setBusinessWorkspaceMeta,
    syncBusinessSettingsFlow,
    loadClinicConfig,
    saveBusinessConfig,
    trainingScheduleDays,
    syncTrainingSchedule,
    renderTrainingSchedule,
    loadStructuredTraining
  });
})();
