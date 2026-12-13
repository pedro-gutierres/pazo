import { apiFetch } from '../core/fetch';
import type { SupportedChannel } from '../../shared/types';

const base = (channel: SupportedChannel) => `/api/channels/${channel}/conversations`;
const conversationPath = (channel: SupportedChannel, id: string) =>
  `${base(channel)}/${encodeURIComponent(id)}`;

export interface ChatSyncParams {
  conversationId?: string | null;
  lastId?: number | string;
  activeMessageId?: number | string;
  channelAccountId?: number | null;
}

export const chatApi = {
  list: (
    channel: SupportedChannel = 'whatsapp',
    query = '',
    cursor?: string,
    channelAccountId?: number | null,
  ): Promise<Response> => {
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (cursor) params.set('cursor', cursor);
    if (channelAccountId) params.set('channelAccountId', String(channelAccountId));
    return apiFetch(params.size ? `${base(channel)}?${params}` : base(channel));
  },
  messages: (
    id: string,
    channel: SupportedChannel = 'whatsapp',
    before?: number,
  ): Promise<Response> =>
    apiFetch(`${conversationPath(channel, id)}/messages${before ? '?before=' + before : ''}`),
  contacts: (q: string) => apiFetch(`${base('whatsapp')}/contacts?${new URLSearchParams({ q })}`),
  openContact: (contactId: string) =>
    apiFetch(`${base('whatsapp')}/contacts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contact_id: contactId }),
    }),
  openPhone: (phone: string) =>
    apiFetch(`${base('whatsapp')}/contacts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phone }),
    }),
  conversation: (id: string, channel: SupportedChannel) => apiFetch(conversationPath(channel, id)),
  sync: (
    { conversationId, lastId = 0, activeMessageId = 0, channelAccountId }: ChatSyncParams,
    channel: SupportedChannel = 'whatsapp',
  ): Promise<Response> => {
    const query = new URLSearchParams({
      active_conversation_id: conversationId || '',
      last_id: String(lastId),
      active_msg_id: String(activeMessageId),
    });
    if (channelAccountId) query.set('channelAccountId', String(channelAccountId));
    return apiFetch(`${base(channel)}/sync?${query}`);
  },
  send: (
    id: string,
    input: string | File,
    channel: SupportedChannel = 'whatsapp',
  ): Promise<Response> => {
    if (typeof input !== 'string') {
      const body = new FormData();
      body.set('file', input);
      return apiFetch(`${conversationPath(channel, id)}/send`, { method: 'POST', body });
    }
    return apiFetch(`${conversationPath(channel, id)}/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: input }),
    });
  },
  pause: (id: string, paused: boolean, channel: SupportedChannel = 'whatsapp'): Promise<Response> =>
    apiFetch(`${conversationPath(channel, id)}/pause`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ paused }),
    }),
};
