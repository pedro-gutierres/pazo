const base = '/api/channels/whatsapp/conversations';
const conversationPath = (id: string) => `${base}/${encodeURIComponent(id)}`;

export interface ChatSyncParams {
  conversationId?: string | null;
  lastId?: number | string;
  activeMessageId?: number | string;
}

export const chatApi = {
  list: (): Promise<Response> => fetch(base),
  messages: (id: string): Promise<Response> => fetch(`${conversationPath(id)}/messages`),
  conversion: (id: string, value: number, notes: string, key: string, expectedCount?: number): Promise<Response> => fetch(`${conversationPath(id)}/conversion`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({ value, notes, expected_count:expectedCount }),
  }),
  sync: ({ conversationId, lastId = 0, activeMessageId = 0 }: ChatSyncParams): Promise<Response> => {
    const query = new URLSearchParams({
      active_conversation_id: conversationId || '',
      last_id: String(lastId),
      active_msg_id: String(activeMessageId),
    });
    return fetch(`${base}/sync?${query}`);
  },
  send: (id: string, text: string): Promise<Response> => fetch(`${conversationPath(id)}/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
  }),
  pause: (id: string, paused: boolean): Promise<Response> => fetch(`${conversationPath(id)}/pause`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ paused }),
  }),
  clear: (id: string): Promise<Response> => fetch(`${conversationPath(id)}/clear`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  }),
};
