import type { SupportedChannel } from '../channels';

const base = (channel: SupportedChannel) => `/api/channels/${channel}/conversations`;
const conversationPath = (channel: SupportedChannel, id: string) => `${base(channel)}/${encodeURIComponent(id)}`;

export interface ChatSyncParams {
  conversationId?: string | null;
  lastId?: number | string;
  activeMessageId?: number | string;
}

export const chatApi = {
  list: (channel: SupportedChannel = 'whatsapp'): Promise<Response> => fetch(base(channel)),
  messages: (id: string, channel: SupportedChannel = 'whatsapp'): Promise<Response> => fetch(`${conversationPath(channel,id)}/messages`),
  conversion: (id: string, value: number, notes: string, key: string, expectedCount?: number, channel: SupportedChannel = 'whatsapp'): Promise<Response> =>
    fetch(`${conversationPath(channel,id)}/conversion`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ value, notes, expected_count:expectedCount }),
    }),
  sync: ({ conversationId, lastId = 0, activeMessageId = 0 }: ChatSyncParams, channel: SupportedChannel = 'whatsapp'): Promise<Response> => {
    const query = new URLSearchParams({
      active_conversation_id: conversationId || '',
      last_id: String(lastId),
      active_msg_id: String(activeMessageId),
    });
    return fetch(`${base(channel)}/sync?${query}`);
  },
  send: (id: string, input: string | File, channel: SupportedChannel = 'whatsapp'): Promise<Response> => {
    if (typeof input !== 'string') {
      const body = new FormData();
      body.set('file', input);
      return fetch(`${conversationPath(channel,id)}/send`, { method: 'POST', body });
    }
    return fetch(`${conversationPath(channel,id)}/send`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text:input }),
    });
  },
  pause: (id: string, paused: boolean, channel: SupportedChannel = 'whatsapp'): Promise<Response> =>
    fetch(`${conversationPath(channel,id)}/pause`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paused }),
    }),
  setReturningCustomer: (id: string, returning: boolean, channel: SupportedChannel): Promise<Response> =>
    fetch(`${conversationPath(channel,id)}/customer-status`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ returning_customer: returning }),
    }),
  clear: (id: string, channel: SupportedChannel = 'whatsapp'): Promise<Response> =>
    fetch(`${conversationPath(channel,id)}/clear`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}),
    }),
};
