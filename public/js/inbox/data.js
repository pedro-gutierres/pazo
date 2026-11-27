"use strict";
(() => {
  // src/catalog/catalog.ts
  var catalogName = (name) => name.trim().toLocaleLowerCase("pt-BR");
  function catalogItems(config) {
    return Array.isArray(config.procedure_items) ? config.procedure_items : [];
  }
  function catalogServices(config) {
    return catalogItems(config).filter((item) => Boolean(item?.id && (!item.kind || item.kind === "service")));
  }
  function professionalScope(professional, services) {
    if (professional.catalog_scope_json) {
      return JSON.parse(professional.catalog_scope_json);
    }
    let names = [];
    try {
      const raw = JSON.parse(professional.procedures_json || "[]");
      if (Array.isArray(raw)) names = raw.filter((name) => typeof name === "string" && Boolean(name.trim()));
    } catch {
    }
    return names.length ? { mode: "only", ids: services.filter((service) => names.some((name) => catalogName(name) === catalogName(service.name))).map((service) => service.id) } : { mode: "all", ids: [] };
  }
  function professionalOffers(scope, serviceId) {
    return scope.mode === "all" ? !scope.ids.includes(serviceId) : scope.ids.includes(serviceId);
  }

  // src/shared/dashboard-navigation.ts
  var channelNames = { whatsapp: "WhatsApp", instagram: "Instagram" };
  function connectionTab(channel) {
    return channel + "-conexao";
  }
  function conversationTab(channel) {
    return channel === "instagram" ? "conversas/instagram" : "conversas";
  }
  function accountOverviewPath(userSlug) {
    return userSlug ? `/${encodeURIComponent(userSlug)}/dashboard` : "/home";
  }
  var retiredParameterTabs = /* @__PURE__ */ new Set(["config", "whatsapp-parametros", "instagram-parametros", "funis/whatsapp", "funis/instagram"]);
  function isRetiredParameterTab(tab) {
    return retiredParameterTabs.has(tab);
  }
  function canonicalDashboardTab(tab) {
    switch (tab) {
      case "offers":
        return "catalogo/produtos";
      case "painel":
      case "attendance-base":
        return "funis";
      default:
        return tab;
    }
  }

  // src/shared/http.ts
  function escapeHtml(value) {
    if (value == null) return "";
    return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
  }

  // src/client/chat-api.ts
  var base = (channel) => `/api/channels/${channel}/conversations`;
  var conversationPath = (channel, id) => `${base(channel)}/${encodeURIComponent(id)}`;
  var chatApi = {
    list: (channel = "whatsapp") => fetch(base(channel)),
    messages: (id, channel = "whatsapp") => fetch(`${conversationPath(channel, id)}/messages`),
    conversion: (id, value, notes, key, expectedCount, channel = "whatsapp") => fetch(`${conversationPath(channel, id)}/conversion`, {
      method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({ value, notes, expected_count: expectedCount })
    }),
    sync: ({ conversationId, lastId = 0, activeMessageId = 0 }, channel = "whatsapp") => {
      const query = new URLSearchParams({
        active_conversation_id: conversationId || "",
        last_id: String(lastId),
        active_msg_id: String(activeMessageId)
      });
      return fetch(`${base(channel)}/sync?${query}`);
    },
    send: (id, input, channel = "whatsapp") => {
      if (typeof input !== "string") {
        const body = new FormData();
        body.set("file", input);
        return fetch(`${conversationPath(channel, id)}/send`, { method: "POST", body });
      }
      return fetch(`${conversationPath(channel, id)}/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: input })
      });
    },
    pause: (id, paused, channel = "whatsapp") => fetch(`${conversationPath(channel, id)}/pause`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ paused })
    }),
    clear: (id, channel = "whatsapp") => fetch(`${conversationPath(channel, id)}/clear`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({})
    })
  };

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

  // src/client/index.ts
  window.pazoData = Object.freeze({
    chat: chatApi,
    config: configApi,
    catalogServices,
    professionalOffers,
    professionalScope,
    escapeHtml,
    navigation: { canonicalDashboardTab, accountOverviewPath, channelNames, connectionTab, conversationTab, isRetiredParameterTab }
  });
  window.escapeHtml = escapeHtml;
})();
