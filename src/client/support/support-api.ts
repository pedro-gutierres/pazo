import type { AssistantFailure } from '../../shared/assistant-contract';
import { type SupportChatInput, supportRoutes } from '../../support/support-contract';
import { callApi } from '../core/api-client';
import { ApiError } from '../core/fetch';
import { sidebarPage } from '../core/state';

export type SendAttempt = Omit<SupportChatInput, 'screen'> & { threadId: string };

const fallbackError = 'Não foi possível acessar a conversa.';

async function withTimeout<T>(ms: number, call: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ms);
  try {
    return await call(controller.signal);
  } finally {
    clearTimeout(timeout);
  }
}

export const supportApi = {
  conversation: (threadId: string, before?: string) =>
    withTimeout(10_000, (signal) =>
      callApi(supportRoutes.conversation, { query: { threadId, before }, signal, fallbackError }),
    ),

  history: (before?: string) =>
    withTimeout(10_000, (signal) =>
      callApi(supportRoutes.history, { query: { before }, signal, fallbackError }),
    ),

  /** A tela aberta ajuda o suporte a orientar a partir de onde a pessoa está. */
  send: (attempt: SendAttempt) =>
    withTimeout(45_000, (signal) =>
      callApi(supportRoutes.chat, {
        body: { ...attempt, screen: sidebarPage.value?.tab ?? 'overview' },
        signal,
        keepalive: true,
        fallbackError,
      }),
    ),
};

/** A IA falhou, mas a mensagem da pessoa já ficou guardada. */
export const messageWasSaved = (error: unknown) =>
  error instanceof ApiError &&
  (error.payload as AssistantFailure | null | undefined)?.messageSaved === true;
