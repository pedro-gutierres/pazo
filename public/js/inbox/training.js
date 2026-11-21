"use strict";
(() => {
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

  // src/dashboard-navigation.ts
  function simulationTab(channel) {
    return "painel/simular/" + channel;
  }

  // src/client/config-api.ts
  var business = "/api/business/config";
  var channelPath = (channel) => `/api/channels/${channel}/config`;
  var patch = (url, value) => fetch(url, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(value)
  });
  var configApi = {
    business: () => fetch(business),
    channel: (channel) => fetch(channelPath(channel)),
    saveBusiness: (value) => patch(business, value),
    saveChannel: (channel, value) => patch(channelPath(channel), value)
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

  // src/channel-config.ts
  var playbookLimits = { qualification_questions: 10, objections: 20, faq_items: 30 };

  // src/client/studio-fields.ts
  var groups = [
    { key: "qualification_questions", fields: ["Pergunta de qualifica\xE7\xE3o"] },
    { key: "objections", fields: ["Obje\xE7\xE3o do contato", "Resposta sugerida"] },
    { key: "faq_items", fields: ["Pergunta frequente", "Resposta"] }
  ];
  function playbookList(key) {
    return document.querySelector(`[data-playbook-list="${key}"]`);
  }
  function addPlaybookRow(key, values = []) {
    const list = playbookList(key);
    const group = groups.find((item) => item.key === key);
    if (!list || !group || list.childElementCount >= playbookLimits[key]) return;
    const row = document.createElement("div");
    row.className = "rounded-xl border border-neutral-500/20 p-3 space-y-2";
    group.fields.forEach((caption, index) => {
      const label = document.createElement("label");
      label.className = "pazo-field";
      label.textContent = caption;
      const field = document.createElement("textarea");
      field.rows = index === 0 ? 1 : 2;
      field.maxLength = index === 0 ? 300 : 1e3;
      field.value = values[index] || "";
      label.append(field);
      row.append(label);
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "pazo-text-button";
    remove.textContent = "Remover";
    const add = list.parentElement?.querySelector("[data-playbook-add]");
    remove.addEventListener("click", () => {
      row.remove();
      if (add) add.disabled = false;
    });
    row.append(remove);
    list.append(row);
    if (add) add.disabled = list.childElementCount >= playbookLimits[key];
    return row.querySelector("textarea");
  }
  function loadPlaybook(config) {
    for (const { key } of groups) {
      const list = playbookList(key);
      if (!list) continue;
      list.replaceChildren();
      const add = list.parentElement?.querySelector("[data-playbook-add]");
      if (add) add.disabled = false;
    }
    for (const question of config.qualification_questions || []) addPlaybookRow("qualification_questions", [question]);
    for (const item of config.objections || []) addPlaybookRow("objections", [item.trigger, item.response]);
    for (const item of config.faq_items || []) addPlaybookRow("faq_items", [item.question, item.answer]);
  }
  function readPlaybook() {
    function read(key) {
      const list = playbookList(key);
      if (!list) return void 0;
      return [...list.children].map((row) => {
        const fields = [...row.querySelectorAll("textarea")];
        const values = fields.map((field) => field.value.trim());
        if (values.some(Boolean) && values.some((value) => !value)) {
          const section = list.closest("details");
          if (section) section.open = true;
          fields[values.indexOf("")].focus();
          throw new Error("Preencha os dois campos ou remova a linha do playbook.");
        }
        return values;
      }).filter((values) => values.some(Boolean));
    }
    return {
      qualification_questions: read("qualification_questions")?.map(([question]) => question),
      objections: read("objections")?.map(([trigger, response]) => ({ trigger, response })),
      faq_items: read("faq_items")?.map(([question, answer]) => ({ question, answer }))
    };
  }
  var objective = document.getElementById("cfgObjective");
  var conversion = document.getElementById("cfgConversionUrl");
  var delay = document.getElementById("cfgResponseDelay");
  var split = document.getElementById("cfgSplitMessages");
  var studioTextFields = {
    conversion_url: conversion,
    conversion_guidance: document.getElementById("cfgConversionGuidance"),
    handoff_rules: document.getElementById("cfgHandoffRules"),
    advanced_prompt: document.getElementById("cfgAdvancedPrompt"),
    voice_id: document.getElementById("cfgVoiceId")
  };
  function updateObjectiveFields() {
    const selected = objective?.value;
    if (conversion) conversion.disabled = selected !== "sell_link";
    for (const field of document.querySelectorAll("[data-attendance-objective]")) {
      field.classList.toggle("hidden", field.dataset.attendanceObjective !== selected);
    }
  }
  var presets = Array.from(document.querySelectorAll("[data-response-delay]"));
  function updatePresets() {
    for (const button of presets) button.setAttribute("aria-pressed", String(button.dataset.responseDelay === delay?.value));
  }
  function loadStudioChannel(config, savedObjective) {
    if (objective) objective.value = savedObjective || "";
    for (const [key, field] of Object.entries(studioTextFields)) {
      if (field) field.value = config[key] || "";
    }
    if (delay) delay.value = String(config.response_delay_seconds ?? 90);
    if (split) split.checked = config.split_messages === true;
    updateObjectiveFields();
    updatePresets();
  }
  function readStudioChannel() {
    if (!objective || !delay || !split) return {};
    return {
      objective: objective.value || null,
      response_delay_seconds: delay.valueAsNumber,
      split_messages: split.checked,
      ...Object.fromEntries(Object.entries(studioTextFields).map(([key, field]) => [key, field?.value.trim() || null]))
    };
  }
  for (const { key } of groups) {
    document.querySelector(`[data-playbook-add="${key}"]`)?.addEventListener("click", () => addPlaybookRow(key)?.focus());
  }
  objective?.addEventListener("change", updateObjectiveFields);
  delay?.addEventListener("input", updatePresets);
  for (const button of presets) {
    button.addEventListener("click", () => {
      if (delay) delay.value = button.dataset.responseDelay || "90";
      updatePresets();
    });
  }

  // src/client/training-page.ts
  function requiresSchedulingData(channel) {
    const channels = currentAccess?.channels;
    if (!channels) return currentAccess?.modules?.agenda !== false;
    return channel ? channels[channel].requires_agenda : Object.values(channels).some((item) => item.requires_agenda);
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
    const agenda = requiresSchedulingData();
    const draft = {
      ...dashboardState.currentConfig,
      clinic_name: "Neg\xF3cio",
      hours: document.getElementById("cfgHours")?.value,
      procedure_items: readOfferRows()
    };
    const missing = getMissingListFromConfig(draft, agenda);
    const savedComplete = getMissingListFromConfig(dashboardState.currentConfig, agenda).length === 0 && isCrucialTrainingComplete();
    banner.hidden = missing.length === 0 && savedComplete;
    banner.textContent = missing.length ? "Preencha para configurar o atendimento: " + missing.join(" e ") + "." : savedComplete ? "" : "Salve os dados do neg\xF3cio para continuar.";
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
  function normalizeCategory(category) {
    if (!category) return "";
    const trimmed = category.trim();
    if (trimmed === "odonto") return "Odontologia";
    if (trimmed === "estetica") return "Est\xE9tica";
    if (trimmed === "general") return "";
    return trimmed;
  }
  function createProcedureRowHtml(proc, category = "") {
    const isChecked = proc.checked !== false;
    const name = proc.name || "";
    const duration = proc.duration || "";
    const price = proc.price || "";
    const note = proc.note || "";
    const cat = normalizeCategory(proc.category || category);
    const kind = proc.kind || "service";
    return `
        <div class="proc-row flex flex-col md:flex-row md:items-start gap-2.5 p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200 dark:border-neutral-700/60 hover:border-neutral-300 dark:hover:border-neutral-600 transition" data-category="${escapeHtml(cat)}">
          <!-- Checkbox + Nome + Categoria -->
          <div class="flex items-start gap-2 md:w-5/12 min-w-0 md:pt-1.5">
            <input type="checkbox" class="proc-checkbox rounded text-[var(--pazo-accent)] focus:ring-0 w-4 h-4 shrink-0 cursor-pointer mt-0.5" ${isChecked ? "checked" : ""}>
            <div class="w-full space-y-1.5">
              <input type="text" class="proc-name w-full bg-transparent font-bold text-xs text-neutral-800 dark:text-neutral-100 border-b border-transparent hover:border-neutral-300 focus:border-[var(--pazo-accent)] focus:outline-none px-1" value="${escapeHtml(name)}" placeholder="Nome do servi\xE7o ou oferta">
              <select class="proc-kind" aria-label="Tipo da oferta">
                <option value="service"${kind === "service" ? " selected" : ""}>Servi\xE7o</option>
                <option value="physical"${kind === "physical" ? " selected" : ""}>Produto f\xEDsico</option>
                <option value="digital"${kind === "digital" ? " selected" : ""}>Produto digital</option>
              </select>
              <input type="text" class="proc-category w-full px-2 py-1 text-[11px] bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-neutral-700 dark:text-neutral-300 placeholder-neutral-400 focus:outline-none focus:border-[var(--pazo-accent)]" placeholder="Categoria (opcional, ex: Odontologia)" value="${escapeHtml(cat)}">
            </div>
          </div>
          
          <!-- Dura\xE7\xE3o e Pre\xE7o -->
          <div class="md:w-3/12 flex flex-col gap-1.5 md:pt-0.5">
            <div class="${currentAccess?.modules?.agenda === false || kind !== "service" ? "hidden" : ""}" data-offer-duration>
              <select class="proc-duration" data-duration="${escapeHtml(duration)}" aria-label="Dura\xE7\xE3o do servi\xE7o">${trainingOptions(TRAINING_DURATIONS, duration, "Selecione a dura\xE7\xE3o")}</select>
            </div>
            <input type="text" class="proc-price w-full px-2.5 py-1.5 text-xs bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-neutral-800 dark:text-neutral-200 placeholder-neutral-400 focus:outline-none focus:border-[var(--pazo-accent)]" placeholder="Pre\xE7o (ex: R$ 250 ou A partir de...)" value="${escapeHtml(price)}">
          </div>

          <!-- Observa\xE7\xF5es (3 linhas) + Remover -->
          <div class="flex-1 flex items-start gap-2">
            <textarea rows="3" maxlength="500" aria-label="Descri\xE7\xE3o da oferta" class="proc-note w-full px-3 py-1.5 text-xs bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-neutral-800 dark:text-neutral-200 placeholder-neutral-400 focus:outline-none focus:border-[var(--pazo-accent)] leading-relaxed resize-none" placeholder="${offerDescriptionHint(kind)}">${escapeHtml(note)}</textarea>
            <button type="button" data-remove-offer class="p-1.5 text-neutral-400 hover:text-rose-500 rounded-lg transition shrink-0 md:mt-1" aria-label="Remover oferta">
              <i class="fa-regular fa-trash-can text-xs"></i>
            </button>
          </div>
        </div>
      `;
  }
  function offerDescriptionHint(kind) {
    if (kind === "physical") return "Descreva o produto, a entrega ou a retirada.";
    if (kind === "digital") return "Descreva o produto e como a pessoa recebe acesso.";
    return "Descreva o servi\xE7o e como ele funciona.";
  }
  function addNewProcedureRow(category = "") {
    const container = document.getElementById("generalServicesList");
    if (!container) return;
    const newRowHtml = createProcedureRowHtml({ name: "", checked: true, duration: "", price: "", note: "", category }, category);
    container.insertAdjacentHTML("beforeend", newRowHtml);
    syncTrainingDurations();
    updateTrainingValidationHighlights();
    const rows = container.querySelectorAll(".proc-row");
    const lastRow = rows[rows.length - 1];
    if (lastRow) {
      const inputName = lastRow.querySelector(".proc-name");
      if (inputName) inputName.focus();
    }
  }
  function removeProcedureRow(btn) {
    const row = btn.closest(".proc-row");
    if (row) row.remove();
    updateTrainingValidationHighlights();
  }
  function renderProceduresLists(savedItems = []) {
    const container = document.getElementById("generalServicesList");
    if (!container) return;
    container.parentElement?.classList.remove("hidden");
    const items = Array.isArray(savedItems) ? savedItems : [];
    container.innerHTML = items.map((item) => createProcedureRowHtml(item, item.category || "")).join("");
    syncTrainingDurations();
    updateTrainingValidationHighlights();
  }
  var studioChannel = "whatsapp";
  var studioLoad = 0;
  function renderStudioAttendance(attendance, savedObjective) {
    loadStudioChannel(attendance, savedObjective);
    document.getElementById("cfgTone").value = attendance.tone || "acolhedor";
    document.getElementById("cfgPricesNote").value = attendance.prices_note || "";
    document.getElementById("cfgVoiceReplies").checked = Boolean(attendance.voice_replies);
    document.getElementById("cfgSendSecondaryContact").checked = Boolean(attendance.send_secondary_contact_on_finish);
    const voice = document.getElementById("studioVoiceOptions");
    if (voice) voice.hidden = studioChannel === "instagram";
    const toneHeading = document.getElementById("studioToneHeading");
    if (toneHeading) toneHeading.textContent = studioChannel === "instagram" ? "Tom da conversa" : "Tom e resposta por voz";
    for (const [id, key] of [["cfgMessageStyle", "message_style"], ["cfgEmojiStyle", "emoji_style"], ["cfgBookingGuidance", "booking_guidance"], ["cfgChannelInstructions", "custom_instructions"]]) {
      const el = document.getElementById(id);
      if (el) el.value = attendance[key] || "";
    }
    for (const [name, value] of [["unfilledFallbackRadio", attendance.unfilled_fallback], ["priceStrategyRadio", attendance.price_strategy]]) {
      for (const radio of document.getElementsByName(name)) radio.checked = radio.value === (value || "avaliacao");
    }
  }
  async function loadChannelConfig(channel) {
    const revision = ++studioLoad;
    const button = document.getElementById("btnSaveConfig");
    const status = document.getElementById("studioChannelStatus");
    const form = document.getElementById("clinicConfigForm");
    button.disabled = true;
    form.hidden = true;
    status.hidden = false;
    status.textContent = "Carregando atendimento\u2026";
    try {
      const response = await configApi.channel(channel);
      const data = await response.json();
      if (revision !== studioLoad) return;
      if (!response.ok) throw new Error(data.error || "N\xE3o foi poss\xEDvel carregar o canal.");
      studioChannel = channel;
      dashboardState.currentConfig = {
        ...dashboardState.currentConfig,
        channels: { ...dashboardState.currentConfig?.channels, [channel]: data.config }
      };
      renderStudioAttendance(data.config, data.savedObjective);
      form.hidden = false;
      button.disabled = false;
      status.hidden = true;
    } catch {
      if (revision !== studioLoad) return;
      status.textContent = "N\xE3o foi poss\xEDvel carregar os par\xE2metros deste canal. Reabra a p\xE1gina para tentar novamente.";
    }
  }
  async function loadClinicConfig() {
    try {
      const response = await configApi.business();
      if (!response.ok) throw new Error("N\xE3o foi poss\xEDvel carregar os dados do neg\xF3cio.");
      const data = await response.json();
      dashboardState.currentConfig = data.config || {};
      loadPlaybook(dashboardState.currentConfig);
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
      renderProceduresLists(dashboardState.currentConfig.procedure_items);
      loadStructuredTraining(dashboardState.currentConfig);
      updateCrucialTrainingLockUI();
      updateTrainingValidationHighlights();
    } catch (err) {
      console.error("Erro ao carregar configura\xE7\xF5es da cl\xEDnica:", err);
    }
  }
  function readOfferRows() {
    return [...document.querySelectorAll(".proc-row")].flatMap((row) => {
      const value = (selector) => {
        const field = row.querySelector(selector);
        return field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement ? field.value.trim() : "";
      };
      const name = value(".proc-name");
      if (!name) return [];
      const kind = value(".proc-kind");
      const active = row.querySelector(".proc-checkbox");
      return [{
        name,
        kind,
        checked: active instanceof HTMLInputElement && active.checked,
        duration: kind === "service" ? value(".proc-duration") || void 0 : void 0,
        price: value(".proc-price") || void 0,
        note: value(".proc-note") || void 0,
        category: value(".proc-category") || void 0
      }];
    });
  }
  async function saveBusinessConfig() {
    if (!unstructuredHours && trainingScheduleDays().some((d) => d.enabled && d.startHour + ":" + d.startMinute >= d.endHour + ":" + d.endMinute)) return showToast("Revise os hor\xE1rios: o t\xE9rmino deve ser depois do in\xEDcio.", "amber");
    const btn = document.getElementById("btnSaveBusinessConfig");
    const btnText = document.getElementById("btnSaveBusinessConfigText");
    if (btnText) btnText.innerText = "Salvando neg\xF3cio...";
    if (btn) btn.disabled = true;
    const procedureItems = readOfferRows().length > 0 ? readOfferRows() : dashboardState.currentConfig?.procedure_items || [];
    const holidayService = document.getElementById("cfgHolidayService")?.checked || false;
    const configPayload = {
      ...unstructuredHours ? {} : { schedule_days: trainingScheduleDays() },
      doctor_name: document.getElementById("cfgDoctorName")?.value.trim() || void 0,
      doctor_cro: document.getElementById("cfgDoctorCro")?.value.trim() || void 0,
      procedure_items: procedureItems,
      procedures: procedureItems.filter((p) => p.checked && p.name).map((p) => p.name),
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
        alert("Erro ao salvar: " + (data.error || "Tente novamente"));
      }
    } catch (err) {
      showToast(err.message || "N\xE3o foi poss\xEDvel salvar os dados do neg\xF3cio.", "rose");
    } finally {
      if (btnText) btnText.innerText = "Salvar dados do neg\xF3cio";
      if (btn) btn.disabled = false;
    }
  }
  async function saveOffersConfig() {
    const btn = document.getElementById("btnSaveOffersConfig");
    const btnText = document.getElementById("btnSaveOffersConfigText");
    if (btnText) btnText.innerText = "Salvando ofertas...";
    if (btn) btn.disabled = true;
    const procedureItems = readOfferRows();
    const payload = {
      procedure_items: procedureItems,
      procedures: procedureItems.filter((p) => p.checked && p.name).map((p) => p.name)
    };
    try {
      const res = await configApi.saveBusiness(payload);
      const data = await res.json();
      if (data.success) {
        await loadOnboarding();
        dashboardState.currentConfig = data.config;
        renderProceduresLists(dashboardState.currentConfig.procedure_items);
        updateCrucialTrainingLockUI();
        updateTrainingValidationHighlights();
        showToast("Ofertas e produtos salvos com sucesso.", "emerald");
      } else {
        alert("Erro ao salvar: " + (data.error || "Tente novamente"));
      }
    } catch (err) {
      showToast(err.message || "N\xE3o foi poss\xEDvel salvar as ofertas e produtos.", "rose");
    } finally {
      if (btnText) btnText.innerText = "Salvar ofertas e produtos";
      if (btn) btn.disabled = false;
    }
  }
  async function saveAttendanceBaseConfig() {
    const btn = document.getElementById("btnSaveAttendanceBase");
    const btnText = document.getElementById("btnSaveAttendanceBaseText");
    if (btnText) btnText.innerText = "Salvando base...";
    if (btn) btn.disabled = true;
    try {
      const payload = readPlaybook();
      const businessPayload = Object.fromEntries(
        Object.entries(payload).map(([key, value]) => [key, value === void 0 ? null : value])
      );
      const res = await configApi.saveBusiness(businessPayload);
      const data = await res.json();
      if (data.success) {
        dashboardState.currentConfig = data.config;
        loadPlaybook(dashboardState.currentConfig);
        showToast("Base de atendimento salva com sucesso.", "emerald");
      } else {
        alert("Erro ao salvar: " + (data.error || "Tente novamente"));
      }
    } catch (err) {
      showToast(err.message || "N\xE3o foi poss\xEDvel salvar a base de atendimento.", "rose");
    } finally {
      if (btnText) btnText.innerText = "Salvar base de atendimento";
      if (btn) btn.disabled = false;
    }
  }
  async function saveClinicConfig() {
    const btn = document.getElementById("btnSaveConfig");
    if (btn?.disabled) return;
    const channel = studioChannel;
    const revision = studioLoad;
    if (btn) btn.disabled = true;
    const selected = (name) => [...document.getElementsByName(name)].find((r) => r.checked)?.value;
    const patch2 = {
      ...readStudioChannel(),
      tone: document.getElementById("cfgTone").value,
      ...channel === "whatsapp" ? { voice_replies: document.getElementById("cfgVoiceReplies").checked } : {},
      price_strategy: selected("priceStrategyRadio") || "avaliacao",
      prices_note: document.getElementById("cfgPricesNote").value.trim(),
      unfilled_fallback: selected("unfilledFallbackRadio") || "avaliacao",
      send_secondary_contact_on_finish: document.getElementById("cfgSendSecondaryContact").checked,
      message_style: document.getElementById("cfgMessageStyle").value.trim(),
      emoji_style: document.getElementById("cfgEmojiStyle").value.trim(),
      booking_guidance: document.getElementById("cfgBookingGuidance").value.trim(),
      custom_instructions: document.getElementById("cfgChannelInstructions").value.trim()
    };
    try {
      if (channel === "instagram") delete patch2.voice_id;
      const res = await configApi.saveChannel(channel, patch2);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "N\xE3o foi poss\xEDvel salvar os par\xE2metros.");
      dashboardState.currentConfig = { ...dashboardState.currentConfig, channels: { ...dashboardState.currentConfig?.channels, [channel]: data.config } };
      await loadOnboarding();
      showToast("Par\xE2metros do canal salvos.", "emerald");
    } catch (err) {
      showToast(err.message, "rose");
    } finally {
      if (btn && revision === studioLoad) btn.disabled = false;
    }
  }
  var TRAINING_DURATIONS = ["15 min", "20 min", "30 min", "40 min", "45 min", "50 min", "1h", "1h 15min", "1h 30min", "2h", "2h 30min", "3h", "4h"];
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
  function syncTrainingDurations() {
    for (const select of document.querySelectorAll(".proc-duration")) if (!select.dataset.initialized) {
      select.value = select.dataset.duration || "";
      select.dataset.initialized = "1";
    }
  }
  document.getElementById("clinicConfigForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    saveClinicConfig();
  });
  document.getElementById("offersConfigForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    saveOffersConfig();
  });
  document.getElementById("viewConfig")?.addEventListener("click", (event) => {
    if (event.target.closest('[data-config-nav="simulation"]')) selectNavigationTab(simulationTab(studioChannel));
  });
  document.getElementById("addBusinessOffer")?.addEventListener("click", () => addNewProcedureRow());
  document.getElementById("generalServicesList")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-offer]");
    if (button) removeProcedureRow(button);
  });
  document.getElementById("generalServicesList")?.addEventListener("change", (event) => {
    if (!event.target.matches(".proc-kind")) return;
    const row = event.target.closest(".proc-row");
    const kind = event.target.value;
    row.querySelector("[data-offer-duration]").classList.toggle("hidden", kind !== "service" || currentAccess?.modules?.agenda === false);
    row.querySelector(".proc-note").placeholder = offerDescriptionHint(kind);
  });
  Object.assign(window, { getMissingListFromConfig, isCrucialTrainingComplete, goToTrainingAndHighlightMissing, updateTrainingValidationHighlights, updateCrucialTrainingLockUI, renderProceduresLists, loadClinicConfig, loadChannelConfig, saveBusinessConfig, saveOffersConfig, saveAttendanceBaseConfig, saveClinicConfig, trainingScheduleDays, syncTrainingSchedule, renderTrainingSchedule, loadStructuredTraining, syncTrainingDurations });
})();
