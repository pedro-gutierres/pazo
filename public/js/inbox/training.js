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

  // src/dashboard-navigation.ts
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

  // src/funnel-contract.ts
  var funnelDescriptions = {
    schedule_paid: {
      label: "Agendar atendimento pago",
      summary: "Informe as condi\xE7\xF5es de pagamento e reserve um hor\xE1rio na Agenda."
    },
    schedule_free: {
      label: "Agendar atendimento gratuito",
      summary: "Convide o contato para uma cortesia e reserve um hor\xE1rio na Agenda."
    },
    qualify_handoff: {
      label: "Qualificar e agendar agora",
      summary: "A IA faz as perguntas que voc\xEA definir. Se o lead for qualificado, ela envia um contato de WhatsApp para continuar o atendimento ou agenda uma reuni\xE3o com voc\xEA ou sua equipe."
    },
    sell_link: {
      label: "Enviar link de pagamento",
      summary: "Ajude o contato a escolher uma oferta e envie o link de pagamento."
    },
    support_triage: {
      label: "Prestar suporte geral",
      summary: "A IA presta suporte ao seu neg\xF3cio. Ela consulta as Configura\xE7\xF5es do neg\xF3cio e todo o cat\xE1logo de produtos e servi\xE7os para responder \xE0s perguntas e adaptar o pr\xF3ximo passo \xE0 conversa com cada cliente."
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

  // src/dates.ts
  function durationMinutes(value) {
    if (typeof value !== "string") return null;
    const match = value.trim().toLowerCase().match(/^(?:(\d{1,2})\s*h(?:\s*(\d{1,2})(?:\s*min)?)?|(\d{1,3})(?:\s*(?:min|m))?)$/);
    if (!match) return null;
    const minutes = match[1] ? Number(match[1]) * 60 + Number(match[2] || 0) : Number(match[3]);
    return minutes > 0 && minutes <= 720 ? minutes : null;
  }

  // src/business-rules.ts
  function hasText(value) {
    return typeof value === "string" && value.trim().length > 0;
  }
  function businessDataBlockers(cfg, agenda) {
    if (!cfg || !hasText(cfg.clinic_name)) return ["business_data"];
    if (!agenda) {
      const ready = hasText(cfg.hours) || hasText(cfg.extra) || Array.isArray(cfg.procedure_items) && cfg.procedure_items.some((item) => item && item.checked !== false && hasText(item.name)) || Array.isArray(cfg.procedures) && cfg.procedures.some(hasText) || Array.isArray(cfg.custom_procedures) && cfg.custom_procedures.some((item) => hasText(item?.name));
      return ready ? [] : ["business_data"];
    }
    const blockers = [];
    if (!hasText(cfg.hours)) blockers.push("business_hours");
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
    if (!cfg?.clinic_name?.trim()) return ["Nome do neg\xF3cio"];
    const labels = {
      business_data: "Hor\xE1rio, servi\xE7o ou oferta",
      business_hours: "Dias e hor\xE1rios da equipe",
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
    const missingText = missingSaved.length > 0 ? "Complete em Configura\xE7\xF5es do Neg\xF3cio: " + missingSaved.join(" \u2022 ") + "." : "As informa\xE7\xF5es essenciais est\xE3o salvas.";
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
  }
  async function loadClinicConfig() {
    try {
      const response = await configApi.business();
      if (!response.ok) throw new Error("N\xE3o foi poss\xEDvel carregar os dados do neg\xF3cio.");
      const data = await response.json();
      dashboardState.currentConfig = data.config || {};
      for (const [id, value] of Object.entries({
        cfgDoctorName: dashboardState.currentConfig.doctor_name,
        cfgDoctorCro: dashboardState.currentConfig.doctor_cro,
        cfgPaymentMethods: dashboardState.currentConfig.payment_methods,
        cfgInsurance: dashboardState.currentConfig.insurance,
        cfgDelayTolerance: dashboardState.currentConfig.delay_tolerance,
        cfgAddress: dashboardState.currentConfig.address,
        cfgParking: dashboardState.currentConfig.parking,
        cfgClinicalRules: dashboardState.currentConfig.clinical_rules
      })) {
        const field = document.getElementById(id);
        if (field) field.value = value || "";
      }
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
      updateCrucialTrainingLockUI();
      updateTrainingValidationHighlights();
    } catch (err) {
      console.error("Erro ao carregar configura\xE7\xF5es da cl\xEDnica:", err);
    }
  }
  async function saveBusinessConfig() {
    const form = document.getElementById("businessConfigForm");
    window.pazoUI.formError(form);
    if (!unstructuredHours && trainingScheduleDays().some((d) => d.enabled && d.startHour + ":" + d.startMinute >= d.endHour + ":" + d.endMinute)) return showToast("Revise os hor\xE1rios: o t\xE9rmino deve ser depois do in\xEDcio.", "amber");
    const btn = document.getElementById("btnSaveBusinessConfig");
    const btnText = document.getElementById("btnSaveBusinessConfigText");
    if (btnText) btnText.innerText = "Salvando neg\xF3cio...";
    if (btn) btn.disabled = true;
    const holidayService = document.getElementById("cfgHolidayService")?.checked || false;
    const configPayload = {
      ...unstructuredHours ? {} : { schedule_days: trainingScheduleDays() },
      doctor_name: document.getElementById("cfgDoctorName")?.value.trim() || void 0,
      doctor_cro: document.getElementById("cfgDoctorCro")?.value.trim() || void 0,
      payment_methods: document.getElementById("cfgPaymentMethods")?.value.trim() || void 0,
      insurance: document.getElementById("cfgInsurance")?.value.trim() || void 0,
      clinical_rules: document.getElementById("cfgClinicalRules")?.value.trim() || void 0,
      hours: document.getElementById("cfgHours")?.value.trim() || void 0,
      holiday_service: holidayService,
      delay_tolerance: document.getElementById("cfgDelayTolerance")?.value.trim() || void 0,
      address: document.getElementById("cfgAddress")?.value.trim() || void 0,
      parking: document.getElementById("cfgParking")?.value.trim() || void 0
    };
    try {
      const businessPayload = Object.fromEntries(
        Object.entries(configPayload).map(([key, value]) => [key, value === void 0 ? null : value])
      );
      const res = await configApi.saveBusiness(businessPayload);
      const data = await res.json();
      if (data.success) {
        const wsNameEl = document.getElementById("wsEditName");
        if (wsNameEl && wsNameEl.value.trim()) {
          try {
            const wsRes = await fetch("/api/workspace/settings", {
              method: "PATCH",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                name: wsNameEl.value.trim(),
                modules: {
                  agenda: true,
                  tracking: true,
                  crm: true,
                  followup: true,
                  health: document.getElementById("wsEditHealth")?.checked ?? false
                }
              })
            });
            if (wsRes.ok) {
              const topBadge = document.getElementById("topClinicNameBadge");
              if (topBadge) topBadge.innerText = wsNameEl.value.trim();
            }
          } catch (_) {
          }
        }
        await loadOnboarding();
        dashboardState.currentConfig = data.config;
        if (data.config.clinic_name) {
          document.getElementById("topClinicNameBadge").innerText = data.config.clinic_name;
        }
        updateCrucialTrainingLockUI();
        updateTrainingValidationHighlights();
        if (isCrucialTrainingComplete()) {
          showToast("Dados do neg\xF3cio salvos.", "emerald");
        } else {
          showToast("Salvo! Confira os dados b\xE1sicos antes de ativar a IA.", "amber");
          const mainConfig = document.getElementById("viewWorkspaceSettings");
          if (mainConfig) mainConfig.scrollTo({ top: 0, behavior: "smooth" });
        }
      } else {
        window.pazoUI.formError(form, data.error || "N\xE3o foi poss\xEDvel salvar os dados do neg\xF3cio.");
      }
    } catch (err) {
      window.pazoUI.formError(form, err.message || "N\xE3o foi poss\xEDvel salvar os dados do neg\xF3cio.");
    } finally {
      if (btnText) btnText.innerText = "Salvar dados do neg\xF3cio";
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
    const payEl = el("cfgPaymentMethods");
    if (payEl) payEl.value = config.payment_methods || "";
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
    if (document.getElementById("trainingPayments")) {
      const installments = ["At\xE9 2x", "At\xE9 3x", "At\xE9 6x", "At\xE9 10x", "At\xE9 12x", "At\xE9 18x", "At\xE9 24x"];
      const payment = config.payment_methods || "", install = installments.find((v) => payment.includes("Parcelamento no Cart\xE3o (" + v + ")"));
      renderTrainingChecks("trainingPayments", ["Pix", "Dinheiro", "Cart\xE3o de D\xE9bito", "Cart\xE3o de Cr\xE9dito \xE0 vista", "Parcelamento no Cart\xE3o"], payment.replace(/Parcelamento no Cartão \(Até \d+x\)/, "Parcelamento no Cart\xE3o"), "cfgPaymentMethods");
      const paymentContainer = document.getElementById("trainingPayments");
      if (paymentContainer) {
        const label = document.createElement("label");
        label.textContent = "Parcelas ";
        const select = document.createElement("select");
        select.id = "trainingInstallments";
        select.innerHTML = installments.map((v) => "<option" + (v === (install || "At\xE9 3x") ? " selected" : "") + ">" + v + "</option>").join("");
        select.value = install || "At\xE9 3x";
        label.append(select);
        paymentContainer.append(label);
        const syncPayment = () => {
          select.disabled = ![...paymentContainer.querySelectorAll("input")].some((el2) => el2.checked && el2.value === "Parcelamento no Cart\xE3o");
          const cfgPay = document.getElementById("cfgPaymentMethods");
          if (cfgPay) cfgPay.value = [...paymentContainer.querySelectorAll("input")].filter((el2) => el2.checked).map((el2) => el2.value === "Parcelamento no Cart\xE3o" ? el2.value + " (" + select.value + ")" : el2.value).join(" | ");
          window.pazoUI?.refresh();
        };
        paymentContainer.onchange = syncPayment;
        select.disabled = ![...paymentContainer.querySelectorAll("input")].some((el2) => el2.checked && el2.value === "Parcelamento no Cart\xE3o");
      }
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
  Object.assign(window, { getMissingListFromConfig, isCrucialTrainingComplete, goToTrainingAndHighlightMissing, updateTrainingValidationHighlights, updateCrucialTrainingLockUI, loadClinicConfig, saveBusinessConfig, trainingScheduleDays, syncTrainingSchedule, renderTrainingSchedule, loadStructuredTraining });
})();
