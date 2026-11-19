"use strict";
(() => {
  // src/dashboard-navigation.ts
  var channelNames = { whatsapp: "WhatsApp", instagram: "Instagram" };
  var channelPages = { conversas: "chat", parametros: "config", conexao: "settings" };
  function channelTab(channel, page) {
    return `${channel}-${page}`;
  }
  function towerPath(userSlug, workspaceSlug = "", period = "") {
    const path = `/${encodeURIComponent(userSlug)}/home/torre-de-controle`;
    const query = new URLSearchParams();
    if (workspaceSlug) query.set("negocio", workspaceSlug);
    if (period && period !== "30d") query.set("periodo", period);
    return query.size ? path + "?" + query.toString() : path;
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

  // src/client/index.ts
  window.pazoData = Object.freeze({ chat: chatApi, config: configApi, navigation: { channelNames, channelPages, channelTab, towerPath } });
})();
