"use strict";
(() => {
  // src/dashboard-navigation.ts
  var channelNames = { whatsapp: "WhatsApp", instagram: "Instagram" };
  var channelPages = { parametros: "funis", conexao: "settings" };
  function channelTab(channel, page) {
    return page === "parametros" ? "funis/" + channel : channel + "-conexao";
  }
  function conversationTab(channel) {
    return channel === "instagram" ? "conversas/instagram" : "conversas";
  }
  function simulationTab(channel) {
    return "funis/" + channel + "/simular";
  }
  function simulationRoute(tab) {
    if (tab === simulationTab("whatsapp")) return "whatsapp";
    if (tab === simulationTab("instagram")) return "instagram";
    return null;
  }
  function accountOverviewPath(userSlug) {
    return userSlug ? `/${encodeURIComponent(userSlug)}/dashboard` : "/home";
  }
  function canonicalDashboardTab(tab) {
    switch (tab) {
      case "painel":
      case "attendance-base":
        return "funis";
      case "config":
      case "whatsapp-parametros":
        return channelTab("whatsapp", "parametros");
      case "instagram-parametros":
        return channelTab("instagram", "parametros");
      case "painel/simular/whatsapp":
        return simulationTab("whatsapp");
      case "painel/simular/instagram":
        return simulationTab("instagram");
      default:
        return tab;
    }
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
  function bookableOffers(cfg) {
    const offers = Array.isArray(cfg?.procedure_items) ? cfg.procedure_items : [];
    return offers.filter((offer) => offer && offer.checked !== false && (!offer.kind || offer.kind === "service") && hasText(offer.name) && durationMinutes(offer.duration) !== null);
  }

  // src/client/index.ts
  window.pazoData = Object.freeze({
    chat: chatApi,
    config: configApi,
    bookableOffers,
    navigation: { canonicalDashboardTab, accountOverviewPath, channelNames, channelPages, channelTab, conversationTab, simulationRoute }
  });
})();
