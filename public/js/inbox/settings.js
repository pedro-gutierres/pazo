"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };

  // src/client/whatsapp-connect.ts
  var whatsapp_connect_exports = {};
  __export(whatsapp_connect_exports, {
    activeSettingsSubTab: () => activeSettingsSubTab,
    canManageWorkspaceState: () => canManageWorkspaceState,
    clinicProfileState: () => clinicProfileState,
    clinicWhatsappState: () => clinicWhatsappState,
    completeEmbeddedSignupExchange: () => completeEmbeddedSignupExchange,
    copyWebhookUrl: () => copyWebhookUrl,
    editAccountEmail: () => editAccountEmail,
    ensureMetaSdkLoaded: () => ensureMetaSdkLoaded,
    esExchangeStarted: () => esExchangeStarted,
    esGraceTimer: () => esGraceTimer,
    esInitializedAppId: () => esInitializedAppId,
    esListenerAttached: () => esListenerAttached,
    esMetaSdkPromise: () => esMetaSdkPromise,
    esPendingAuthCode: () => esPendingAuthCode,
    esSessionPayload: () => esSessionPayload,
    handleChangeOwnPassword: () => handleChangeOwnPassword,
    handleDisconnectWhatsApp: () => handleDisconnectWhatsApp,
    handleMetaEmbeddedMessage: () => handleMetaEmbeddedMessage,
    handleSaveClinicProfile: () => handleSaveClinicProfile,
    handleSaveManualWhatsApp: () => handleSaveManualWhatsApp,
    handleSubscribeWebhook: () => handleSubscribeWebhook,
    launchMetaEmbeddedSignup: () => launchMetaEmbeddedSignup,
    loadClinicProfileAndWhatsapp: () => loadClinicProfileAndWhatsapp,
    loadClinicSettingsView: () => loadClinicSettingsView,
    refreshWhatsappStatusIndicator: () => refreshWhatsappStatusIndicator,
    renderClinicProfileCard: () => renderClinicProfileCard,
    renderWhatsappSettingsCard: () => renderWhatsappSettingsCard,
    resetEmbeddedSignupBtn: () => resetEmbeddedSignupBtn,
    runWhatsAppDiagnostics: () => runWhatsAppDiagnostics,
    setEmbeddedSignupProgress: () => setEmbeddedSignupProgress,
    switchSettingsSubTab: () => switchSettingsSubTab,
    togglePasswordFields: () => togglePasswordFields,
    updateNumberScenarioHint: () => updateNumberScenarioHint,
    updateWhatsappHeaderDot: () => updateWhatsappHeaderDot,
    verifyNumberScenario: () => verifyNumberScenario
  });

  // src/client/instagram-connect.ts
  var instagramBase = "/api/channels/instagram";
  var connectionMessages = {
    connected: "Instagram conectado.",
    canceled: "Conex\xE3o cancelada.",
    unavailable: "A conex\xE3o com Instagram est\xE1 indispon\xEDvel neste ambiente.",
    select_one: "Inicie novamente e compartilhe exatamente uma conta profissional do Instagram.",
    conflict: "Este perfil j\xE1 est\xE1 vinculado ou o neg\xF3cio j\xE1 possui outra conta Instagram ativa.",
    webhook_failed: "A Meta n\xE3o confirmou o recebimento de mensagens. Tente conectar novamente.",
    failed: "N\xE3o foi poss\xEDvel conectar a conta. Tente novamente."
  };
  var connect = () => document.getElementById("settingsInstagramConnect");
  var disconnect = () => document.getElementById("settingsInstagramDisconnect");
  var notice = () => document.getElementById("settingsInstagramNotice");
  var busy = false;
  function showStatus(account) {
    const label = document.getElementById("settingsInstagramStatus");
    const start = connect(), stop = disconnect();
    if (!label || !start || !stop) return;
    const profile = account.username ? "@" + account.username.replace(/^@/, "") : account.display_name;
    label.textContent = account.status === "connected" ? profile ? "Conectado \xB7 " + profile : "Conectado" : account.status === "error" ? "Reconex\xE3o necess\xE1ria" : "Desconectado";
    start.textContent = account.status === "error" ? "Reconectar com Instagram ou Facebook" : "Conectar com Instagram ou Facebook";
    start.hidden = account.status === "connected";
    start.disabled = busy || !account.configured;
    stop.hidden = account.status !== "connected";
    stop.disabled = busy;
  }
  async function loadInstagramStatus() {
    const message = notice();
    if (!message || busy) return;
    try {
      const response = await fetch(instagramBase + "/status");
      if (!response.ok) throw new Error();
      const data = await response.json();
      showStatus(data.instagram);
      const url = new URL(window.location.href);
      const result = url.searchParams.get("instagram_connection");
      if (result) {
        message.textContent = Object.hasOwn(connectionMessages, result) ? connectionMessages[result] : connectionMessages.failed;
        url.searchParams.delete("instagram_connection");
        window.history.replaceState(null, "", url.pathname + url.search + url.hash);
      } else if (!data.instagram.configured) message.textContent = connectionMessages.unavailable;
      else if (data.instagram.status === "error") message.textContent = "Reconecte a conta para voltar a receber e enviar mensagens.";
    } catch {
      message.textContent = "N\xE3o foi poss\xEDvel consultar o Instagram.";
      const start = connect();
      if (start) start.disabled = true;
    }
  }
  connect()?.addEventListener("click", async () => {
    const start = connect(), message = notice();
    if (!start || !message || busy) return;
    busy = true;
    start.disabled = true;
    message.textContent = "";
    try {
      const response = await fetch(instagramBase + "/connect/start");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || connectionMessages.failed);
      window.location.assign(data.url);
    } catch (error) {
      message.textContent = error instanceof Error ? error.message : connectionMessages.failed;
      start.disabled = false;
      busy = false;
    }
  });
  disconnect()?.addEventListener("click", async () => {
    const stop = disconnect(), message = notice();
    if (!stop || !message || busy || !window.confirm("Desconectar o Instagram deste neg\xF3cio?")) return;
    busy = true;
    stop.disabled = true;
    try {
      const response = await fetch(instagramBase + "/disconnect", { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "N\xE3o foi poss\xEDvel desconectar o Instagram.");
      busy = false;
      showStatus(data.instagram);
      message.textContent = "Instagram desconectado.";
      await loadOnboarding();
    } catch (error) {
      message.textContent = error instanceof Error ? error.message : "N\xE3o foi poss\xEDvel desconectar o Instagram.";
    } finally {
      busy = false;
      stop.disabled = false;
    }
  });

  // src/client/whatsapp-connect.ts
  var clinicProfileState = null;
  var clinicWhatsappState = null;
  var canManageWorkspaceState = false;
  var activeSettingsSubTab = "whatsapp";
  var esMetaSdkPromise = null;
  var esInitializedAppId = null;
  var esListenerAttached = false;
  var esSessionPayload = { waba_id: null, phone_number_id: null };
  var esPendingAuthCode = null;
  var esExchangeStarted = false;
  var esGraceTimer = null;
  function switchSettingsSubTab(tab) {
    activeSettingsSubTab = tab;
    const panels = {
      whatsapp: document.getElementById("settingsPanelWhatsapp")
    };
    const buttons = {
      whatsapp: document.getElementById("subTabBtnWhatsapp"),
      profile: document.getElementById("subTabBtnProfile"),
      users: document.getElementById("subTabBtnUsers")
    };
    Object.keys(panels).forEach((k) => {
      if (panels[k]) panels[k].classList.toggle("hidden", k !== tab);
    });
    Object.keys(buttons).forEach((k) => {
      const btn = buttons[k];
      if (!btn) return;
      if (k === tab) {
        btn.className = "px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition pazo-filled shadow-sm";
      } else {
        btn.className = "px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition bg-white dark:bg-[#171717] text-neutral-600 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800 hover:border-neutral-400";
      }
    });
  }
  async function refreshWhatsappStatusIndicator() {
    try {
      const res = await fetch("/api/clinic/whatsapp/status");
      if (!res.ok) return;
      const data = await res.json();
      if (data.whatsapp) {
        clinicWhatsappState = data.whatsapp;
        canManageWorkspaceState = !!data.canManageWorkspace;
        updateWhatsappHeaderDot(data.whatsapp);
      }
    } catch {
    }
  }
  function updateWhatsappHeaderDot(wa) {
    const dot = document.getElementById("menuWhatsappStatusDot");
    if (!dot || !wa) return;
    if (wa.configured) {
      dot.className = "w-2.5 h-2.5 rounded-full ml-auto bg-neutral-500 shadow-sm shadow-neutral-500/40";
      const number = wa.display_phone_number || wa.phone_number_id;
      dot.title = number ? "WhatsApp conectado (" + number + ")" : "WhatsApp conectado";
    } else {
      dot.className = "w-2.5 h-2.5 rounded-full ml-auto bg-red-500";
      dot.title = "WhatsApp ainda n\xE3o conectado";
    }
    dot.closest("button")?.setAttribute("aria-label", "Atendimento \u2014 " + dot.title);
  }
  async function loadClinicSettingsView() {
    await Promise.all([loadClinicProfileAndWhatsapp(), loadInstagramStatus()]);
  }
  async function loadClinicProfileAndWhatsapp() {
    try {
      const res = await fetch("/api/clinic/profile");
      if (res.status === 401) {
        window.location.href = "/login";
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "Erro ao carregar configura\xE7\xF5es da cl\xEDnica", "rose");
        return;
      }
      clinicProfileState = data.clinic;
      clinicWhatsappState = data.whatsapp;
      canManageWorkspaceState = !!data.canManageWorkspace;
      renderClinicProfileCard();
      renderWhatsappSettingsCard();
      applyCommercialLocks();
      updateWhatsappHeaderDot(data.whatsapp);
      const isAdmin = !!data.isOwner || currentActiveWorkspace?.role === "admin";
      const gearBtn = document.getElementById("workspaceSettingsIconBtn");
      if (gearBtn) {
        gearBtn.classList.toggle("hidden", !isAdmin);
      }
      if (data.userSlug) {
        const homeLink = document.getElementById("accountHomeLink");
        if (homeLink) homeLink.href = "/" + data.userSlug + "/home";
      }
    } catch (err) {
      console.error("Erro ao carregar perfil da cl\xEDnica:", err);
      showToast("Erro de conex\xE3o ao carregar configura\xE7\xF5es", "rose");
    }
  }
  function renderClinicProfileCard() {
    const c = clinicProfileState;
    if (!c) return;
    const heading = document.getElementById("settingsClinicHeading");
    const tenantBadge = document.getElementById("settingsTenantBadge");
    const roleBadge = document.getElementById("settingsRoleBadge");
    const topClinicBadge = document.getElementById("topClinicNameBadge");
    if (heading) heading.innerText = "Seu WhatsApp de atendimento";
    if (tenantBadge) tenantBadge.innerText = "Dados do Consult\xF3rio / Cl\xEDnica";
    if (topClinicBadge && c.name) topClinicBadge.innerText = c.name;
    if (roleBadge) {
      if (canManageWorkspaceState) {
        roleBadge.className = "text-[10px] px-2 py-0.5 rounded-full bg-neutral-500/10 text-neutral-700 dark:text-neutral-300 font-bold border border-neutral-500/20";
        roleBadge.innerText = "Respons\xE1vel pela opera\xE7\xE3o";
      } else {
        roleBadge.className = "text-[10px] px-2 py-0.5 rounded-full bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 font-bold border border-neutral-300 dark:border-neutral-700";
        roleBadge.innerText = "Atendente / Recep\xE7\xE3o";
      }
    }
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) {
        el.value = val || "";
        el.disabled = !canManageWorkspaceState;
      }
    };
    setVal("spClinicName", c.name);
    setVal("spLegalName", c.legal_name);
    setVal("spCnpj", c.cnpj);
    setVal("spResponsibleName", c.responsible_name);
    setVal("spAdminPhone", c.admin_phone);
    setVal("spContactEmail", c.contact_email);
    const saveBtn = document.getElementById("btnSaveClinicProfile");
    if (saveBtn) saveBtn.disabled = !canManageWorkspaceState;
    const roNotice = document.getElementById("profileStaffReadOnlyNotice");
    if (roNotice) roNotice.classList.toggle("hidden", canManageWorkspaceState);
  }
  function renderWhatsappSettingsCard() {
    const wa = clinicWhatsappState;
    if (!wa) return;
    const topPill = document.getElementById("settingsWaTopPill");
    if (topPill) {
      if (wa.configured) {
        topPill.className = "px-3.5 py-2 rounded-xl border border-[var(--pazo-accent-line)] bg-[var(--pazo-accent-soft)] text-[var(--pazo-accent)] text-xs font-bold flex items-center gap-2 shrink-0";
        topPill.innerHTML = '<span class="w-2.5 h-2.5 rounded-full bg-[var(--pazo-accent)] animate-pulse"></span><span>WhatsApp Conectado</span>';
      } else {
        topPill.className = "px-3.5 py-2 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-bold flex items-center gap-2 shrink-0";
        topPill.innerHTML = '<span class="w-2.5 h-2.5 rounded-full bg-amber-500"></span><span>WhatsApp Pendente</span>';
      }
    }
    const statConf = document.getElementById("waStatConfigured");
    const statConnAt = document.getElementById("waStatConnectedAt");
    const statPhoneId = document.getElementById("waStatPhoneId");
    const statDisplay = document.getElementById("waStatDisplayPhone");
    const statWaba = document.getElementById("waStatWabaId");
    const statToken = document.getElementById("waStatTokenSource");
    const verifiedRow = document.getElementById("waVerifiedNameRow");
    const verifiedNameEl = document.getElementById("waStatVerifiedName");
    const webhookUrlEl = document.getElementById("waWebhookUrlText");
    if (statConf) {
      statConf.innerHTML = wa.configured ? '<span class="text-[var(--pazo-accent)] flex items-center gap-1.5"><i class="fa-solid fa-circle-check"></i> Conectado e operando</span>' : '<span class="text-amber-600 dark:text-amber-400 flex items-center gap-1.5"><i class="fa-solid fa-circle-exclamation"></i> N\xE3o conectado</span>';
    }
    if (statConnAt) {
      statConnAt.innerText = wa.connected_at ? "Conectado em: " + wa.connected_at : "Sem conex\xE3o ativa no n\xFAmero pr\xF3prio.";
    }
    if (statPhoneId) {
      statPhoneId.innerText = wa.configured ? wa.phone_number_id : wa.raw_phone_number_id || "unconfigured";
    }
    if (statDisplay) {
      statDisplay.textContent = wa.display_phone_number || "Ainda n\xE3o conectado";
    }
    if (statWaba) {
      statWaba.innerText = wa.waba_id ? "WABA: " + wa.waba_id : "WABA: N\xE3o informado";
    }
    if (statToken) {
      if (wa.token_source === "custom_encrypted") {
        statToken.innerText = "Credencial protegida";
      } else if (wa.token_source === "custom_plain") {
        statToken.innerText = "Token pr\xF3prio configurado";
      } else if (wa.token_source === "lab_fallback") {
        statToken.innerText = "Credencial de teste";
      } else {
        statToken.innerText = "Nenhum token configurado";
      }
    }
    if (verifiedRow) {
      if (wa.configured || wa.verified_name) {
        verifiedRow.classList.remove("hidden");
        if (verifiedNameEl) verifiedNameEl.innerText = wa.verified_name || "N\xFAmero ativo na Meta Cloud API";
      } else {
        verifiedRow.classList.add("hidden");
      }
    }
    const btnDiscTop = document.getElementById("btnDisconnectWaTop");
    const btnDiscManual = document.getElementById("btnDisconnectWaManual");
    if (btnDiscTop) btnDiscTop.classList.toggle("hidden", !(wa.configured && canManageWorkspaceState));
    if (btnDiscManual) btnDiscManual.classList.toggle("hidden", !(wa.configured && canManageWorkspaceState));
    if (webhookUrlEl) webhookUrlEl.innerText = wa.webhook_url || window.location.origin + "/webhook";
    const manualPhoneEl = document.getElementById("manualPhoneNumberId");
    const manualWabaEl = document.getElementById("manualWabaId");
    const manualTokenEl = document.getElementById("manualAccessToken");
    const manualSaveBtn = document.getElementById("btnSaveManualWa");
    if (manualPhoneEl) {
      manualPhoneEl.value = wa.configured ? wa.phone_number_id || "" : "";
      manualPhoneEl.disabled = !canManageWorkspaceState;
    }
    if (manualWabaEl) {
      manualWabaEl.value = wa.waba_id || "";
      manualWabaEl.disabled = !canManageWorkspaceState;
    }
    if (manualTokenEl) {
      manualTokenEl.value = "";
      manualTokenEl.disabled = !canManageWorkspaceState;
    }
    if (manualSaveBtn) manualSaveBtn.disabled = !canManageWorkspaceState;
    const es = wa.embedded_signup || {};
    const esBadge = document.getElementById("esModeBadge");
    const esMissingAlert = document.getElementById("esMissingEnvAlert");
    const esMissingText = document.getElementById("esMissingEnvText");
    const esStaffAlert = document.getElementById("esStaffReadOnlyAlert");
    const esPinEl = document.getElementById("esPinInput");
    const esBtn = document.getElementById("btnLaunchEmbeddedSignup");
    if (esBadge) {
      if (es.enabled) {
        esBadge.className = "px-2.5 py-1 rounded-full text-[10px] font-bold bg-[var(--pazo-accent-soft)] text-[var(--pazo-accent)] ";
        esBadge.innerText = "Pronto para Conectar";
      } else {
        esBadge.className = "px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-100 dark:bg-amber-950/80 text-amber-700 dark:text-amber-300";
        esBadge.innerText = "Configura\xE7\xE3o Meta Pendente";
      }
    }
    if (esMissingAlert && esMissingText) {
      if (!es.enabled) {
        esMissingAlert.classList.remove("hidden");
        esMissingText.textContent = "A conex\xE3o guiada est\xE1 sendo preparada. Se voc\xEA j\xE1 tem as credenciais da Meta, utilize a conex\xE3o manual abaixo.";
      } else {
        esMissingAlert.classList.add("hidden");
      }
    }
    if (esStaffAlert) esStaffAlert.classList.toggle("hidden", canManageWorkspaceState);
    if (esPinEl) esPinEl.disabled = !canManageWorkspaceState || !es.enabled;
    if (esBtn) esBtn.disabled = !canManageWorkspaceState || !es.enabled;
  }
  async function handleSaveClinicProfile(e) {
    e.preventDefault();
    if (!canManageWorkspaceState) return;
    const btn = document.getElementById("btnSaveClinicProfile");
    if (btn) btn.disabled = true;
    const payload = {
      name: document.getElementById("spClinicName")?.value.trim() || "",
      legal_name: document.getElementById("spLegalName")?.value.trim() || "",
      cnpj: document.getElementById("spCnpj")?.value.trim() || "",
      responsible_name: document.getElementById("spResponsibleName")?.value.trim() || "",
      admin_phone: document.getElementById("spAdminPhone")?.value.trim() || "",
      contact_email: document.getElementById("spContactEmail")?.value.trim() || ""
    };
    try {
      const res = await fetch("/api/clinic/profile", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.error || "Erro ao salvar dados da cl\xEDnica", "rose");
        return;
      }
      clinicProfileState = data.clinic;
      if (data.clinic?.name) {
        if (currentConfig) currentConfig.clinic_name = data.clinic.name;
        const cfgNameInput = document.getElementById("cfgClinicName");
        if (cfgNameInput) cfgNameInput.value = data.clinic.name;
      }
      renderClinicProfileCard();
      showToast("Dados cadastrais salvos com sucesso!", "emerald");
    } catch {
      showToast("Erro de conex\xE3o ao salvar dados cadastrais", "rose");
    } finally {
      if (btn) btn.disabled = !canManageWorkspaceState;
    }
  }
  function togglePasswordFields() {
    const fields = document.getElementById("passwordFields");
    fields.hidden = !fields.hidden;
    document.getElementById("togglePasswordFields").setAttribute("aria-expanded", String(!fields.hidden));
    if (!fields.hidden) document.getElementById("spCurrentPassword").focus();
  }
  async function editAccountEmail() {
    const input = document.getElementById("accountEmail"), button = document.getElementById("accountEmailEdit");
    if (input.disabled) {
      input.disabled = false;
      button.textContent = "Salvar";
      input.focus();
      return;
    }
    if (!input.reportValidity()) return;
    button.disabled = true;
    try {
      const res = await fetch("/api/clinic/email", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: input.value }) });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "Erro ao atualizar e-mail.", "rose");
        return;
      }
      input.value = data.email;
      input.disabled = true;
      button.textContent = "Editar";
      if (currentUser) currentUser.email = data.email;
      const label = document.getElementById("topUserEmail");
      if (label) label.textContent = data.email;
      showToast("E-mail atualizado.", "emerald");
    } catch {
      showToast("Erro de conex\xE3o ao atualizar e-mail.", "rose");
    } finally {
      button.disabled = false;
    }
  }
  async function handleChangeOwnPassword(e) {
    e.preventDefault();
    const currentPassword = document.getElementById("spCurrentPassword")?.value || "";
    const newPassword = document.getElementById("spNewPassword")?.value || "";
    const confirmPassword = document.getElementById("spConfirmPassword")?.value || "";
    if (newPassword.length < 6) {
      showToast("A nova senha deve ter pelo menos 6 caracteres.", "amber");
      return;
    }
    if (newPassword !== confirmPassword) {
      showToast("A confirma\xE7\xE3o de senha n\xE3o confere.", "amber");
      return;
    }
    const btn = document.getElementById("btnChangeOwnPassword");
    if (btn) btn.disabled = true;
    try {
      const res = await fetch("/api/clinic/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.error || "Erro ao alterar senha", "rose");
        return;
      }
      document.getElementById("spCurrentPassword").value = "";
      document.getElementById("spNewPassword").value = "";
      document.getElementById("spConfirmPassword").value = "";
      document.getElementById("passwordFields").hidden = true;
      document.getElementById("togglePasswordFields").setAttribute("aria-expanded", "false");
      showToast("Senha atualizada.", "emerald");
    } catch {
      showToast("Erro de conex\xE3o ao alterar senha", "rose");
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  function setEmbeddedSignupProgress(lines, tone = "slate") {
    const box = document.getElementById("esProgressBox");
    if (!box) return;
    box.classList.remove("hidden");
    const colorCls = tone === "emerald" ? "border-[var(--pazo-accent-line)] bg-[var(--pazo-accent-soft)] text-[var(--pazo-accent)] " : tone === "rose" ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300" : "border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/70 text-neutral-700 dark:text-neutral-300";
    box.className = "p-3.5 rounded-xl border text-xs space-y-1 " + colorCls;
    box.innerHTML = lines.map((line) => "<div>" + escapeHtml(line) + "</div>").join("");
  }
  function ensureMetaSdkLoaded(appId, graphVersion) {
    if (window.FB && esInitializedAppId === appId) {
      return Promise.resolve();
    }
    if (esMetaSdkPromise && esInitializedAppId === appId) {
      return esMetaSdkPromise;
    }
    esInitializedAppId = appId;
    esMetaSdkPromise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error("Tempo esgotado ao carregar o SDK da Meta (connect.facebook.net)."));
      }, 12e3);
      const finishInit = () => {
        clearTimeout(timeout);
        try {
          window.FB.init({
            appId,
            autoLogAppEvents: true,
            xfbml: true,
            version: graphVersion || "v26.0"
          });
          resolve();
        } catch (err) {
          reject(err);
        }
      };
      if (window.FB) {
        finishInit();
        return;
      }
      window.fbAsyncInit = finishInit;
      if (!document.getElementById("facebook-jssdk")) {
        const js = document.createElement("script");
        js.id = "facebook-jssdk";
        js.async = true;
        js.defer = true;
        js.crossOrigin = "anonymous";
        js.src = "https://connect.facebook.net/pt_BR/sdk.js";
        js.onerror = () => {
          clearTimeout(timeout);
          reject(new Error("N\xE3o foi poss\xEDvel baixar o SDK da Meta. Verifique bloqueadores de an\xFAncio/popup."));
        };
        document.head.appendChild(js);
      }
    });
    return esMetaSdkPromise;
  }
  function handleMetaEmbeddedMessage(event) {
    if (!/^https:\/\/([a-z0-9-]+\.)?facebook\.com$/i.test(event.origin || "")) {
      return;
    }
    let data = event.data;
    if (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch {
        return;
      }
    }
    if (!data || data.type !== "WA_EMBEDDED_SIGNUP") return;
    if (data.event === "FINISH" || data.event === "FINISH_ONLY_WABA" || data.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING") {
      const payload = data.data || {};
      if (payload.waba_id) esSessionPayload.waba_id = String(payload.waba_id);
      if (payload.phone_number_id) esSessionPayload.phone_number_id = String(payload.phone_number_id);
      if (esPendingAuthCode && !esExchangeStarted) {
        if (esGraceTimer) clearTimeout(esGraceTimer);
        completeEmbeddedSignupExchange(esPendingAuthCode);
      }
    } else if (data.event === "CANCEL") {
      const step = data.data?.current_step || "autoriza\xE7\xE3o";
      setEmbeddedSignupProgress(["Fluxo cancelado pelo usu\xE1rio na etapa: " + step], "rose");
      resetEmbeddedSignupBtn();
    } else if (data.event === "ERROR") {
      const errMsg = data.data?.error_message || "Erro retornado pelo popup da Meta.";
      setEmbeddedSignupProgress(["Erro no Embedded Signup Meta: " + errMsg], "rose");
      resetEmbeddedSignupBtn();
    }
  }
  function resetEmbeddedSignupBtn() {
    const btn = document.getElementById("btnLaunchEmbeddedSignup");
    const txt = document.getElementById("btnLaunchEmbeddedSignupText");
    if (btn) btn.disabled = !canManageWorkspaceState || !clinicWhatsappState?.embedded_signup?.enabled;
    if (txt) txt.innerText = "Conectar com a Meta";
  }
  async function completeEmbeddedSignupExchange(code) {
    if (esExchangeStarted) return;
    esExchangeStarted = true;
    const pin = document.getElementById("esPinInput")?.value.trim() || "";
    setEmbeddedSignupProgress([
      "1. Autoriza\xE7\xE3o Meta recebida com sucesso.",
      "2. Autorizando o n\xFAmero e preparando o recebimento de mensagens..."
    ]);
    try {
      const res = await fetch("/api/clinic/whatsapp/embedded-signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code,
          numberScenario: document.getElementById("waNumberScenario").value,
          waba_id: esSessionPayload.waba_id,
          phone_number_id: esSessionPayload.phone_number_id,
          pin: pin || void 0
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setEmbeddedSignupProgress(["Falha ao concluir conex\xE3o: " + (data.error || "Erro desconhecido")], "rose");
        showToast(data.error || "Falha no Embedded Signup", "rose");
        return;
      }
      if (data.whatsapp) {
        clinicWhatsappState = data.whatsapp;
        renderWhatsappSettingsCard();
        applyCommercialLocks();
        updateWhatsappHeaderDot(data.whatsapp);
      }
      const steps = data.steps || {};
      const lines = [
        "\u2713 Autoriza\xE7\xE3o salva com seguran\xE7a.",
        steps.webhookSubscribed ? "\u2713 Webhook assinado automaticamente na conta WABA." : '\u26A0 Webhook n\xE3o foi assinado automaticamente \u2014 clique em "Testar Conex\xE3o & Diagn\xF3stico" abaixo.'
      ];
      if (pin) {
        lines.push(steps.phoneRegistered ? "\u2713 N\xFAmero registrado na Cloud API com o PIN informado." : "\u26A0 Registro via PIN n\xE3o conclu\xEDdo (pode j\xE1 estar registrado).");
      }
      if (Array.isArray(steps.warnings) && steps.warnings.length > 0) {
        steps.warnings.forEach((w) => lines.push("Aviso: " + w));
      }
      setEmbeddedSignupProgress(lines, "emerald");
      showToast("WhatsApp oficial conectado com sucesso!", "emerald");
      await runWhatsAppDiagnostics();
    } catch (err) {
      setEmbeddedSignupProgress(["Erro de rede ao finalizar Embedded Signup."], "rose");
      showToast("Erro de conex\xE3o ao concluir Embedded Signup", "rose");
    } finally {
      resetEmbeddedSignupBtn();
    }
  }
  async function launchMetaEmbeddedSignup() {
    if (!verifyNumberScenario()) return;
    if (!canManageWorkspaceState) return;
    const es = clinicWhatsappState?.embedded_signup;
    if (!es || !es.enabled || !es.app_id || !es.config_id) {
      showToast("Meta Embedded Signup ainda n\xE3o configurado no servidor.", "amber");
      return;
    }
    const pin = document.getElementById("esPinInput")?.value.trim() || "";
    if (pin && !/^\d{6}$/.test(pin)) {
      showToast("O PIN deve ter exatamente 6 d\xEDgitos num\xE9ricos (ou ficar vazio).", "amber");
      return;
    }
    if (!esListenerAttached) {
      window.addEventListener("message", handleMetaEmbeddedMessage);
      esListenerAttached = true;
    }
    esSessionPayload = { waba_id: null, phone_number_id: null };
    esPendingAuthCode = null;
    esExchangeStarted = false;
    if (esGraceTimer) clearTimeout(esGraceTimer);
    const btn = document.getElementById("btnLaunchEmbeddedSignup");
    const txt = document.getElementById("btnLaunchEmbeddedSignupText");
    if (btn) btn.disabled = true;
    if (txt) txt.innerText = "Aguardando janela da Meta...";
    setEmbeddedSignupProgress(["Carregando SDK oficial da Meta e abrindo janela de conex\xE3o..."]);
    try {
      await ensureMetaSdkLoaded(es.app_id, es.graph_version);
    } catch (err) {
      setEmbeddedSignupProgress([err?.message || "Falha ao carregar SDK da Meta."], "rose");
      showToast(err?.message || "Erro ao carregar SDK da Meta", "rose");
      resetEmbeddedSignupBtn();
      return;
    }
    window.FB.login(
      function(response) {
        if (response && response.authResponse && response.authResponse.code) {
          esPendingAuthCode = response.authResponse.code;
          if (esSessionPayload.waba_id && esSessionPayload.phone_number_id) {
            completeEmbeddedSignupExchange(esPendingAuthCode);
          } else {
            esGraceTimer = setTimeout(() => {
              if (esPendingAuthCode && !esExchangeStarted) {
                completeEmbeddedSignupExchange(esPendingAuthCode);
              }
            }, 1400);
          }
        } else {
          setEmbeddedSignupProgress(["Autoriza\xE7\xE3o n\xE3o conclu\xEDda ou cancelada na janela da Meta."], "rose");
          resetEmbeddedSignupBtn();
        }
      },
      {
        config_id: es.config_id,
        response_type: "code",
        override_default_response_type: true,
        extras: {
          setup: {},
          sessionInfoVersion: "3"
        }
      }
    );
  }
  async function handleSaveManualWhatsApp(e) {
    e.preventDefault();
    if (!verifyNumberScenario()) return;
    if (!canManageWorkspaceState) return;
    const phoneNumberId = document.getElementById("manualPhoneNumberId")?.value.trim() || "";
    const wabaId = document.getElementById("manualWabaId")?.value.trim() || "";
    const accessToken = document.getElementById("manualAccessToken")?.value.trim() || "";
    const btn = document.getElementById("btnSaveManualWa");
    if (btn) btn.disabled = true;
    try {
      const res = await fetch("/api/clinic/whatsapp/manual", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          numberScenario: document.getElementById("waNumberScenario").value,
          phoneNumberId,
          wabaId: wabaId || null,
          accessToken: accessToken || null
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.error || "Falha ao validar credenciais na Meta", "rose");
        return;
      }
      if (data.whatsapp) {
        clinicWhatsappState = data.whatsapp;
        renderWhatsappSettingsCard();
        applyCommercialLocks();
        updateWhatsappHeaderDot(data.whatsapp);
      }
      document.getElementById("manualAccessToken").value = "";
      showToast("N\xFAmero WhatsApp validado e conectado com sucesso!", "emerald");
      await runWhatsAppDiagnostics();
    } catch {
      showToast("Erro de conex\xE3o ao salvar credenciais", "rose");
    } finally {
      if (btn) btn.disabled = !canManageWorkspaceState;
    }
  }
  async function handleDisconnectWhatsApp() {
    if (!canManageWorkspaceState) return;
    if (!confirm("Desconectar o n\xFAmero WhatsApp desta cl\xEDnica? O atendimento autom\xE1tico ser\xE1 interrompido at\xE9 reconectar.")) {
      return;
    }
    try {
      const res = await fetch("/api/clinic/whatsapp/disconnect", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.error || "Erro ao desconectar WhatsApp", "rose");
        return;
      }
      if (data.whatsapp) {
        clinicWhatsappState = data.whatsapp;
        renderWhatsappSettingsCard();
        applyCommercialLocks();
        updateWhatsappHeaderDot(data.whatsapp);
      }
      const diagEl = document.getElementById("waDiagnosticsResults");
      if (diagEl) {
        diagEl.innerHTML = '<p class="text-[11px] text-amber-600 dark:text-amber-400">WhatsApp desconectado desta cl\xEDnica.</p>';
      }
      showToast("WhatsApp desconectado.", "amber");
    } catch {
      showToast("Erro de conex\xE3o ao desconectar", "rose");
    }
  }
  async function runWhatsAppDiagnostics() {
    const btn = document.getElementById("btnRunWaDiagnose");
    const container = document.getElementById("waDiagnosticsResults");
    const subBtn = document.getElementById("btnSubscribeWebhook");
    if (btn) btn.disabled = true;
    if (container) {
      container.innerHTML = '<div class="p-3 text-neutral-400 flex items-center gap-2"><i class="fa-solid fa-circle-notch fa-spin"></i><span>Verificando a conex\xE3o...</span></div>';
    }
    try {
      const res = await fetch("/api/clinic/whatsapp/diagnose", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        if (container) {
          container.innerHTML = '<div class="p-3 rounded-xl bg-rose-500/10 text-rose-500">' + escapeHtml(data.error || "Erro no diagn\xF3stico") + "</div>";
        }
        return;
      }
      if (data.whatsapp) {
        clinicWhatsappState = data.whatsapp;
        renderWhatsappSettingsCard();
        applyCommercialLocks();
        updateWhatsappHeaderDot(data.whatsapp);
      }
      if (subBtn) {
        subBtn.classList.toggle("hidden", !(data.canSubscribeWebhook && canManageWorkspaceState));
      }
      const checks = Array.isArray(data.checks) ? data.checks : [];
      if (container) {
        container.innerHTML = checks.map((c) => {
          let cls = "border-[var(--pazo-accent-line)] bg-[var(--pazo-accent-soft)] text-[var(--pazo-accent)] ";
          let icon = "fa-solid fa-circle-check text-[var(--pazo-accent)]";
          if (c.status === "warn") {
            cls = "border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-300";
            icon = "fa-solid fa-triangle-exclamation text-amber-500";
          } else if (c.status === "fail") {
            cls = "border-rose-500/30 bg-rose-500/5 text-rose-700 dark:text-rose-300";
            icon = "fa-solid fa-circle-xmark text-rose-500";
          }
          return '<div class="p-3 rounded-xl border ' + cls + ' flex items-start gap-2.5"><i class="' + icon + ' mt-0.5 text-sm shrink-0"></i><div class="min-w-0"><div class="font-bold text-neutral-900 dark:text-white">' + escapeHtml(c.label) + '</div><div class="text-[11px] opacity-90 break-words">' + escapeHtml(c.detail) + "</div></div></div>";
        }).join("");
      }
    } catch {
      if (container) {
        container.innerHTML = '<div class="p-3 rounded-xl bg-rose-500/10 text-rose-500">Erro de rede ao executar diagn\xF3stico.</div>';
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  async function handleSubscribeWebhook() {
    if (!canManageWorkspaceState) return;
    const btn = document.getElementById("btnSubscribeWebhook");
    if (btn) btn.disabled = true;
    try {
      const res = await fetch("/api/clinic/whatsapp/subscribe", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.error || "Erro ao assinar webhook no WABA", "rose");
        return;
      }
      showToast("Webhook assinado com sucesso no WABA!", "emerald");
      await runWhatsAppDiagnostics();
    } catch {
      showToast("Erro de rede ao assinar webhook", "rose");
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  function copyWebhookUrl() {
    const txt = document.getElementById("waWebhookUrlText")?.innerText || "";
    if (!txt) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(
        () => showToast("URL do Webhook copiada!", "emerald"),
        () => showToast("N\xE3o foi poss\xEDvel copiar automaticamente.", "amber")
      );
    }
  }
  function verifyNumberScenario() {
    if (document.getElementById("waNumberScenario").value === "new_dedicated") return true;
    showToast("Escolha um n\xFAmero novo e dedicado. N\xFAmeros existentes aguardam valida\xE7\xE3o do procedimento.", "amber");
    return false;
  }
  function updateNumberScenarioHint() {
    const existing = document.getElementById("waNumberScenario").value === "existing";
    document.getElementById("numberScenarioHint").textContent = existing ? "A conex\xE3o de n\xFAmeros existentes ainda precisa ser validada. N\xE3o prossiga sem confirmar as consequ\xEAncias para seu aplicativo e hist\xF3rico." : "Recomendamos um n\xFAmero dedicado a novos interessados.";
  }

  // src/client/workspace-templates.ts
  async function templateRequest(path = "/api/templates", method = "GET", body) {
    const response = await fetch(path, {
      method,
      ...body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "N\xE3o foi poss\xEDvel acessar os templates.");
    return data;
  }
  function loadTemplates() {
    return templateRequest().then((data) => Array.isArray(data.templates) ? data.templates : []);
  }
  async function loadTemplatePicker(picker, message) {
    if (!picker) return;
    while (picker.options.length > 1) picker.remove(1);
    picker.disabled = true;
    if (message) message.textContent = "Carregando templates\u2026";
    try {
      const templates = await loadTemplates();
      for (const template of templates) {
        const option = document.createElement("option");
        option.value = template.id;
        option.textContent = template.name;
        option.dataset.niche = template.businessNiche;
        option.dataset.agenda = String(template.modules.agenda);
        picker.append(option);
      }
      if (message) message.textContent = templates.length ? "" : "Sua conta ainda n\xE3o tem templates.";
    } catch (err) {
      if (message) message.textContent = err.message;
    } finally {
      picker.disabled = picker.options.length < 2;
    }
  }
  var createPicker = document.getElementById("createWorkspaceTemplate");
  createPicker?.addEventListener("change", () => {
    const selected = createPicker.options[createPicker.selectedIndex];
    if (!selected) return;
    const niche = document.getElementById("newWorkspaceNiche");
    const agenda = document.getElementById("newWorkspaceAgenda");
    if (niche) niche.value = selected.dataset.niche || "general";
    if (agenda) agenda.checked = selected.dataset.agenda !== "false";
  });
  async function loadAccountTemplates() {
    const target = document.getElementById("accountTemplatesList");
    if (!target) return;
    target.textContent = "Carregando templates\u2026";
    try {
      const templates = await loadTemplates();
      if (!templates.length) {
        target.textContent = "Voc\xEA ainda n\xE3o salvou templates.";
        return;
      }
      target.replaceChildren(...templates.map((template) => {
        const row = document.createElement("li");
        row.className = "flex items-start justify-between gap-3 py-2 border-b border-neutral-500/20";
        const copy = document.createElement("div");
        copy.className = "min-w-0 break-words";
        const name = document.createElement("strong");
        name.textContent = template.name;
        copy.append(name);
        if (template.description) {
          const description = document.createElement("p");
          description.className = "pazo-field-hint";
          description.textContent = template.description;
          copy.append(description);
        }
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "pazo-text-button";
        remove.textContent = "Excluir";
        remove.setAttribute("aria-label", "Excluir template " + template.name);
        remove.addEventListener("click", async () => {
          if (!window.confirm("Excluir o template \u201C" + template.name + "\u201D?")) return;
          remove.disabled = true;
          try {
            await templateRequest("/api/templates/" + encodeURIComponent(template.id), "DELETE");
            row.remove();
            if (!target.children.length) target.textContent = "Voc\xEA ainda n\xE3o salvou templates.";
          } catch (err) {
            showToast(err.message, "rose");
            remove.disabled = false;
          }
        });
        row.append(copy, remove);
        return row;
      }));
    } catch (err) {
      target.textContent = err.message;
    }
  }
  var save = document.getElementById("saveWorkspaceTemplateForm");
  var apply = document.getElementById("applyWorkspaceTemplateForm");
  var applyPicker = document.getElementById("applyWorkspaceTemplate");
  var applyButton = apply?.querySelector('button[type="submit"]');
  function refreshApplyButton() {
    if (applyButton) applyButton.disabled = !applyPicker?.value;
  }
  async function loadWorkspaceTemplates() {
    const section = document.getElementById("workspaceTemplateTools");
    if (!section) return;
    section.classList.toggle("hidden", !currentUser?.canManageWorkspace);
    if (!currentUser?.canManageWorkspace) return;
    refreshApplyButton();
    await loadTemplatePicker(applyPicker, document.getElementById("applyWorkspaceTemplateStatus"));
    refreshApplyButton();
  }
  save?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const sourceWorkspaceSlug = window.__PAZO_CONTEXT__?.workspaceSlug;
    if (!sourceWorkspaceSlug) return;
    const values = new FormData(save);
    const button = save.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    try {
      await templateRequest("/api/templates", "POST", {
        sourceWorkspaceSlug,
        name: values.get("name"),
        description: values.get("description")
      });
      save.reset();
      await loadWorkspaceTemplates();
      showToast("Template salvo na sua conta.", "emerald");
    } catch (err) {
      showToast(err.message, "rose");
    } finally {
      if (button) button.disabled = false;
    }
  });
  applyPicker?.addEventListener("change", refreshApplyButton);
  apply?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const templateId = applyPicker?.value;
    if (!templateId || !applyButton) return;
    if (!window.confirm("Aplicar o template substituir\xE1 o playbook, o nicho e os m\xF3dulos deste neg\xF3cio e pausar\xE1 a IA. Confirma?")) return;
    applyButton.disabled = true;
    applyPicker.disabled = true;
    try {
      await templateRequest("/api/workspace/apply-template", "POST", { templateId });
      apply.reset();
      await loadOnboarding();
      await Promise.all([loadClinicConfig(), loadWorkspaceSettingsView(), loadSidebarWorkspaces()]);
      showToast("Template aplicado. Revise as configura\xE7\xF5es antes de reativar a IA.", "emerald");
    } catch (err) {
      showToast(err.message, "rose");
    } finally {
      applyPicker.disabled = applyPicker.options.length < 2;
      refreshApplyButton();
    }
  });

  // src/client/settings-page.ts
  async function loadWorkspaceSettingsView2() {
    try {
      const res = await fetch("/api/workspace/settings");
      if (res.status === 401) {
        window.location.href = "/login";
        return;
      }
      if (res.status === 403) {
        showToast("Voc\xEA n\xE3o tem acesso \xE0s configura\xE7\xF5es deste neg\xF3cio.", "amber");
        selectNavigationTab("chat");
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "Erro ao carregar dados do neg\xF3cio", "rose");
        return;
      }
      const ws = data.workspace;
      const editName = document.getElementById("wsEditName");
      if (editName) editName.value = ws.name || "";
      document.getElementById("wsEditNiche").value = ws.businessNiche || "general";
      document.getElementById("wsEditAgenda").checked = ws.modules?.agenda === true;
      document.getElementById("wsEditTracking").checked = ws.modules?.tracking === true;
      document.getElementById("wsEditCrm").checked = ws.modules?.crm === true;
      document.getElementById("wsEditFollowup").checked = ws.modules?.followup === true;
      const statOwner = document.getElementById("wsStatOwner");
      if (statOwner) statOwner.textContent = workspaceDisplayName(ws.owner_name || "Voc\xEA");
      const statOwnerEmail = document.getElementById("wsStatOwnerEmail");
      if (statOwnerEmail) statOwnerEmail.textContent = ws.owner_email || "";
      const statCreated = document.getElementById("wsStatCreatedAt");
      if (statCreated) statCreated.textContent = formatWorkspaceDate(ws.created_at);
      renderWorkspaceMembers(data.members || [], data.invites || []);
      void loadWorkspaceTemplates();
      if (ws.modules?.agenda) loadBusinessProfessionals();
    } catch (err) {
      console.error("Erro ao carregar configura\xE7\xF5es do workspace:", err);
      showToast("Erro de conex\xE3o ao carregar neg\xF3cio", "rose");
    }
  }
  async function loadBusinessProfessionals() {
    const target = document.getElementById("businessProfessionalsList");
    if (!target) return;
    try {
      const response = await fetch("/api/professionals?active_only=1");
      if (!response.ok) throw new Error("Falha ao carregar profissionais");
      const data = await response.json();
      const rows = data.professionals || [];
      const dayNames = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "S\xE1b"];
      target.innerHTML = rows.length ? rows.map((p) => {
        let days = [];
        try {
          days = JSON.parse(p.working_days || "[]");
        } catch {
        }
        const dayText = Array.isArray(days) ? days.map((day) => dayNames[Number(day)] || "").filter(Boolean).join(", ") : "";
        const interval = p.break_start && p.break_end ? " \xB7 Intervalo " + p.break_start + "\u2013" + p.break_end : "";
        return '<div class="py-2 border-b border-neutral-200 dark:border-neutral-700"><b>' + escapeHtml(p.name || "Profissional") + "</b> \xB7 " + escapeHtml(p.specialty || "Atendimento geral") + " \xB7 " + escapeHtml(dayText + " " + (p.start_hour || "") + " \xE0s " + (p.end_hour || "") + interval) + "</div>";
      }).join("") : "Nenhum profissional ativo. Cadastre a equipe na Agenda.";
    } catch {
      target.textContent = "N\xE3o foi poss\xEDvel carregar a equipe agora.";
    }
  }
  function workspaceDisplayName(name) {
    return String(name || "").trim().split(/\s+/).slice(0, 2).join(" ") || "\u2014";
  }
  function formatWorkspaceDate(value) {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : "\u2014";
  }
  function renderWorkspaceMembers(members, invites = []) {
    const tbody = document.getElementById("wsMembersTableBody");
    if (!tbody) return;
    if ((!members || members.length === 0) && !invites.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="py-6 text-center text-neutral-400">Nenhum membro encontrado.</td></tr>';
      return;
    }
    const memberRows = members.map((m) => {
      const isOwner = m.role === "owner";
      const roleBadge = isOwner || m.role === "admin" ? '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400">Adm</span>' : '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">Membro</span>';
      const actionBtn = isOwner ? "\u2014" : `<button type="button" onclick="handleRevokeWorkspaceMember(${Number(m.user_id)})" class="px-2.5 py-1 rounded-lg text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/50 font-bold text-xs transition">Revogar</button>`;
      return `
      <tr class="hover:bg-neutral-50 dark:hover:bg-neutral-800/40 transition">
        <td class="py-3 px-4 font-bold text-neutral-900 dark:text-white">${escapeHtml(isOwner ? workspaceDisplayName(m.name) : m.name || "\u2014")}</td>
        <td class="py-3 px-4 text-neutral-600 dark:text-neutral-300 text-[11px]">${escapeHtml(m.email || "\u2014")}</td>
        <td class="py-3 px-4">${roleBadge}</td>
        <td class="py-3 px-4 text-neutral-400 text-[11px]">${formatWorkspaceDate(m.created_at)}</td>
        <td class="py-3 px-4 text-right">${actionBtn}</td>
      </tr>
    `;
    }).join("");
    const inviteRows = invites.map((invite) => `
    <tr class="bg-amber-50/40 dark:bg-amber-950/10">
      <td class="py-3 px-4 text-neutral-500">Convite pendente</td>
      <td class="py-3 px-4 text-neutral-600 dark:text-neutral-300 text-[11px]">${escapeHtml(invite.email)}</td>
      <td class="py-3 px-4">${invite.role === "admin" ? "Adm" : "Membro"}</td>
      <td class="py-3 px-4 text-neutral-400 text-[11px]">${formatWorkspaceDate(invite.created_at)}</td>
      <td class="py-3 px-4 text-right text-amber-700 dark:text-amber-400">Aguardando aceite</td>
    </tr>
  `).join("");
    tbody.innerHTML = memberRows + inviteRows;
  }
  async function handleUpdateWorkspaceName(event) {
    event.preventDefault();
    const btn = document.getElementById("btnSaveWsName");
    const nameInput = document.getElementById("wsEditName");
    if (!nameInput) return;
    btn.disabled = true;
    btn.textContent = "Salvando...";
    try {
      const res = await fetch("/api/workspace/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: nameInput.value.trim(),
          businessNiche: document.getElementById("wsEditNiche").value,
          modules: {
            agenda: document.getElementById("wsEditAgenda").checked,
            tracking: document.getElementById("wsEditTracking").checked,
            crm: document.getElementById("wsEditCrm").checked,
            followup: document.getElementById("wsEditFollowup").checked
          }
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao atualizar nome do neg\xF3cio.");
      await loadOnboarding();
      await loadClinicConfig();
      await loadWorkspaceSettingsView2();
      await loadSidebarWorkspaces();
      for (const id of ["spClinicName", "cfgClinicName"]) {
        const el = document.getElementById(id);
        if (el) el.value = nameInput.value.trim();
      }
      showToast("Configura\xE7\xF5es do neg\xF3cio salvas.", "emerald");
      const topBadge = document.getElementById("topClinicNameBadge");
      if (topBadge) topBadge.innerText = nameInput.value.trim();
    } catch (err) {
      showToast(err.message, "rose");
    } finally {
      btn.disabled = false;
      btn.textContent = "Salvar";
    }
  }
  async function handleInviteWorkspaceMember(event) {
    event.preventDefault();
    const emailInput = document.getElementById("wsInviteEmail");
    const roleSelect = document.getElementById("wsInviteRole");
    const btn = document.getElementById("btnWsInviteSubmit");
    const feedback = document.getElementById("wsInviteFeedback");
    if (!emailInput || !btn) return;
    btn.disabled = true;
    btn.textContent = "Enviando convite...";
    if (feedback) feedback.classList.add("hidden");
    try {
      const res = await fetch("/api/workspace/members", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: emailInput.value.trim(),
          role: roleSelect ? roleSelect.value : "member"
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao enviar convite.");
      if (feedback) {
        feedback.className = "p-2.5 rounded-lg text-xs bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800";
        feedback.textContent = data.message || "Convite enviado com sucesso!";
        feedback.classList.remove("hidden");
      }
      showToast(data.message || "Convite enviado!", "emerald");
      emailInput.value = "";
      loadWorkspaceSettingsView2();
    } catch (err) {
      if (feedback) {
        feedback.className = "p-2.5 rounded-lg text-xs bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800";
        feedback.textContent = err.message;
        feedback.classList.remove("hidden");
      }
      showToast(err.message, "rose");
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-user-plus text-[11px]"></i><span>Liberar acesso</span>';
    }
  }
  async function handleRevokeWorkspaceMember(userId) {
    if (!confirm("Tem certeza de que deseja revogar o acesso deste usu\xE1rio a este neg\xF3cio?")) return;
    try {
      const res = await fetch("/api/workspace/members/" + userId, {
        method: "DELETE"
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao revogar acesso.");
      showToast("Acesso revogado com sucesso.", "emerald");
      loadWorkspaceSettingsView2();
    } catch (err) {
      showToast(err.message, "rose");
    }
  }
  async function loadAccountWorkspaces() {
    const tbody = document.getElementById("accountWorkspacesTableBody");
    if (!tbody) return;
    try {
      const res = await fetch("/api/workspaces");
      if (!res.ok) return;
      const data = await res.json();
      renderAccountWorkspaces(data.workspaces || [], data.userSlug || window.__PAZO_CONTEXT__?.userSlug || "");
    } catch (err) {
      console.debug("Falha ao carregar workspaces da conta:", err);
    }
  }
  function renderAccountWorkspaces(workspaces, userSlug) {
    const tbody = document.getElementById("accountWorkspacesTableBody");
    if (!tbody) return;
    if (!workspaces || workspaces.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="py-6 text-center text-neutral-400">Nenhum neg\xF3cio encontrado.</td></tr>';
      return;
    }
    const activeWsSlug = window.__PAZO_CONTEXT__?.workspaceSlug || "";
    tbody.innerHTML = workspaces.map((ws) => {
      const isCurrent = activeWsSlug && (activeWsSlug === ws.slug || activeWsSlug === ws.id);
      const isOwner = !!ws.is_owner;
      const accessBadge = isOwner || ws.role === "admin" ? '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400">Adm</span>' : '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">Membro</span>';
      const ownerText = isOwner ? '<span class="text-neutral-500 font-medium">Voc\xEA</span>' : `<span class="text-neutral-900 dark:text-white font-medium">${escapeHtml(workspaceDisplayName(ws.owner_name || "Outro usu\xE1rio"))}</span><span class="block text-[10px] text-neutral-400">${escapeHtml(ws.owner_email || "")}</span>`;
      const phoneText = ws.wa_configured ? `<span class="text-emerald-600 dark:text-emerald-400 text-[11px]"><i class="fa-brands fa-whatsapp mr-1"></i>${escapeHtml(ws.display_phone || "Conectado")}</span>` : '<span class="text-neutral-400 text-xs">N\xE3o conectado</span>';
      const enterUrl = userSlug ? `/${userSlug}/${ws.slug || ws.id}` : `/${ws.slug || ws.id}`;
      const actionHtml = isCurrent ? '<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-500"><i class="fa-solid fa-check text-[10px]"></i> Atual</span>' : `<a href="${escapeHtml(enterUrl)}" class="pazo-primary inline-flex items-center gap-1.5 py-1.5 px-3 text-xs font-bold shadow-sm transition"><span>Acessar</span><i class="fa-solid fa-arrow-right text-[10px]"></i></a>`;
      return `
      <tr class="hover:bg-neutral-50 dark:hover:bg-neutral-800/40 transition">
        <td class="py-3 px-4">
          <div class="font-bold text-neutral-900 dark:text-white">${escapeHtml(ws.name)}</div>
        </td>
        <td class="py-3 px-4">${accessBadge}</td>
        <td class="py-3 px-4">${ownerText}</td>
        <td class="py-3 px-4">${phoneText}</td>
        <td class="py-3 px-4 text-right">${actionHtml}</td>
      </tr>
    `;
    }).join("");
  }
  async function loadAccountInvites() {
    const list = document.getElementById("accountInvitesList");
    if (!list) return;
    try {
      const res = await fetch("/api/workspace/invites");
      if (!res.ok) throw new Error("N\xE3o foi poss\xEDvel carregar os convites.");
      const data = await res.json();
      renderAccountInvites(data.invites || []);
    } catch (err) {
      list.innerHTML = '<p class="text-xs text-rose-600">N\xE3o foi poss\xEDvel carregar os convites. Tente novamente.</p>';
    }
  }
  function renderAccountInvites(invites) {
    const list = document.getElementById("accountInvitesList");
    const count = document.getElementById("accountInvitesCount");
    if (!list) return;
    if (count) {
      count.textContent = String(invites.length);
      count.classList.toggle("hidden", invites.length === 0);
    }
    if (!invites.length) {
      list.innerHTML = '<p class="text-xs text-neutral-400">Voc\xEA n\xE3o tem convites pendentes.</p>';
      return;
    }
    list.innerHTML = invites.map((invite) => `
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-neutral-200 dark:border-neutral-800 p-4">
      <div class="min-w-0">
        <p class="font-bold text-sm text-neutral-900 dark:text-white">${escapeHtml(invite.workspace_name)}</p>
        <p class="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Convite de ${escapeHtml(workspaceDisplayName(invite.invited_by_name))} \xB7 ${invite.role === "admin" ? "Adm" : "Membro"} \xB7 ${formatWorkspaceDate(invite.created_at)}</p>
      </div>
      <button type="button" data-invite-id="${escapeHtml(invite.id)}" onclick="acceptAccountWorkspaceInvite(this)" class="pazo-primary px-4 py-2 text-xs font-bold shrink-0">Aceitar convite</button>
    </div>
  `).join("");
  }
  async function acceptAccountWorkspaceInvite(button) {
    const inviteId = button?.dataset.inviteId;
    if (!inviteId) return;
    button.disabled = true;
    try {
      const res = await fetch("/api/workspace/invites/" + encodeURIComponent(inviteId) + "/accept", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "N\xE3o foi poss\xEDvel aceitar o convite.");
      await Promise.all([loadAccountInvites(), loadAccountWorkspaces(), loadSidebarWorkspaces()]);
      showToast("Convite aceito! O neg\xF3cio j\xE1 aparece na sua conta.", "emerald");
    } catch (err) {
      if (button) button.disabled = false;
      showToast(err.message || "N\xE3o foi poss\xEDvel aceitar o convite.", "rose");
    }
  }
  Object.assign(window, whatsapp_connect_exports, {
    loadAccountTemplates,
    loadTemplatePicker,
    loadWorkspaceSettingsView: loadWorkspaceSettingsView2,
    loadBusinessProfessionals,
    workspaceDisplayName,
    formatWorkspaceDate,
    renderWorkspaceMembers,
    handleUpdateWorkspaceName,
    handleInviteWorkspaceMember,
    handleRevokeWorkspaceMember,
    loadAccountWorkspaces,
    renderAccountWorkspaces,
    loadAccountInvites,
    renderAccountInvites,
    acceptAccountWorkspaceInvite
  });
})();
