import type { SupportedChannel } from '../../channels/core/channels';

/**
 * Pontos de entrada de Conversas chamados pelo núcleo (roteador, sincronização, permissões)
 * e por Ativação/Prontidão sem publicar funções em `window` e sem o núcleo importar a tela.
 */
export type ChatHooks = {
  openChannel: (channel: SupportedChannel, conversationId?: string) => Promise<void>;
  loadConversations: (isAutoRefresh?: boolean, more?: boolean) => Promise<void>;
  loadActiveMessages: () => Promise<void>;
  refresh: () => void;
};

let hooks: Partial<ChatHooks> = {};

export function registerChatHooks(next: ChatHooks) {
  hooks = next;
}

export const chatHooks = {
  openChannel: (channel: SupportedChannel, conversationId?: string) =>
    hooks.openChannel?.(channel, conversationId),
  loadConversations: (isAutoRefresh?: boolean, more?: boolean) =>
    hooks.loadConversations?.(isAutoRefresh, more),
  loadActiveMessages: () => hooks.loadActiveMessages?.(),
  refresh: () => hooks.refresh?.(),
};
