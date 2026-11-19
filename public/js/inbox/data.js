"use strict";
(() => {
  // src/client/chat-api.ts
  var base = "/api/channels/whatsapp/conversations";
  var conversationPath = (id) => `${base}/${encodeURIComponent(id)}`;
  var chatApi = {
    list: () => fetch(base),
    messages: (id) => fetch(`${conversationPath(id)}/messages`),
    conversion: (id, value, notes, key, expectedCount) => fetch(`${conversationPath(id)}/conversion`, {
      method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({ value, notes, expected_count: expectedCount })
    }),
    sync: ({ conversationId, lastId = 0, activeMessageId = 0 }) => {
      const query = new URLSearchParams({
        active_conversation_id: conversationId || "",
        last_id: String(lastId),
        active_msg_id: String(activeMessageId)
      });
      return fetch(`${base}/sync?${query}`);
    },
    send: (id, text) => fetch(`${conversationPath(id)}/send`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text })
    }),
    pause: (id, paused) => fetch(`${conversationPath(id)}/pause`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ paused })
    }),
    clear: (id) => fetch(`${conversationPath(id)}/clear`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({})
    })
  };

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

  // src/client/index.ts
  window.pazoData = Object.freeze({ chat: chatApi, config: configApi });
})();
