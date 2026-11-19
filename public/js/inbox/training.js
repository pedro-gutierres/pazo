"use strict";
(() => {
  // src/client/config-api.ts
  var business = "/api/business/config";
  var whatsapp = "/api/channels/whatsapp/config";
  var patch = (url, value) => fetch(url, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(value)
  });
  var configApi = {
    business: () => fetch(business),
    whatsapp: () => fetch(whatsapp),
    saveBusiness: (value) => patch(business, value),
    saveWhatsapp: (value) => patch(whatsapp, value)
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

  // src/client/training-page.ts
  function getMissingListFromConfig(cfg) {
    const missing = [];
    if (!cfg || !cfg.clinic_name || !cfg.clinic_name.trim()) {
      missing.push("Nome do neg\xF3cio");
    }
    if (!cfg || !cfg.initial_consultation || !cfg.initial_consultation.duration || !cfg.initial_consultation.duration.trim()) {
      missing.push("Dura\xE7\xE3o da primeira avalia\xE7\xE3o");
    }
    if (!cfg || !Array.isArray(cfg.procedure_items)) {
      missing.push("Servi\xE7os e dura\xE7\xF5es");
    } else {
      const activeItems = cfg.procedure_items.filter((p) => p.checked !== false);
      if (activeItems.length === 0) {
        missing.push("Ao menos um servi\xE7o com dura\xE7\xE3o");
      } else {
        const invalidCount = activeItems.filter((p) => !p.name || !p.name.trim() || !p.duration || !p.duration.trim()).length;
        if (invalidCount > 0) {
          missing.push(invalidCount + " procedimento(s) selecionado(s) sem Nome ou Tempo de Dura\xE7\xE3o");
        }
      }
    }
    if (!cfg || !cfg.hours || !cfg.hours.trim()) {
      missing.push("Dias e hor\xE1rios de atendimento");
    }
    return missing;
  }
  function isCrucialTrainingComplete() {
    return getMissingListFromConfig(dashboardState.currentConfig).length === 0;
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
    const missingLive = [];
    const clinicNameEl = document.getElementById("cfgClinicName");
    const lblClinicName = document.getElementById("lblCfgClinicName");
    const badgeClinicName = document.getElementById("badgeCfgClinicName");
    const errClinicName = document.getElementById("errCfgClinicName");
    const hasClinicName = !!(clinicNameEl && clinicNameEl.value.trim());
    if (clinicNameEl) {
      if (!hasClinicName) {
        clinicNameEl.classList.add("border-2", "border-rose-500", "ring-2", "ring-rose-500/20", "bg-rose-50/50", "dark:bg-rose-950/30");
        clinicNameEl.classList.remove("border", "border-neutral-200", "dark:border-neutral-700/60", "bg-neutral-50", "dark:bg-neutral-800/80");
        if (lblClinicName) {
          lblClinicName.classList.add("text-rose-600", "dark:text-rose-400");
          lblClinicName.classList.remove("text-neutral-700", "dark:text-neutral-300");
        }
        if (badgeClinicName) {
          badgeClinicName.className = "px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-rose-600 text-white";
          badgeClinicName.innerText = "Obrigat\xF3rio";
        }
        if (errClinicName) {
          errClinicName.innerText = "informe o nome oficial da cl\xEDnica.";
          errClinicName.classList.remove("hidden");
        }
        missingLive.push({ action: "scrollToMissingField('cfgClinicName')", label: "Nome do neg\xF3cio" });
      } else {
        clinicNameEl.classList.remove("border-2", "border-rose-500", "ring-2", "ring-rose-500/20", "bg-rose-50/50", "dark:bg-rose-950/30");
        clinicNameEl.classList.add("border", "border-neutral-200", "dark:border-neutral-700/60", "bg-neutral-50", "dark:bg-neutral-800/80");
        if (lblClinicName) {
          lblClinicName.classList.remove("text-rose-600", "dark:text-rose-400");
          lblClinicName.classList.add("text-neutral-700", "dark:text-neutral-300");
        }
        if (badgeClinicName) {
          badgeClinicName.className = "px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-neutral-500/15 text-neutral-700 dark:text-neutral-400";
          badgeClinicName.innerText = "\u2713 Preenchido";
        }
        if (errClinicName) errClinicName.classList.add("hidden");
      }
    }
    const initDurEl = document.getElementById("cfgInitEvalDuration");
    const cardInitContainer = document.getElementById("cardInitEvalContainer");
    const lblInitDur = document.getElementById("lblCfgInitEvalDuration");
    const badgeInitDur = document.getElementById("badgeCfgInitEvalDuration");
    const errInitDur = document.getElementById("errCfgInitEvalDuration");
    const hasInitDur = !!(initDurEl && initDurEl.value.trim());
    if (initDurEl) {
      if (!hasInitDur) {
        initDurEl.classList.add("border-2", "border-rose-500", "ring-2", "ring-rose-500/20", "bg-rose-50/60", "dark:bg-rose-950/30");
        initDurEl.classList.remove("border", "border-neutral-200", "dark:border-neutral-700", "bg-white", "dark:bg-neutral-800");
        if (cardInitContainer) {
          cardInitContainer.classList.add("border-rose-500", "bg-rose-50/40", "dark:bg-rose-950/20");
          cardInitContainer.classList.remove("border-neutral-500/30", "bg-neutral-50/40", "dark:bg-neutral-950/20");
        }
        if (lblInitDur) {
          lblInitDur.classList.add("text-rose-600", "dark:text-rose-400");
          lblInitDur.classList.remove("text-neutral-700", "dark:text-neutral-300");
        }
        if (badgeInitDur) {
          badgeInitDur.className = "px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-rose-600 text-white";
          badgeInitDur.innerText = "Obrigat\xF3rio";
        }
        if (errInitDur) {
          errInitDur.innerText = "informe o tempo da Avalia\xE7\xE3o Inicial (ex: 30 min).";
          errInitDur.classList.remove("hidden");
        }
        missingLive.push({ action: "scrollToMissingField('cfgInitEvalDuration')", label: "Dura\xE7\xE3o da primeira avalia\xE7\xE3o / Consulta" });
      } else {
        initDurEl.classList.remove("border-2", "border-rose-500", "ring-2", "ring-rose-500/20", "bg-rose-50/60", "dark:bg-rose-950/30");
        initDurEl.classList.add("border", "border-neutral-200", "dark:border-neutral-700", "bg-white", "dark:bg-neutral-800");
        if (cardInitContainer) {
          cardInitContainer.classList.remove("border-rose-500", "bg-rose-50/40", "dark:bg-rose-950/20");
          cardInitContainer.classList.add("border-neutral-500/30", "bg-neutral-50/40", "dark:bg-neutral-950/20");
        }
        if (lblInitDur) {
          lblInitDur.classList.remove("text-rose-600", "dark:text-rose-400");
          lblInitDur.classList.add("text-neutral-700", "dark:text-neutral-300");
        }
        if (badgeInitDur) {
          badgeInitDur.className = "px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-neutral-500/15 text-neutral-700 dark:text-neutral-400";
          badgeInitDur.innerText = "\u2713 Preenchido";
        }
        if (errInitDur) errInitDur.classList.add("hidden");
      }
    }
    const procRows = document.querySelectorAll(".proc-row");
    let checkedProcCount = 0;
    let invalidProcCount = 0;
    procRows.forEach((row) => {
      const cb = row.querySelector(".proc-checkbox");
      const nameEl = row.querySelector(".proc-name");
      const durEl = row.querySelector(".proc-duration");
      const nameErrEl = row.querySelector(".proc-name-err");
      const durErrEl = row.querySelector(".proc-duration-err");
      const isChecked = !!(cb && cb.checked) && trainingCategoryEnabled(row.dataset.category);
      if (isChecked) {
        checkedProcCount++;
        const hasName = !!(nameEl && nameEl.value.trim());
        const hasDur = !!(durEl && durEl.value.trim());
        if (!hasName || !hasDur) {
          invalidProcCount++;
          row.classList.add("border-2", "border-rose-500", "bg-rose-50/50", "dark:bg-rose-950/30");
          row.classList.remove("border", "border-neutral-200", "dark:border-neutral-700/60", "bg-neutral-50", "dark:bg-neutral-800/40");
        } else {
          row.classList.remove("border-2", "border-rose-500", "bg-rose-50/50", "dark:bg-rose-950/30");
          row.classList.add("border", "border-neutral-200", "dark:border-neutral-700/60", "bg-neutral-50", "dark:bg-neutral-800/40");
        }
        if (nameEl) {
          if (!hasName) {
            nameEl.classList.add("border-b-2", "border-rose-500", "text-rose-700", "dark:text-rose-300");
            if (nameErrEl) nameErrEl.classList.remove("hidden");
          } else {
            nameEl.classList.remove("border-b-2", "border-rose-500", "text-rose-700", "dark:text-rose-300");
            if (nameErrEl) nameErrEl.classList.add("hidden");
          }
        }
        if (durEl) {
          if (!hasDur) {
            durEl.classList.add("border-2", "border-rose-500", "ring-2", "ring-rose-500/20", "bg-rose-50", "dark:bg-rose-950/40");
            durEl.classList.remove("border", "border-neutral-200", "dark:border-neutral-700", "bg-white", "dark:bg-neutral-800");
            if (durErrEl) durErrEl.classList.remove("hidden");
          } else {
            durEl.classList.remove("border-2", "border-rose-500", "ring-2", "ring-rose-500/20", "bg-rose-50", "dark:bg-rose-950/40");
            durEl.classList.add("border", "border-neutral-200", "dark:border-neutral-700", "bg-white", "dark:bg-neutral-800");
            if (durErrEl) durErrEl.classList.add("hidden");
          }
        }
      } else {
        row.classList.remove("border-2", "border-rose-500", "bg-rose-50/50", "dark:bg-rose-950/30");
        row.classList.add("border", "border-neutral-200", "dark:border-neutral-700/60", "bg-neutral-50", "dark:bg-neutral-800/40");
        if (nameEl) nameEl.classList.remove("border-b-2", "border-rose-500", "text-rose-700", "dark:text-rose-300");
        if (durEl) {
          durEl.classList.remove("border-2", "border-rose-500", "ring-2", "ring-rose-500/20", "bg-rose-50", "dark:bg-rose-950/40");
          durEl.classList.add("border", "border-neutral-200", "dark:border-neutral-700", "bg-white", "dark:bg-neutral-800");
        }
        if (nameErrEl) nameErrEl.classList.add("hidden");
        if (durErrEl) durErrEl.classList.add("hidden");
      }
    });
    const procAlertEl = document.getElementById("proceduresCrucialAlert");
    if (procRows.length > 0 && checkedProcCount === 0) {
      if (procAlertEl) {
        procAlertEl.innerHTML = '<i class="fa-solid fa-triangle-exclamation text-rose-500 shrink-0"></i><span>Selecione (marque) pelo menos 1 procedimento oferecido pela cl\xEDnica com seu respectivo tempo de dura\xE7\xE3o.</span>';
        procAlertEl.classList.remove("hidden");
      }
      missingLive.push({ action: "scrollToMissingField('odontoList')", label: "Pelo menos 1 Procedimento marcado em Odonto ou Est\xE9tica" });
    } else if (invalidProcCount > 0) {
      if (procAlertEl) {
        procAlertEl.innerHTML = '<i class="fa-solid fa-triangle-exclamation text-rose-500 shrink-0"></i><span>Existem <strong>' + invalidProcCount + " procedimento(s) marcado(s) em vermelho</strong> sem Nome ou Tempo de Dura\xE7\xE3o. Preencha ou desmarque-os.</span>";
        procAlertEl.classList.remove("hidden");
      }
      missingLive.push({ action: "scrollToFirstInvalidProcedure()", label: invalidProcCount + " procedimento(s) selecionado(s) sem Nome ou Tempo de Dura\xE7\xE3o" });
    } else if (procAlertEl) {
      procAlertEl.classList.add("hidden");
    }
    const hoursEl = document.getElementById("cfgHours");
    const lblHours = document.getElementById("lblCfgHours");
    const badgeHours = document.getElementById("badgeCfgHours");
    const errHours = document.getElementById("errCfgHours");
    const hasHours = !!(hoursEl && hoursEl.value.trim());
    if (hoursEl) {
      if (!hasHours) {
        hoursEl.classList.add("border-2", "border-rose-500", "ring-2", "ring-rose-500/20", "bg-rose-50/50", "dark:bg-rose-950/30");
        hoursEl.classList.remove("border", "border-neutral-200", "dark:border-neutral-700/60", "bg-neutral-50", "dark:bg-neutral-800/80");
        if (lblHours) {
          lblHours.classList.add("text-rose-600", "dark:text-rose-400");
          lblHours.classList.remove("text-neutral-700", "dark:text-neutral-300");
        }
        if (badgeHours) {
          badgeHours.className = "px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-rose-600 text-white";
          badgeHours.innerText = "Obrigat\xF3rio";
        }
        if (errHours) {
          errHours.innerText = "informe os hor\xE1rios e dias em que a cl\xEDnica atende.";
          errHours.classList.remove("hidden");
        }
        missingLive.push({ action: "scrollToMissingField('cfgHours')", label: "Dias e hor\xE1rios de atendimento" });
      } else {
        hoursEl.classList.remove("border-2", "border-rose-500", "ring-2", "ring-rose-500/20", "bg-rose-50/50", "dark:bg-rose-950/30");
        hoursEl.classList.add("border", "border-neutral-200", "dark:border-neutral-700/60", "bg-neutral-50", "dark:bg-neutral-800/80");
        if (lblHours) {
          lblHours.classList.remove("text-rose-600", "dark:text-rose-400");
          lblHours.classList.add("text-neutral-700", "dark:text-neutral-300");
        }
        if (badgeHours) {
          badgeHours.className = "px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-neutral-500/15 text-neutral-700 dark:text-neutral-400";
          badgeHours.innerText = "\u2713 Preenchido";
        }
        if (errHours) errHours.classList.add("hidden");
      }
    }
    const statusBanner = document.getElementById("configCrucialStatusBanner");
    if (!statusBanner) return;
    const savedComplete = isCrucialTrainingComplete();
    statusBanner.classList.remove("hidden");
    statusBanner.className = "pazo-note";
    if (missingLive.length > 0) {
      statusBanner.innerHTML = '<b class="text-xs">Falta preencher o essencial</b><div class="pazo-missing-fields">' + missingLive.map((item) => '<button type="button" onclick="' + item.action + '">' + escapeHtml(item.label) + "</button>").join("") + "</div>";
    } else if (!savedComplete) {
      statusBanner.innerHTML = '<div class="flex flex-wrap justify-between items-center gap-3"><span>Informa\xE7\xF5es prontas. Salve os dados do neg\xF3cio para continuar.</span><button type="button" onclick="saveBusinessConfig()" class="pazo-text-button">Salvar dados</button></div>';
    } else {
      statusBanner.innerHTML = "<span>Informa\xE7\xF5es essenciais preenchidas. Salve as altera\xE7\xF5es para atualizar sua IA.</span>";
    }
  }
  function updateCrucialTrainingLockUI() {
    const missingSaved = getMissingListFromConfig(dashboardState.currentConfig);
    const complete = missingSaved.length === 0;
    const missingText = missingSaved.length > 0 ? "Complete em Configura\xE7\xF5es do Neg\xF3cio: " + missingSaved.join(" \u2022 ") + "." : "As informa\xE7\xF5es essenciais est\xE3o salvas.";
    const sidebarBadge = document.getElementById("sidebarAiGlobalBadge");
    if (sidebarBadge) {
      sidebarBadge.className = "hidden";
    }
    const chatBanner = document.getElementById("chatCrucialLockBanner");
    const chatDetails = document.getElementById("chatCrucialLockDetails");
    if (chatBanner) {
      if (complete) chatBanner.classList.add("hidden");
      else chatBanner.classList.remove("hidden");
    }
    if (chatDetails) {
      chatDetails.innerText = missingText;
    }
    const agendaBanner = document.getElementById("agendaCrucialLockBanner");
    const agendaDetails = document.getElementById("agendaCrucialLockDetails");
    if (agendaBanner) {
      if (complete) agendaBanner.classList.add("hidden");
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
  function createProcedureRowHtml(proc, category) {
    const isChecked = proc.checked !== false;
    const name = proc.name || "";
    const duration = proc.duration || "";
    const price = proc.price || "";
    const note = proc.note || "";
    return `
        <div class="proc-row flex flex-col md:flex-row md:items-start gap-2.5 p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200 dark:border-neutral-700/60 hover:border-neutral-300 dark:hover:border-neutral-600 transition" data-category="${category}">
          <!-- Checkbox + Nome -->
          <div class="flex items-start gap-2 md:w-5/12 min-w-0 md:pt-1.5">
            <input type="checkbox" class="proc-checkbox rounded text-[var(--pazo-accent)] focus:ring-0 w-4 h-4 shrink-0 cursor-pointer mt-0.5" ${isChecked ? "checked" : ""}>
            <div class="w-full">
              <input type="text" class="proc-name w-full bg-transparent font-bold text-xs text-neutral-800 dark:text-neutral-100 border-b border-transparent hover:border-neutral-300 focus:border-[var(--pazo-accent)] focus:outline-none px-1" value="${escapeHtml(name)}" placeholder="Nome do procedimento">
              <span class="proc-name-err hidden text-[10px] font-bold text-rose-600 dark:text-rose-400 mt-0.5 block">Informe o nome do procedimento!</span>
            </div>
          </div>
          
          <!-- Dura\xE7\xE3o e Pre\xE7o -->
          <div class="md:w-3/12 flex flex-col gap-1.5 md:pt-0.5">
            <div>
              <select class="proc-duration" data-duration="${escapeHtml(duration)}" aria-label="Dura\xE7\xE3o do procedimento">${trainingOptions(TRAINING_DURATIONS, duration, "Selecione a dura\xE7\xE3o")}</select>
              <span class="proc-duration-err hidden text-[10px] font-bold text-rose-600 dark:text-rose-400 mt-0.5 block">Informe a dura\xE7\xE3o.</span>
            </div>
            <input type="text" class="proc-price w-full px-2.5 py-1.5 text-xs bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-neutral-800 dark:text-neutral-200 placeholder-neutral-400 focus:outline-none focus:border-[var(--pazo-accent)]" placeholder="Pre\xE7o (ex: R$ 250 ou A partir de...)" value="${escapeHtml(price)}">
          </div>

          <!-- Observa\xE7\xF5es (3 linhas) + Remover -->
          <div class="flex-1 flex items-start gap-2">
            <textarea rows="3" class="proc-note w-full px-3 py-1.5 text-xs bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg text-neutral-800 dark:text-neutral-200 placeholder-neutral-400 focus:outline-none focus:border-[var(--pazo-accent)] leading-relaxed resize-none" placeholder="Observa\xE7\xF5es e regras do procedimento...">${escapeHtml(note)}</textarea>
            <button type="button" onclick="removeProcedureRow(this)" class="p-1.5 text-neutral-400 hover:text-rose-500 rounded-lg transition shrink-0 md:mt-1" title="Remover procedimento">
              <i class="fa-regular fa-trash-can text-xs"></i>
            </button>
          </div>
        </div>
      `;
  }
  function renderProceduresLists(savedItems) {
    const odontoContainer = document.getElementById("odontoList");
    const esteticaContainer = document.getElementById("esteticaList");
    if (!odontoContainer || !esteticaContainer) return;
    if (savedItems && savedItems.length > 0) {
      const odontoItems = savedItems.filter((p) => p.category === "odonto");
      const esteticaItems = savedItems.filter((p) => p.category === "estetica" || p.category !== "odonto");
      odontoContainer.innerHTML = odontoItems.map((p) => createProcedureRowHtml(p, "odonto")).join("");
      esteticaContainer.innerHTML = esteticaItems.map((p) => createProcedureRowHtml(p, "estetica")).join("");
    } else {
      odontoContainer.innerHTML = DEFAULT_ODONTO_SERVICES.map((p) => createProcedureRowHtml({ ...p, checked: false }, "odonto")).join("");
      esteticaContainer.innerHTML = DEFAULT_ESTETICA_SERVICES.map((p) => createProcedureRowHtml({ ...p, checked: false }, "estetica")).join("");
    }
    syncTrainingDurations();
    const sector = currentAccess && currentAccess.profile.sector;
    const odontoSection = odontoContainer.parentElement;
    const esteticaSection = esteticaContainer.parentElement;
    odontoSection.classList.remove("hidden");
    esteticaSection.classList.remove("hidden");
    if (sector === "aesthetics" && !(savedItems || []).some((p) => p.category === "odonto")) odontoSection.classList.add("hidden");
    if (sector === "dentistry" && !(savedItems || []).some((p) => p.category === "estetica")) esteticaSection.classList.add("hidden");
    updateTrainingValidationHighlights();
  }
  async function loadClinicConfig() {
    try {
      const [businessRes, channelRes] = await Promise.all([
        configApi.business(),
        configApi.whatsapp()
      ]);
      if (!businessRes.ok || !channelRes.ok) throw new Error("N\xE3o foi poss\xEDvel carregar as configura\xE7\xF5es.");
      const [businessData, channelData] = await Promise.all([businessRes.json(), channelRes.json()]);
      const attendance = channelData.config || {};
      dashboardState.currentConfig = { ...businessData.config || {}, channels: { ...businessData.config?.channels || {}, whatsapp: attendance } };
      document.getElementById("cfgClinicName").value = dashboardState.currentConfig.clinic_name || "";
      if (dashboardState.currentConfig.clinic_name) {
        document.getElementById("topClinicNameBadge").innerText = dashboardState.currentConfig.clinic_name;
      }
      if (dashboardState.currentConfig.doctor_name) document.getElementById("cfgDoctorName").value = dashboardState.currentConfig.doctor_name;
      if (dashboardState.currentConfig.doctor_cro) document.getElementById("cfgDoctorCro").value = dashboardState.currentConfig.doctor_cro;
      document.getElementById("cfgSpecialties").value = (dashboardState.currentConfig.specialties || []).join(", ");
      if (attendance.tone) document.getElementById("cfgTone").value = attendance.tone;
      for (const [id, key] of [["cfgMessageStyle", "message_style"], ["cfgEmojiStyle", "emoji_style"], ["cfgBookingGuidance", "booking_guidance"], ["cfgChannelInstructions", "custom_instructions"]]) {
        const el = document.getElementById(id);
        if (el) el.value = attendance[key] || "";
      }
      if (attendance.prices_note) document.getElementById("cfgPricesNote").value = attendance.prices_note;
      if (dashboardState.currentConfig.payment_methods) document.getElementById("cfgPaymentMethods").value = dashboardState.currentConfig.payment_methods;
      if (dashboardState.currentConfig.insurance) document.getElementById("cfgInsurance").value = dashboardState.currentConfig.insurance;
      document.getElementById("cfgHours").value = dashboardState.currentConfig.hours || "";
      if (document.getElementById("cfgHolidayService")) {
        document.getElementById("cfgHolidayService").checked = !!dashboardState.currentConfig.holiday_service;
      }
      if (dashboardState.currentConfig.delay_tolerance) document.getElementById("cfgDelayTolerance").value = dashboardState.currentConfig.delay_tolerance;
      if (dashboardState.currentConfig.address) document.getElementById("cfgAddress").value = dashboardState.currentConfig.address;
      if (dashboardState.currentConfig.parking) document.getElementById("cfgParking").value = dashboardState.currentConfig.parking;
      if (dashboardState.currentConfig.clinical_rules) document.getElementById("cfgClinicalRules").value = dashboardState.currentConfig.clinical_rules;
      if (dashboardState.currentConfig.emergency_contact) document.getElementById("cfgEmergencyContact").value = dashboardState.currentConfig.emergency_contact;
      if (dashboardState.currentConfig.extra) document.getElementById("cfgExtra").value = dashboardState.currentConfig.extra;
      const fallbackRadios = document.getElementsByName("unfilledFallbackRadio");
      for (const r of fallbackRadios) {
        if (r.value === (attendance.unfilled_fallback || "avaliacao")) {
          r.checked = true;
        }
      }
      const sendSecEl = document.getElementById("cfgSendSecondaryContact");
      if (sendSecEl) {
        sendSecEl.checked = !!attendance.send_secondary_contact_on_finish;
      }
      const radios = document.getElementsByName("priceStrategyRadio");
      for (const r of radios) {
        if (r.value === (attendance.price_strategy || "avaliacao")) {
          r.checked = true;
        }
      }
      const evalDurEl = document.getElementById("cfgInitEvalDuration");
      const evalPriceEl = document.getElementById("cfgInitEvalPrice");
      const evalDetailsEl = document.getElementById("cfgInitEvalDetails");
      if (dashboardState.currentConfig.initial_consultation) {
        const ic = dashboardState.currentConfig.initial_consultation;
        if (evalDurEl) evalDurEl.value = ic.duration || "";
        if (evalPriceEl) evalPriceEl.value = ic.price || "";
        if (evalDetailsEl) evalDetailsEl.value = ic.details || "";
      } else {
        if (evalDurEl) evalDurEl.value = "";
        if (evalPriceEl) evalPriceEl.value = "";
        if (evalDetailsEl) evalDetailsEl.value = "";
      }
      renderProceduresLists(dashboardState.currentConfig.procedure_items);
      loadStructuredTraining(dashboardState.currentConfig);
      updateCrucialTrainingLockUI();
      updateTrainingValidationHighlights();
    } catch (err) {
      console.error("Erro ao carregar configura\xE7\xF5es da cl\xEDnica:", err);
    }
  }
  async function saveBusinessConfig() {
    const profile = trainingProfile();
    if (!profile.kind || !profile.sector) return showToast("Escolha o formato e pelo menos uma \xE1rea de atua\xE7\xE3o.", "amber");
    if (!trainingScheduleLegacy && trainingScheduleDays().some((d) => d.enabled && d.startHour + ":" + d.startMinute >= d.endHour + ":" + d.endMinute)) return showToast("Revise os hor\xE1rios: o t\xE9rmino deve ser depois do in\xEDcio.", "amber");
    const btn = document.getElementById("btnSaveBusinessConfig");
    const btnText = document.getElementById("btnSaveBusinessConfigText");
    if (btnText) btnText.innerText = "Salvando neg\xF3cio...";
    if (btn) btn.disabled = true;
    const procedureItems = [];
    let hasInvalidCheckedProc = false;
    document.querySelectorAll(".proc-row").forEach((row) => {
      const isChecked = row.querySelector(".proc-checkbox").checked && trainingCategoryEnabled(row.dataset.category);
      const name = row.querySelector(".proc-name").value.trim();
      const duration = row.querySelector(".proc-duration").value.trim();
      const price = row.querySelector(".proc-price")?.value.trim();
      const note = row.querySelector(".proc-note").value.trim();
      const category = row.dataset.category || "odonto";
      if (isChecked && (!name || !duration)) {
        hasInvalidCheckedProc = true;
      }
      if (name || isChecked) {
        procedureItems.push({
          name,
          checked: isChecked,
          duration: duration || void 0,
          price: price || void 0,
          note: note || void 0,
          category
        });
      }
    });
    const holidayService = document.getElementById("cfgHolidayService")?.checked || false;
    const initialConsultation = {
      duration: document.getElementById("cfgInitEvalDuration")?.value.trim() || void 0,
      price: document.getElementById("cfgInitEvalPrice")?.value.trim() || void 0,
      details: document.getElementById("cfgInitEvalDetails")?.value.trim() || void 0
    };
    const clinicNameVal = document.getElementById("cfgClinicName").value.trim();
    const configPayload = {
      business_kind: profile.kind,
      business_sector: profile.sector,
      schedule_days: trainingScheduleLegacy ? void 0 : trainingScheduleDays(),
      clinic_name: clinicNameVal,
      doctor_name: document.getElementById("cfgDoctorName").value.trim() || void 0,
      doctor_cro: document.getElementById("cfgDoctorCro").value.trim() || void 0,
      specialties: document.getElementById("cfgSpecialties").value.split(",").map((v) => v.trim()).filter(Boolean),
      initial_consultation: initialConsultation,
      procedure_items: procedureItems,
      procedures: procedureItems.filter((p) => p.checked && p.name).map((p) => p.name),
      payment_methods: document.getElementById("cfgPaymentMethods").value.trim() || void 0,
      insurance: document.getElementById("cfgInsurance").value.trim() || void 0,
      hours: document.getElementById("cfgHours").value.trim() || void 0,
      holiday_service: holidayService,
      delay_tolerance: document.getElementById("cfgDelayTolerance").value.trim() || void 0,
      address: document.getElementById("cfgAddress").value.trim() || void 0,
      parking: document.getElementById("cfgParking").value.trim() || void 0,
      clinical_rules: document.getElementById("cfgClinicalRules").value.trim() || void 0,
      emergency_contact: document.getElementById("cfgEmergencyContact").value.trim() || void 0,
      extra: document.getElementById("cfgExtra").value.trim() || void 0
    };
    try {
      const businessPayload = Object.fromEntries(Object.entries(configPayload).map(([key, value]) => [key, value === void 0 ? null : value]));
      const res = await configApi.saveBusiness(businessPayload);
      const data = await res.json();
      if (data.success) {
        await loadOnboarding();
        dashboardState.currentConfig = data.config;
        const profileName = document.getElementById("spClinicName");
        if (profileName) profileName.value = dashboardState.currentConfig.clinic_name || "";
        loadClinicProfileAndWhatsapp();
        if (configPayload.clinic_name) {
          document.getElementById("topClinicNameBadge").innerText = configPayload.clinic_name;
        }
        updateCrucialTrainingLockUI();
        updateTrainingValidationHighlights();
        if (isCrucialTrainingComplete() && !hasInvalidCheckedProc) {
          showToast("Dados do neg\xF3cio salvos. Simule o atendimento em Suporte.", "emerald");
        } else {
          showToast("Salvo! Preencha os campos em vermelho para liberar o Chat e a Agenda.", "amber");
          const mainConfig = document.getElementById("viewWorkspaceSettings");
          if (mainConfig) mainConfig.scrollTo({ top: 0, behavior: "smooth" });
        }
      } else {
        alert("Erro ao salvar: " + (data.error || "Tente novamente"));
      }
    } catch (err) {
      alert("Erro na requisi\xE7\xE3o ao salvar dados da cl\xEDnica");
    } finally {
      if (btnText) btnText.innerText = "Salvar dados do neg\xF3cio";
      if (btn) btn.disabled = false;
    }
  }
  async function saveClinicConfig() {
    const btn = document.getElementById("btnSaveConfig");
    if (btn) btn.disabled = true;
    const selected = (name) => [...document.getElementsByName(name)].find((r) => r.checked)?.value;
    const patch2 = {
      tone: document.getElementById("cfgTone").value,
      voice_replies: document.getElementById("cfgVoiceReplies").checked,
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
      const res = await configApi.saveWhatsapp(patch2);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "N\xE3o foi poss\xEDvel salvar os par\xE2metros.");
      dashboardState.currentConfig = { ...dashboardState.currentConfig, channels: { ...dashboardState.currentConfig?.channels, whatsapp: data.config } };
      showToast("Par\xE2metros do WhatsApp salvos.", "emerald");
    } catch (err) {
      showToast(err.message, "rose");
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  var TRAINING_DURATIONS = ["15 min", "20 min", "30 min", "40 min", "45 min", "50 min", "1h", "1h 15min", "1h 30min", "2h", "2h 30min", "3h", "4h"];
  var TRAINING_DAYS = [[1, "Segunda-feira"], [2, "Ter\xE7a-feira"], [3, "Quarta-feira"], [4, "Quinta-feira"], [5, "Sexta-feira"], [6, "S\xE1bado"], [0, "Domingo"]];
  var trainingScheduleLegacy = null;
  function trainingOptions(values, current, empty = "N\xE3o especificar") {
    return '<option value="">' + empty + "</option>" + [.../* @__PURE__ */ new Set([...values, ...current && !values.includes(current) ? [current] : []])].map((v) => '<option value="' + escapeHtml(v) + '"' + (v === current ? " selected" : "") + ">" + escapeHtml(v) + "</option>").join("");
  }
  function trainingProfile() {
    const kind = [...document.querySelectorAll('[name="trainingKind"]')].find((e) => e.checked)?.value;
    const areas = [...document.querySelectorAll('[name="trainingSector"]')].filter((e) => e.checked).map((e) => e.value);
    return { kind, sector: areas.length === 2 ? "both" : areas[0] };
  }
  function changeTrainingProfile(changed) {
    if (!trainingProfile().sector && changed) {
      changed.checked = true;
      showToast("Mantenha pelo menos uma \xE1rea selecionada.", "amber");
    }
    const sector = trainingProfile().sector;
    for (const [category, id, defaults, enabled] of [["odonto", "odontoList", DEFAULT_ODONTO_SERVICES, sector !== "aesthetics"], ["estetica", "esteticaList", DEFAULT_ESTETICA_SERVICES, sector !== "dentistry"]]) {
      const list = document.getElementById(id);
      list.parentElement.classList.toggle("hidden", !enabled);
      if (enabled && !list.children.length) list.innerHTML = defaults.map((p) => createProcedureRowHtml({ ...p, checked: false }, category)).join("");
    }
    syncTrainingDurations();
    window.pazoUI?.refresh();
    updateTrainingValidationHighlights();
  }
  function trainingScheduleDays() {
    return [...document.querySelectorAll("[data-training-day]")].map((row) => ({ day: Number(row.dataset.trainingDay), enabled: row.querySelector("input").checked, ...Object.fromEntries([...row.querySelectorAll("select")].map((el) => [el.dataset.part, el.value])) }));
  }
  function syncTrainingSchedule() {
    trainingScheduleLegacy = null;
    const days = trainingScheduleDays();
    let invalid = false;
    const text = [];
    for (const day of days) {
      const row = document.querySelector('[data-training-day="' + day.day + '"]');
      row.classList.toggle("is-disabled", !day.enabled);
      row.querySelector(".pazo-day-times").hidden = !day.enabled;
      for (const select of row.querySelectorAll("select")) select.disabled = !day.enabled;
      if (day.enabled) {
        const start = day.startHour + ":" + day.startMinute, end = day.endHour + ":" + day.endMinute;
        if (start >= end) invalid = true;
        text.push(TRAINING_DAYS.find((d) => d[0] === day.day)[1] + ": " + start + " \xE0s " + end);
      }
    }
    document.getElementById("cfgHours").value = invalid ? "" : text.join(" | ");
    document.getElementById("trainingScheduleError").textContent = invalid ? "O hor\xE1rio final deve ser maior que o inicial em todos os dias marcados." : !text.length ? "Marque pelo menos um dia de atendimento." : "";
    updateTrainingValidationHighlights();
    window.pazoUI?.refresh();
  }
  function renderTrainingSchedule(config) {
    const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0")), minutes = ["00", "10", "20", "30", "40", "50"];
    const stored = Array.isArray(config.schedule_days) ? config.schedule_days : null;
    document.getElementById("trainingSchedule").innerHTML = TRAINING_DAYS.map(([day, label]) => {
      const value = stored?.find((d) => d.day === day) || { enabled: Number(day) > 0 && Number(day) < 6, startHour: "08", startMinute: "00", endHour: "18", endMinute: "00" };
      const fields = ["startHour", "startMinute", "endHour", "endMinute"].map((part, i) => '<label><span class="pazo-sr-only">' + label + " " + part + '</span><select data-part="' + part + '" aria-label="' + label + " " + part + '" onchange="syncTrainingSchedule()">' + (part.endsWith("Hour") ? hours : minutes).map((v) => '<option value="' + v + '"' + (v === value[part] ? " selected" : "") + ">" + v + "</option>").join("") + "</select></label>");
      return '<div class="pazo-training-day" data-training-day="' + day + '"><label class="pazo-day-label"><input type="checkbox" onchange="syncTrainingSchedule()" ' + (value.enabled ? "checked" : "") + "> " + label + '</label><div class="pazo-day-times"><span>Das</span>' + fields[0] + ":" + fields[1] + "<span>\xE0s</span>" + fields[2] + ":" + fields[3] + "</div></div>";
    }).join("");
    for (const row of document.querySelectorAll("[data-training-day]")) {
      const d = stored?.find((d2) => d2.day === Number(row.dataset.trainingDay));
      for (const select of row.querySelectorAll("select")) select.value = d?.[select.dataset.part] || (select.dataset.part === "startHour" ? "08" : select.dataset.part === "endHour" ? "18" : "00");
    }
    syncTrainingSchedule();
    if (!stored && config.hours && !/^Segunda a Sexta, das 08:00 às 18:00$/i.test(config.hours)) {
      trainingScheduleLegacy = config.hours;
      document.getElementById("cfgHours").value = config.hours;
      document.getElementById("trainingScheduleError").textContent = "Texto anterior preservado: " + config.hours + ". Revise os dias abaixo para substituir pelos hor\xE1rios estruturados.";
    }
  }
  function renderTrainingChecks(container, options, current, target) {
    const saved = (current || "").split(" | ");
    const known = options.filter((v) => saved.includes(v));
    const extra = saved.filter((v) => v && !options.includes(v));
    document.getElementById(container).innerHTML = [...options, ...extra].map((v) => '<label class="pazo-quick-choice"><input type="checkbox" value="' + escapeHtml(v) + '" ' + (known.includes(v) || extra.includes(v) ? "checked" : "") + "> " + escapeHtml(v) + "</label>").join("");
    document.getElementById(container).onchange = () => {
      document.getElementById(target).value = [...document.getElementById(container).querySelectorAll("input")].filter((e) => e.checked).map((e) => e.value).join(" | ");
    };
  }
  function loadStructuredTraining(config) {
    document.getElementById("cfgPaymentMethods").value = config.payment_methods || "";
    document.getElementById("cfgVoiceReplies").checked = Boolean(config.channels?.whatsapp?.voice_replies);
    document.getElementById("cfgParking").value = config.parking || "";
    const kind = currentAccess?.profile.kind || config.business_kind, sector = currentAccess?.profile.sector || config.business_sector;
    for (const el of document.querySelectorAll('[name="trainingKind"]')) el.checked = el.value === kind;
    for (const el of document.querySelectorAll('[name="trainingSector"]')) el.checked = sector === "both" || el.value === sector;
    document.getElementById("cfgInitEvalDuration").innerHTML = trainingOptions(TRAINING_DURATIONS, config.initial_consultation?.duration || "", "Selecione a dura\xE7\xE3o");
    document.getElementById("cfgDelayTolerance").innerHTML = trainingOptions(["Toler\xE2ncia de 10 minutos", "Toler\xE2ncia de 15 minutos", "Toler\xE2ncia de 20 minutos", "Toler\xE2ncia de 30 minutos", "Sem toler\xE2ncia para atrasos (sujeito a reagendamento)"], config.delay_tolerance || "");
    document.getElementById("cfgInitEvalDuration").value = config.initial_consultation?.duration || "";
    document.getElementById("cfgDelayTolerance").value = config.delay_tolerance || "";
    renderTrainingSchedule(config);
    const cro = config.doctor_cro || "", match = cro.match(/^(CRO|CRM|CRBM|COREN|COFFITO)-([A-Z]{2})\s+(.+)$/);
    document.getElementById("trainingCouncil").innerHTML = '<div class="pazo-council-fields"><label>Conselho<select id="trainingCouncilType">' + trainingOptions(["CRO", "CRM", "CRBM", "COREN", "COFFITO"], match?.[1] || "", "N\xE3o informar") + '</select></label><label>UF<select id="trainingCouncilState">' + trainingOptions("AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" "), match?.[2] || "SP") + '</select></label><label>N\xFAmero<input id="trainingCouncilNumber" maxlength="30" value="' + escapeHtml(match?.[3] || "") + '"></label></div><p id="trainingCouncilLegacy" class="pazo-field-hint"></p>';
    document.getElementById("trainingCouncilType").value = match?.[1] || "";
    document.getElementById("trainingCouncilState").value = match?.[2] || "SP";
    document.getElementById("cfgDoctorCro").value = cro;
    if (cro && !match) document.getElementById("trainingCouncilLegacy").textContent = "Registro anterior preservado: " + cro;
    const syncCouncil = () => {
      const type = document.getElementById("trainingCouncilType").value, uf = document.getElementById("trainingCouncilState").value, num = document.getElementById("trainingCouncilNumber").value.trim();
      document.getElementById("cfgDoctorCro").value = type && uf && num ? type + "-" + uf + " " + num : "";
      document.getElementById("trainingCouncilLegacy").textContent = "";
      document.getElementById("trainingCouncilState").disabled = !type;
      document.getElementById("trainingCouncilNumber").disabled = !type;
      document.getElementById("trainingCouncilState").parentElement.hidden = !type;
      document.getElementById("trainingCouncilNumber").parentElement.hidden = !type;
      window.pazoUI?.refresh();
    };
    document.getElementById("trainingCouncil").oninput = syncCouncil;
    document.getElementById("trainingCouncil").onchange = syncCouncil;
    document.getElementById("trainingCouncilState").parentElement.hidden = !match;
    document.getElementById("trainingCouncilNumber").parentElement.hidden = !match;
    document.getElementById("trainingCouncilState").disabled = !match;
    document.getElementById("trainingCouncilNumber").disabled = !match;
    const installments = ["At\xE9 2x", "At\xE9 3x", "At\xE9 6x", "At\xE9 10x", "At\xE9 12x", "At\xE9 18x", "At\xE9 24x"];
    const payment = config.payment_methods || "", install = installments.find((v) => payment.includes("Parcelamento no Cart\xE3o (" + v + ")"));
    renderTrainingChecks("trainingPayments", ["Pix", "Dinheiro", "Cart\xE3o de D\xE9bito", "Cart\xE3o de Cr\xE9dito \xE0 vista", "Parcelamento no Cart\xE3o"], payment.replace(/Parcelamento no Cartão \(Até \d+x\)/, "Parcelamento no Cart\xE3o"), "cfgPaymentMethods");
    const paymentContainer = document.getElementById("trainingPayments");
    const label = document.createElement("label");
    label.textContent = "Parcelas ";
    const select = document.createElement("select");
    select.id = "trainingInstallments";
    select.innerHTML = installments.map((v) => "<option" + (v === (install || "At\xE9 3x") ? " selected" : "") + ">" + v + "</option>").join("");
    select.value = install || "At\xE9 3x";
    label.append(select);
    paymentContainer.append(label);
    const syncPayment = () => {
      select.disabled = ![...paymentContainer.querySelectorAll("input")].some((el) => el.checked && el.value === "Parcelamento no Cart\xE3o");
      document.getElementById("cfgPaymentMethods").value = [...paymentContainer.querySelectorAll("input")].filter((el) => el.checked).map((el) => el.value === "Parcelamento no Cart\xE3o" ? el.value + " (" + select.value + ")" : el.value).join(" | ");
      window.pazoUI?.refresh();
    };
    paymentContainer.onchange = syncPayment;
    select.disabled = ![...paymentContainer.querySelectorAll("input")].some((el) => el.checked && el.value === "Parcelamento no Cart\xE3o");
    const insuranceOptions = ["Atendimento exclusivamente particular", "Particular com emiss\xE3o de recibo/nota para reembolso", "Atendemos planos e conv\xEAnios"];
    const insurance = config.insurance || "", mode = insuranceOptions.find((v) => insurance.startsWith(v)) || insurance;
    document.getElementById("trainingInsurance").innerHTML = '<label>Modalidade<select id="trainingInsuranceMode">' + trainingOptions(insuranceOptions, mode) + '</select></label><label id="trainingInsuranceNamesLabel">Nomes dos conv\xEAnios<input id="trainingInsuranceNames" maxlength="500" value="' + escapeHtml(insurance.startsWith(insuranceOptions[2] + ": ") ? insurance.slice(insuranceOptions[2].length + 2) : "") + '"></label>';
    document.getElementById("trainingInsuranceMode").value = mode;
    const syncInsurance = () => {
      const mode2 = document.getElementById("trainingInsuranceMode").value;
      document.getElementById("trainingInsuranceNamesLabel").hidden = mode2 !== insuranceOptions[2];
      document.getElementById("cfgInsurance").value = mode2 + (mode2 === insuranceOptions[2] && document.getElementById("trainingInsuranceNames").value.trim() ? ": " + document.getElementById("trainingInsuranceNames").value.trim() : "");
    };
    document.getElementById("trainingInsurance").onchange = syncInsurance;
    document.getElementById("trainingInsurance").oninput = syncInsurance;
    syncInsurance();
    renderTrainingChecks("trainingParking", ["Estacionamento pr\xF3prio gratuito", "Estacionamento conveniado", "Servi\xE7o de Valet / Manobrista", "F\xE1cil estacionamento no local", "Pr\xF3ximo a metr\xF4 / transporte p\xFAblico", "Acessibilidade para mobilidade reduzida"], config.parking, "cfgParking");
    const name = document.getElementById("cfgClinicName"), profileName = document.getElementById("spClinicName");
    name.oninput = () => {
      profileName.value = name.value;
      updateTrainingValidationHighlights();
    };
    profileName.oninput = () => {
      name.value = profileName.value;
    };
    changeTrainingProfile();
    window.pazoUI?.refresh();
  }
  function trainingCategoryEnabled(category) {
    const sector = trainingProfile().sector;
    return sector === "both" || !sector || (category === "odonto" ? sector === "dentistry" : sector === "aesthetics");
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
  document.getElementById("viewConfig")?.addEventListener("click", (event) => {
    if (event.target.closest('[data-config-nav="simulation"]')) selectNavigationTab("support-simular");
  });
  Object.assign(window, { getMissingListFromConfig, isCrucialTrainingComplete, goToTrainingAndHighlightMissing, updateTrainingValidationHighlights, updateCrucialTrainingLockUI, renderProceduresLists, loadClinicConfig, saveBusinessConfig, saveClinicConfig, trainingProfile, changeTrainingProfile, trainingScheduleDays, syncTrainingSchedule, renderTrainingSchedule, loadStructuredTraining, syncTrainingDurations });
})();
