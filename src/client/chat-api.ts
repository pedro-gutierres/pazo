import type { SupportedChannel } from '../channels/core/channels';

const base = (channel: SupportedChannel) => `/api/channels/${channel}/conversations`;
const conversationPath = (channel: SupportedChannel, id: string) =>
  `${base(channel)}/${encodeURIComponent(id)}`;

export interface ChatSyncParams {
  conversationId?: string | null;
  lastId?: number | string;
  activeMessageId?: number | string;
}

export const chatApi = {
  list: (
    channel: SupportedChannel = 'whatsapp',
    query = '',
    cursor?: string,
  ): Promise<Response> => {
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (cursor) params.set('cursor', cursor);
    return fetch(params.size ? `${base(channel)}?${params}` : base(channel));
  },
  messages: (
    id: string,
    channel: SupportedChannel = 'whatsapp',
    before?: number,
  ): Promise<Response> =>
    fetch(`${conversationPath(channel, id)}/messages${before ? '?before=' + before : ''}`),
  contacts: (q: string) => fetch(`${base('whatsapp')}/contacts?${new URLSearchParams({ q })}`),
  openContact: (contactId: string) =>
    fetch(`${base('whatsapp')}/contacts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contact_id: contactId }),
    }),
  openPhone: (phone: string) =>
    fetch(`${base('whatsapp')}/contacts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phone }),
    }),
  conversation: (id: string, channel: SupportedChannel) => fetch(conversationPath(channel, id)),
  conversion: (
    id: string,
    value: number,
    notes: string,
    key: string,
    expectedCount?: number,
    channel: SupportedChannel = 'whatsapp',
  ): Promise<Response> =>
    fetch(`${conversationPath(channel, id)}/conversion`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ value, notes, expected_count: expectedCount }),
    }),
  sync: (
    { conversationId, lastId = 0, activeMessageId = 0 }: ChatSyncParams,
    channel: SupportedChannel = 'whatsapp',
  ): Promise<Response> => {
    const query = new URLSearchParams({
      active_conversation_id: conversationId || '',
      last_id: String(lastId),
      active_msg_id: String(activeMessageId),
    });
    return fetch(`${base(channel)}/sync?${query}`);
  },
  send: (
    id: string,
    input: string | File,
    channel: SupportedChannel = 'whatsapp',
  ): Promise<Response> => {
    if (typeof input !== 'string') {
      const body = new FormData();
      body.set('file', input);
      return fetch(`${conversationPath(channel, id)}/send`, { method: 'POST', body });
    }
    return fetch(`${conversationPath(channel, id)}/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: input }),
    });
  },
  pause: (id: string, paused: boolean, channel: SupportedChannel = 'whatsapp'): Promise<Response> =>
    fetch(`${conversationPath(channel, id)}/pause`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ paused }),
    }),
  clear: (id: string, channel: SupportedChannel = 'whatsapp'): Promise<Response> =>
    fetch(`${conversationPath(channel, id)}/clear`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    }),
};
