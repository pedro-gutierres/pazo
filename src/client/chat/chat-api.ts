import { conversationRoutes } from '../../channels/core/conversation-contract';
import type { SupportedChannel } from '../../shared/types';
import { callApi } from '../core/api-client';

const whatsapp = { channel: 'whatsapp' } as const;

export interface ChatSyncParams {
  conversationId?: string | null;
  lastId?: number;
  activeMessageId?: number;
  channelAccountId?: number | null;
}

export const chatApi = {
  list: (
    channel: SupportedChannel,
    query = '',
    cursor?: string,
    channelAccountId?: number | null,
  ) =>
    callApi(conversationRoutes.list, {
      params: { channel },
      query: {
        q: query || undefined,
        cursor: cursor || undefined,
        channelAccountId: channelAccountId || undefined,
      },
      fallbackError: 'Conversas indisponíveis.',
    }),
  messages: (id: string, channel: SupportedChannel, before?: number) =>
    callApi(conversationRoutes.messages, { params: { channel, id }, query: { before } }),
  contacts: (q: string) =>
    callApi(conversationRoutes.searchContacts, { params: whatsapp, query: { q } }),
  openContact: (contactId: string) =>
    callApi(conversationRoutes.openContact, { params: whatsapp, body: { contact_id: contactId } }),
  openPhone: (phone: string) =>
    callApi(conversationRoutes.openContact, {
      params: whatsapp,
      body: { phone },
      fallbackError: 'Não foi possível abrir a conversa.',
    }),
  conversation: (id: string, channel: SupportedChannel) =>
    callApi(conversationRoutes.read, { params: { channel, id } }),
  sync: (
    { conversationId, lastId = 0, activeMessageId = 0, channelAccountId }: ChatSyncParams,
    channel: SupportedChannel,
  ) =>
    callApi(conversationRoutes.sync, {
      params: { channel },
      query: {
        active_conversation_id: conversationId ?? '',
        last_id: lastId,
        active_msg_id: activeMessageId,
        channelAccountId: channelAccountId || undefined,
      },
    }),
  send: (id: string, input: string | File, channel: SupportedChannel) => {
    let body: FormData | { text: string };
    if (typeof input === 'string') body = { text: input };
    else {
      body = new FormData();
      body.set('file', input);
    }
    return callApi(conversationRoutes.send, {
      params: { channel, id },
      body,
      fallbackError: 'Erro ao enviar mensagem',
    });
  },
  pause: (id: string, paused: boolean, channel: SupportedChannel) =>
    callApi(conversationRoutes.pause, { params: { channel, id }, body: { paused } }),
};
