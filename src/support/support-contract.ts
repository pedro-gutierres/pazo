// Contratos do assistente de suporte da plataforma (painel e Worker).
// Não importe dependências do Worker.

import * as v from 'valibot';
import { defineRoute, responseOf } from '../shared/api-contract';
import {
  assistantMessage,
  assistantRequestId,
  invalidAssistantMessage,
} from '../shared/assistant-contract';

export interface SupportSummary {
  id: string;
  title: string;
  updatedAt: string;
}

export interface SupportMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface SupportTurn {
  requestId: string;
  status: 'pending' | 'failed';
  leaseUntil: number;
}

export interface SupportConversation {
  threadId: string;
  messages: SupportMessage[];
  before: string | null;
  turn: SupportTurn | null;
}

export interface SupportHistory {
  conversations: SupportSummary[];
  before: string | null;
}

/** Estado de quem ainda não abriu nenhuma conversa. */
interface NoSupportConversation {
  threadId: null;
  messages: [];
  before: null;
}

const supportChatBody = v.object({
  requestId: assistantRequestId,
  threadId: v.nullish(v.string(invalidAssistantMessage)),
  /** Fica de fora quando a pessoa tenta de novo uma mensagem que já foi guardada. */
  message: v.optional(assistantMessage),
  newThread: v.optional(v.boolean(invalidAssistantMessage)),
  /** A tela aberta, para o suporte orientar a partir de onde a pessoa está. */
  screen: v.optional(v.string(invalidAssistantMessage)),
});
export type SupportChatInput = v.InferOutput<typeof supportChatBody>;

export const supportRoutes = {
  conversation: defineRoute({
    method: 'GET',
    path: '/api/support',
    query: v.object({ threadId: v.optional(v.string()), before: v.optional(v.string()) }),
    response: responseOf<SupportConversation | NoSupportConversation>(),
  }),
  history: defineRoute({
    method: 'GET',
    path: '/api/support/conversations',
    query: v.object({ before: v.optional(v.string()) }),
    response: responseOf<SupportHistory>(),
  }),
  chat: defineRoute({
    method: 'POST',
    path: '/api/support/chat',
    body: supportChatBody,
    bodyLimit: 16_000,
    response: responseOf<SupportConversation>(),
  }),
};
