"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };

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
  var canConnectOAuth = true;
  function showStatus(account) {
    const label = document.getElementById("settingsInstagramStatus");
    const start = connect(), stop = disconnect();
    if (!label || !start || !stop) return;
    const profile = account.username ? "@" + account.username.replace(/^@/, "") : account.display_name;
    label.textContent = account.status === "connected" ? profile ? "Conectado \xB7 " + profile : "Conectado" : account.status === "error" ? "Reconex\xE3o necess\xE1ria" : "Desconectado";
    start.textContent = account.status === "error" ? "Reconectar com Instagram ou Facebook" : "Conectar com Instagram ou Facebook";
    start.hidden = account.status === "connected";
    start.disabled = busy || !canConnectOAuth || !account.configured;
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
      canConnectOAuth = data.canConnectOAuth !== false;
      showStatus(data.instagram);
      const url = new URL(window.location.href);
      const result = url.searchParams.get("instagram_connection");
      if (result) {
        message.textContent = Object.hasOwn(connectionMessages, result) ? connectionMessages[result] : connectionMessages.failed;
        url.searchParams.delete("instagram_connection");
        window.history.replaceState(null, "", url.pathname + url.search + url.hash);
      } else if (!canConnectOAuth && data.instagram.status !== "connected") {
        message.textContent = "A conex\xE3o inicial do Instagram com a Meta deve ser feita pelo titular no painel principal (pazo.dev).";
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
    if (!stop || !message || busy) return;
    await window.pazoUI.runConfirmedAction({
      title: "Desconectar o Instagram?",
      message: "O atendimento deste perfil pelo Pazo ser\xE1 interrompido.",
      action: "Desconectar Instagram",
      danger: true,
      opener: stop
    }, async () => {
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
  });

  // src/client/whatsapp-connect.ts
  var whatsapp_connect_exports = {};
  __export(whatsapp_connect_exports, {
    completeEmbeddedSignupExchange: () => completeEmbeddedSignupExchange,
    ensureMetaSdkLoaded: () => ensureMetaSdkLoaded,
    handleDisconnectWhatsApp: () => handleDisconnectWhatsApp,
    handleMetaEmbeddedMessage: () => handleMetaEmbeddedMessage,
    launchMetaEmbeddedSignup: () => launchMetaEmbeddedSignup,
    loadClinicSettingsView: () => loadClinicSettingsView,
    openWhatsAppPin: () => openWhatsAppPin,
    renderWhatsappSettingsCard: () => renderWhatsappSettingsCard
  });
  var clinicWhatsappState = null;
  var canManageWorkspaceState = false;
  var canConnectOAuthState = true;
  var esMetaSdkPromise = null;
  var esInitializedAppId = null;
  var esListenerAttached = false;
  var esSessionPayload = null;
  var esAttemptId = null;
  var syncTimer;
  var esPendingAuthCode = null;
  var esExchangeStarted = false;
  var esGraceTimer = null;
  var esBusy = false;
  var esNotice = "";
  async function loadClinicSettingsView() {
    try {
      const res = await fetch("/api/clinic/whatsapp/status");
      if (res.status === 401) {
        window.location.href = "/login";
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "N\xE3o foi poss\xEDvel consultar o WhatsApp.");
      clinicWhatsappState = data.whatsapp;
      canManageWorkspaceState = Boolean(data.canManageWorkspace);
      canConnectOAuthState = data.canConnectOAuth !== false;
      esNotice = "";
      renderWhatsappSettingsCard();
    } catch (error) {
      const message = error instanceof Error ? error.message : "N\xE3o foi poss\xEDvel consultar o WhatsApp.";
      const noticeEl = document.getElementById("settingsWhatsappNotice");
      if (noticeEl) noticeEl.textContent = message;
      const connectBtn = document.getElementById("btnLaunchEmbeddedSignup");
      if (connectBtn) connectBtn.disabled = true;
      showToast(message, "rose");
    }
  }
  function renderWhatsappSettingsCard() {
    const wa = clinicWhatsappState;
    if (!wa) return;
    const statusEl = document.getElementById("settingsWhatsappStatus");
    const noticeEl = document.getElementById("settingsWhatsappNotice");
    const connectBtn = document.getElementById("btnLaunchEmbeddedSignup");
    const disconnectBtn = document.getElementById("btnDisconnectWhatsapp");
    const es = wa.embedded_signup;
    const esEnabled = Boolean(es?.enabled);
    const pending = wa.pending_signup_id;
    const needsReconnect = Boolean(wa.configured && (wa.health_status === "disconnected" || wa.health_status === "error"));
    const connected = Boolean(wa.configured && !needsReconnect);
    if (statusEl) {
      if (connected) {
        const details = [wa.display_phone_number, wa.verified_name].filter(Boolean).join(" \xB7 ");
        const label = wa.connection_mode === "coexistence" ? "Conectado com Coexist\xEAncia" : "Conectado";
        statusEl.textContent = details ? label + " \xB7 " + details : label;
      } else if (needsReconnect) {
        statusEl.textContent = "Reconex\xE3o necess\xE1ria";
      } else {
        statusEl.textContent = "Desconectado";
      }
    }
    if (connectBtn) {
      connectBtn.textContent = esBusy ? "Aguardando janela da Meta\u2026" : pending ? "Continuar conex\xE3o" : needsReconnect ? "Reconectar WhatsApp" : "Conectar WhatsApp";
      connectBtn.hidden = connected && !pending;
      connectBtn.disabled = esBusy || !canManageWorkspaceState || !canConnectOAuthState || !esEnabled;
    }
    if (disconnectBtn) {
      disconnectBtn.hidden = !(wa.configured && canManageWorkspaceState);
      disconnectBtn.disabled = esBusy;
    }
    if (noticeEl) {
      if (esNotice) {
        noticeEl.textContent = esNotice;
      } else if (!canManageWorkspaceState) {
        noticeEl.textContent = "Somente o respons\xE1vel pela conta pode conectar ou desconectar o n\xFAmero.";
      } else if (!canConnectOAuthState && !connected) {
        noticeEl.textContent = "A conex\xE3o inicial do WhatsApp com a Meta deve ser feita pelo titular no painel principal (pazo.dev).";
      } else if (!esEnabled && !connected) {
        noticeEl.textContent = "A conex\xE3o com o WhatsApp est\xE1 indispon\xEDvel neste ambiente.";
      } else if (pending) {
        noticeEl.textContent = "Continue a conex\xE3o para concluir a configura\xE7\xE3o na Meta.";
      } else if (needsReconnect) {
        noticeEl.textContent = "Reconecte o n\xFAmero para voltar a receber e enviar mensagens.";
      } else {
        noticeEl.textContent = "";
      }
    }
    const pinButton = document.getElementById("btnWhatsappPin");
    if (pinButton) {
      pinButton.hidden = !wa.can_reveal_pin;
      pinButton.disabled = esBusy;
    }
    const hint = document.getElementById("settingsWhatsappHint");
    if (hint) hint.hidden = connected;
    renderSyncStatus(wa);
  }
  function renderSyncStatus(wa) {
    const status = document.getElementById("settingsWhatsappSync");
    if (!status) return;
    clearTimeout(syncTimer);
    const labels = {
      pending: "Aguardando in\xEDcio",
      requesting: "Solicitando \xE0 Meta",
      syncing: "Sincronizando",
      complete: "Importa\xE7\xE3o conclu\xEDda",
      declined: "Compartilhamento recusado",
      failed: "Falha na importa\xE7\xE3o",
      canceled: "Importa\xE7\xE3o interrompida"
    };
    const sync = wa.sync ?? [];
    status.hidden = sync.length === 0;
    status.textContent = sync.map((item) => {
      const name = item.kind === "history" ? "Hist\xF3rico" : "Contatos";
      return name + " \xB7 " + (labels[item.status] ?? "") + (item.status === "syncing" && item.progress ? " " + item.progress + "%" : "");
    }).join("  |  ");
    if (sync.some((item) => ["pending", "requesting", "syncing"].includes(item.status))) {
      syncTimer = setTimeout(async () => {
        if (document.getElementById("viewSettings")?.classList.contains("hidden") || esBusy) return;
        try {
          const response = await fetch("/api/clinic/whatsapp/status");
          if (response.ok && clinicWhatsappState === wa && !esBusy) {
            clinicWhatsappState = (await response.json()).whatsapp;
            renderWhatsappSettingsCard();
          }
        } catch {
          if (clinicWhatsappState === wa) renderSyncStatus(wa);
        }
      }, 8e3);
    }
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
        document.getElementById("facebook-jssdk")?.remove();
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
          js.remove();
          reject(new Error("N\xE3o foi poss\xEDvel baixar o SDK da Meta. Verifique bloqueadores de an\xFAncio/popup."));
        };
        document.head.appendChild(js);
      }
    });
    return esMetaSdkPromise;
  }
  function stopSignup(message) {
    clearTimeout(esGraceTimer ?? void 0);
    esAttemptId = null;
    esSessionPayload = null;
    esPendingAuthCode = null;
    esBusy = false;
    esNotice = message;
    renderWhatsappSettingsCard();
  }
  function handleMetaEmbeddedMessage(event) {
    if (!esAttemptId || esExchangeStarted || !/^https:\/\/([a-z0-9-]+\.)?facebook\.com$/i.test(event.origin || "")) return;
    let data = event.data;
    if (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch {
        return;
      }
    }
    if (data?.type !== "WA_EMBEDDED_SIGNUP") return;
    if (data.event === "CANCEL" || data.event === "ERROR") {
      stopSignup(data.event === "CANCEL" ? "Conex\xE3o cancelada." : "N\xE3o foi poss\xEDvel concluir a conex\xE3o com a Meta.");
      return;
    }
    if (data.event !== "FINISH" && data.event !== "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING") return;
    const payload = data.data;
    if (!payload || typeof payload.phone_number_id !== "string" || !Array.isArray(payload.messaging_account_ids) || typeof payload.is_on_biz_app !== "boolean") {
      stopSignup("A Meta n\xE3o retornou os dados do cadastro v5. Abra a conex\xE3o novamente.");
      return;
    }
    esSessionPayload = {
      phone_number_id: payload.phone_number_id,
      messaging_account_ids: payload.messaging_account_ids,
      is_on_biz_app: payload.is_on_biz_app
    };
    if (esPendingAuthCode) void completeEmbeddedSignupExchange(esAttemptId, esPendingAuthCode, esSessionPayload);
  }
  async function completeEmbeddedSignupExchange(attemptId, code, session) {
    if (esExchangeStarted) return;
    clearTimeout(esGraceTimer ?? void 0);
    esExchangeStarted = true;
    esBusy = true;
    esNotice = "Concluindo conex\xE3o com a Meta\u2026";
    renderWhatsappSettingsCard();
    try {
      const res = await fetch("/api/clinic/whatsapp/embedded-signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ attempt_id: attemptId, code, ...session })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        if (clinicWhatsappState) clinicWhatsappState.pending_signup_id = data.pending_signup_id ?? null;
        esNotice = data.error || "N\xE3o foi poss\xEDvel concluir a conex\xE3o.";
        showToast(esNotice, "rose");
        return;
      }
      if (data.whatsapp) {
        clinicWhatsappState = data.whatsapp;
        applyCommercialLocks();
      }
      esNotice = "WhatsApp conectado.";
      showToast(esNotice, "emerald");
      await window.loadOnboarding?.();
    } catch {
      try {
        const status = await fetch("/api/clinic/whatsapp/status");
        if (status.ok) clinicWhatsappState = (await status.json()).whatsapp;
      } catch {
      }
      esNotice = "A conex\xE3o foi interrompida. Confira o status e tente novamente.";
      showToast(esNotice, "rose");
    } finally {
      esAttemptId = null;
      esPendingAuthCode = null;
      esSessionPayload = null;
      esExchangeStarted = false;
      esBusy = false;
      renderWhatsappSettingsCard();
    }
  }
  async function launchMetaEmbeddedSignup() {
    if (!canManageWorkspaceState || !canConnectOAuthState || esBusy) return;
    const es = clinicWhatsappState?.embedded_signup;
    if (!es?.enabled || !es.app_id || !es.config_id) {
      showToast("A conex\xE3o com o WhatsApp est\xE1 indispon\xEDvel neste ambiente.", "amber");
      return;
    }
    if (clinicWhatsappState?.pending_signup_id) {
      await completeEmbeddedSignupExchange(clinicWhatsappState.pending_signup_id);
      return;
    }
    if (!esListenerAttached) {
      window.addEventListener("message", handleMetaEmbeddedMessage);
      esListenerAttached = true;
    }
    esBusy = true;
    esNotice = "Abrindo janela da Meta\u2026";
    renderWhatsappSettingsCard();
    try {
      const [response] = await Promise.all([
        fetch("/api/clinic/whatsapp/embedded-signup/start", { method: "POST" }),
        ensureMetaSdkLoaded(es.app_id, es.graph_version).catch((error) => {
          esMetaSdkPromise = null;
          esInitializedAppId = null;
          throw error;
        })
      ]);
      const data = await response.json();
      if (!response.ok || typeof data.attempt_id !== "string") throw new Error(data.error || "N\xE3o foi poss\xEDvel iniciar a conex\xE3o.");
      const attemptId = data.attempt_id;
      esAttemptId = attemptId;
      window.FB.login((response2) => {
        if (esAttemptId !== attemptId) return;
        const code = response2?.authResponse?.code;
        if (!code) {
          stopSignup("Conex\xE3o cancelada.");
          return;
        }
        esPendingAuthCode = code;
        if (esSessionPayload) void completeEmbeddedSignupExchange(attemptId, code, esSessionPayload);
        else esGraceTimer = setTimeout(() => stopSignup("A Meta n\xE3o confirmou o n\xFAmero selecionado. Tente conectar novamente."), 6e3);
      }, {
        config_id: es.config_id,
        response_type: "code",
        override_default_response_type: true,
        extras: { version: "v5" }
      });
    } catch (error) {
      stopSignup(error instanceof Error ? error.message : "N\xE3o foi poss\xEDvel iniciar a conex\xE3o.");
      showToast(esNotice, "rose");
    }
  }
  var pinDialog = document.getElementById("whatsappPinDialog");
  var pinForm = document.getElementById("whatsappPinForm");
  var pinPassword = document.getElementById("whatsappPinPassword");
  var pinResult = document.getElementById("whatsappPinResult");
  var pinView = 0;
  function openWhatsAppPin() {
    if (clinicWhatsappState?.can_reveal_pin && pinDialog && !pinDialog.open) pinDialog.showModal();
  }
  pinDialog?.addEventListener("close", () => {
    pinView++;
    pinForm?.reset();
    if (pinResult) pinResult.textContent = "";
  });
  pinForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!pinPassword || !pinResult) return;
    const submit = document.getElementById("whatsappPinSubmit");
    if (submit?.disabled) return;
    if (submit) submit.disabled = true;
    const view = ++pinView;
    pinResult.textContent = "Verificando senha\u2026";
    const currentPassword = pinPassword.value;
    pinPassword.value = "";
    try {
      const response = await fetch("/api/clinic/whatsapp/registration-pin", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currentPassword })
      });
      const data = await response.json();
      if (view === pinView && pinDialog?.open) pinResult.textContent = response.ok ? "PIN de registro \xB7 " + data.pin : data.error;
    } catch {
      if (view === pinView) pinResult.textContent = "N\xE3o foi poss\xEDvel consultar o PIN. Tente novamente.";
    } finally {
      if (submit) submit.disabled = false;
    }
  });
  async function handleDisconnectWhatsApp() {
    if (!canManageWorkspaceState || esBusy) return;
    const opener = document.getElementById("btnDisconnectWhatsapp") || void 0;
    await window.pazoUI.runConfirmedAction(
      {
        title: "Desconectar o WhatsApp?",
        message: clinicWhatsappState?.has_registration_pin ? "Guarde o PIN de registro antes de desconectar. O atendimento autom\xE1tico ser\xE1 interrompido." : "O atendimento autom\xE1tico ser\xE1 interrompido at\xE9 reconectar.",
        action: "Desconectar WhatsApp",
        danger: true,
        opener
      },
      async () => {
        esBusy = true;
        renderWhatsappSettingsCard();
        try {
          const res = await fetch("/api/clinic/whatsapp/disconnect", { method: "POST" });
          const data = await res.json();
          if (!res.ok || !data.success) {
            showToast(data.error || "Erro ao desconectar WhatsApp.", "rose");
            return;
          }
          if (data.whatsapp) {
            clinicWhatsappState = data.whatsapp;
            applyCommercialLocks();
          }
          esNotice = "WhatsApp desconectado.";
          showToast(esNotice, "emerald");
          await window.loadOnboarding?.();
        } catch {
          showToast("Erro de conex\xE3o ao desconectar.", "rose");
        } finally {
          esBusy = false;
          renderWhatsappSettingsCard();
        }
      }
    );
  }

  // src/client/settings-page.ts
  async function loadWorkspaceSettingsView() {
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
      window.setBusinessWorkspaceMeta?.({
        health: ws.modules?.health === true,
        activeProfessionalsCount: Number(ws.active_professionals_count ?? 0),
        modules: ws.modules
      });
      for (const element of document.querySelectorAll('[data-module="health"]')) {
        if (element.closest?.("#viewWorkspaceSettings")) continue;
        element.classList.toggle("hidden", ws.modules?.health !== true);
      }
    } catch (err) {
      console.error("Erro ao carregar configura\xE7\xF5es do workspace:", err);
      showToast("Erro de conex\xE3o ao carregar neg\xF3cio", "rose");
    }
  }
  function workspaceDisplayName(name) {
    return String(name || "").trim().split(/\s+/).slice(0, 2).join(" ") || "\u2014";
  }
  function formatWorkspaceDate(value) {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : "\u2014";
  }
  async function handleUpdateWorkspaceName(event) {
    if (event) event.preventDefault();
    const btn = document.getElementById("btnSaveWsName");
    const nameInput = document.getElementById("wsEditName");
    if (!nameInput) return;
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Salvando...";
    }
    try {
      const res = await fetch("/api/workspace/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: nameInput.value.trim(),
          modules: {
            agenda: true,
            tracking: true,
            crm: true,
            followup: true,
            health: document.querySelector('input[name="wsHealthMode"]:checked')?.value === "yes"
          }
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao atualizar nome do neg\xF3cio.");
      await loadOnboarding();
      await loadClinicConfig();
      await loadWorkspaceSettingsView();
      await loadSidebarWorkspaces();
      showToast("Configura\xE7\xF5es do neg\xF3cio salvas.", "emerald");
      const topBadge = document.getElementById("topClinicNameBadge");
      if (topBadge) topBadge.innerText = nameInput.value.trim();
    } catch (err) {
      showToast(err.message, "rose");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Salvar";
      }
    }
  }
  function togglePasswordFields() {
    const fields = document.getElementById("passwordFields");
    if (!fields) return;
    fields.hidden = !fields.hidden;
    document.getElementById("togglePasswordFields")?.setAttribute("aria-expanded", String(!fields.hidden));
    if (!fields.hidden) document.getElementById("spCurrentPassword")?.focus();
  }
  async function editAccountEmail() {
    const input = document.getElementById("accountEmail");
    const button = document.getElementById("accountEmailEdit");
    if (!input || !button) return;
    if (input.disabled) {
      input.disabled = false;
      button.textContent = "Salvar";
      input.focus();
      return;
    }
    if (!window.pazoUI.validateField(input)) return;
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
      if (window.currentUser) window.currentUser.email = data.email;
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
    const password = document.getElementById("spNewPassword");
    const confirmation = document.getElementById("spConfirmPassword");
    const newPassword = password.value;
    const form = document.getElementById("ownPasswordForm");
    window.pazoUI.formError(form);
    if (newPassword.length < 6) {
      window.pazoUI.showFieldErrors([{
        field: password,
        message: "A nova senha deve ter pelo menos 6 caracteres.",
        resolved: () => password.value.length >= 6
      }]);
      return;
    }
    if (newPassword !== confirmation.value) {
      window.pazoUI.showFieldErrors([{
        field: confirmation,
        message: "A confirma\xE7\xE3o de senha n\xE3o confere.",
        resolved: () => password.value === confirmation.value
      }]);
      return;
    }
    const btn = document.getElementById("btnChangeOwnPassword");
    if (btn?.disabled) return;
    if (btn) btn.disabled = true;
    try {
      const res = await fetch("/api/clinic/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        window.pazoUI.formError(form, data.error || "N\xE3o foi poss\xEDvel alterar a senha.");
        return;
      }
      document.getElementById("spCurrentPassword").value = "";
      password.value = "";
      confirmation.value = "";
      const fields = document.getElementById("passwordFields");
      if (fields) fields.hidden = true;
      document.getElementById("togglePasswordFields")?.setAttribute("aria-expanded", "false");
      showToast("Senha atualizada.", "emerald");
    } catch {
      window.pazoUI.formError(form, "Erro de conex\xE3o ao alterar a senha.");
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  Object.assign(window, whatsapp_connect_exports, {
    loadInstagramStatus,
    loadWorkspaceSettingsView,
    workspaceDisplayName,
    formatWorkspaceDate,
    handleUpdateWorkspaceName,
    togglePasswordFields,
    editAccountEmail,
    handleChangeOwnPassword
  });
})();
