const base = '/api/channels/whatsapp/conversations';
const conversationPath = id => `${base}/${encodeURIComponent(id)}`;

export const chatApi = {
  list: () => fetch(base),
  messages: id => fetch(`${conversationPath(id)}/messages`),
  sync: ({ conversationId, lastId, activeMessageId }) => {
    const query = new URLSearchParams({
      active_conversation_id: conversationId || '',
      last_id: String(lastId),
      active_msg_id: String(activeMessageId),
    });
    return fetch(`${base}/sync?${query}`);
  },
  send: (id, text) => fetch(`${conversationPath(id)}/send`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }),
  }),
  pause: (id, paused) => fetch(`${conversationPath(id)}/pause`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paused }),
  }),
  clear: id => fetch(`${conversationPath(id)}/clear`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}),
  }),
};
