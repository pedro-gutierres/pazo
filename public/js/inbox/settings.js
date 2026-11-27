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
    renderWhatsappSettingsCard: () => renderWhatsappSettingsCard
  });
  var clinicWhatsappState = null;
  var canManageWorkspaceState = false;
  var esMetaSdkPromise = null;
  var esInitializedAppId = null;
  var esListenerAttached = false;
  var esSessionPayload = { waba_id: null, phone_number_id: null };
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
    const needsReconnect = Boolean(wa.configured && (wa.health_status === "disconnected" || wa.health_status === "error"));
    const connected = Boolean(wa.configured && !needsReconnect);
    if (statusEl) {
      if (connected) {
        const details = [wa.display_phone_number, wa.verified_name].filter(Boolean).join(" \xB7 ");
        statusEl.textContent = details ? "Conectado \xB7 " + details : "Conectado";
      } else if (needsReconnect) {
        statusEl.textContent = "Reconex\xE3o necess\xE1ria";
      } else {
        statusEl.textContent = "Desconectado";
      }
    }
    if (connectBtn) {
      connectBtn.textContent = esBusy ? "Aguardando janela da Meta\u2026" : needsReconnect ? "Reconectar com a Meta" : "Conectar com a Meta";
      connectBtn.hidden = connected;
      connectBtn.disabled = esBusy || !canManageWorkspaceState || !esEnabled;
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
      } else if (!esEnabled && !connected) {
        noticeEl.textContent = "A conex\xE3o com o WhatsApp est\xE1 indispon\xEDvel neste ambiente.";
      } else if (needsReconnect) {
        noticeEl.textContent = "Reconecte o n\xFAmero para voltar a receber e enviar mensagens.";
      } else {
        noticeEl.textContent = "";
      }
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
        void completeEmbeddedSignupExchange(esPendingAuthCode);
      }
    } else if (data.event === "CANCEL") {
      esBusy = false;
      esNotice = "Conex\xE3o cancelada.";
      renderWhatsappSettingsCard();
    } else if (data.event === "ERROR") {
      esBusy = false;
      esNotice = data.data?.error_message || "N\xE3o foi poss\xEDvel concluir a conex\xE3o com a Meta.";
      renderWhatsappSettingsCard();
    }
  }
  async function completeEmbeddedSignupExchange(code) {
    if (esExchangeStarted) return;
    esExchangeStarted = true;
    esNotice = "Concluindo conex\xE3o com a Meta\u2026";
    renderWhatsappSettingsCard();
    try {
      const res = await fetch("/api/clinic/whatsapp/embedded-signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code,
          waba_id: esSessionPayload.waba_id,
          phone_number_id: esSessionPayload.phone_number_id
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        esNotice = data.error || "N\xE3o foi poss\xEDvel concluir a conex\xE3o.";
        showToast(esNotice, "rose");
        return;
      }
      if (data.whatsapp) {
        clinicWhatsappState = data.whatsapp;
        applyCommercialLocks();
      }
      const webhookFailed = data.steps?.webhookSubscribed === false;
      esNotice = webhookFailed ? "A Meta n\xE3o confirmou o recebimento de mensagens. Tente conectar novamente." : "WhatsApp conectado.";
      showToast(esNotice, webhookFailed ? "amber" : "emerald");
      await window.loadOnboarding?.();
    } catch {
      esNotice = "Erro de conex\xE3o ao concluir a autoriza\xE7\xE3o com a Meta.";
      showToast(esNotice, "rose");
    } finally {
      esBusy = false;
      renderWhatsappSettingsCard();
    }
  }
  async function launchMetaEmbeddedSignup() {
    if (!canManageWorkspaceState || esBusy) return;
    const es = clinicWhatsappState?.embedded_signup;
    if (!es || !es.enabled || !es.app_id || !es.config_id) {
      showToast("A conex\xE3o com o WhatsApp est\xE1 indispon\xEDvel neste ambiente.", "amber");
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
    esBusy = true;
    esNotice = "Abrindo janela da Meta\u2026";
    renderWhatsappSettingsCard();
    try {
      await ensureMetaSdkLoaded(es.app_id, es.graph_version);
    } catch (err) {
      esBusy = false;
      esNotice = err instanceof Error ? err.message : "N\xE3o foi poss\xEDvel carregar o SDK da Meta.";
      showToast(esNotice, "rose");
      renderWhatsappSettingsCard();
      return;
    }
    window.FB.login(
      (response) => {
        if (response?.authResponse?.code) {
          esPendingAuthCode = response.authResponse.code;
          if (esSessionPayload.waba_id && esSessionPayload.phone_number_id) {
            void completeEmbeddedSignupExchange(esPendingAuthCode);
          } else {
            esGraceTimer = setTimeout(() => {
              if (esPendingAuthCode && !esExchangeStarted) {
                void completeEmbeddedSignupExchange(esPendingAuthCode);
              }
            }, 1400);
          }
        } else {
          esBusy = false;
          esNotice = "Conex\xE3o cancelada.";
          renderWhatsappSettingsCard();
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
  async function handleDisconnectWhatsApp() {
    if (!canManageWorkspaceState || esBusy) return;
    const opener = document.getElementById("btnDisconnectWhatsapp") || void 0;
    await window.pazoUI.runConfirmedAction(
      {
        title: "Desconectar o WhatsApp?",
        message: "O atendimento autom\xE1tico ser\xE1 interrompido at\xE9 reconectar.",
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
      const members = Array.isArray(data.members) ? data.members : [];
      const invites = Array.isArray(data.invites) ? data.invites : [];
      const hasOtherMembersOrInvites = members.some((m) => m.role !== "owner") || invites.length > 0;
      window.setBusinessWorkspaceMeta?.({
        health: ws.modules?.health === true,
        hasOtherMembersOrInvites,
        activeProfessionalsCount: Number(ws.active_professionals_count ?? 0),
        modules: ws.modules
      });
      for (const element of document.querySelectorAll('[data-module="health"]')) {
        if (element.closest?.("#viewWorkspaceSettings")) continue;
        element.classList.toggle("hidden", ws.modules?.health !== true);
      }
      renderWorkspaceMembers(members, invites);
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
      loadWorkspaceSettingsView();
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
    await window.pazoUI.runConfirmedAction({ title: "Revogar acesso?", message: "Este usu\xE1rio perder\xE1 o acesso ao neg\xF3cio.", action: "Revogar acesso", danger: true }, async () => {
      try {
        const res = await fetch("/api/workspace/members/" + userId, {
          method: "DELETE"
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Erro ao revogar acesso.");
        showToast("Acesso revogado com sucesso.", "emerald");
        loadWorkspaceSettingsView();
      } catch (err) {
        showToast(err.message, "rose");
      }
    });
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
    renderWorkspaceMembers,
    handleUpdateWorkspaceName,
    handleInviteWorkspaceMember,
    handleRevokeWorkspaceMember,
    loadAccountWorkspaces,
    renderAccountWorkspaces,
    loadAccountInvites,
    renderAccountInvites,
    acceptAccountWorkspaceInvite,
    togglePasswordFields,
    editAccountEmail,
    handleChangeOwnPassword
  });
})();
