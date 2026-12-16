// O que cada canal entrega à parte comum. A parte comum só conhece este contrato; os canais que
// existem são ligados em `src/channels/channel-adapters.ts`.
import type { Env, SupportedChannel } from '../../shared/types';
import type { ChannelConversation } from './channel-conversations-repo';
import type { ResolvedChannelConnection } from './connection';
import type { ManualSendResult } from './conversation-contract';
import type { ConversationServiceResult } from './conversations-service';

/** O que a equipe mandou pelo painel, ainda sem ler: cada canal aceita formatos diferentes. */
export interface ChatSubmission {
  contentType: string;
  body: ReadableStream<Uint8Array> | null;
  readText(): Promise<string | undefined>;
}

export interface ChannelAdapter {
  /** Manda um aviso do negócio e devolve cada parte enviada; `null` se a conta não pode enviar. */
  sendNotice(
    env: Env,
    connection: ResolvedChannelConnection,
    conversation: ChannelConversation,
    text: string,
  ): Promise<{ id: string; text: string }[] | null>;

  /** Manda o que a equipe escreveu ou anexou no painel. */
  sendFromChat(
    env: Env,
    conversation: ChannelConversation,
    submission: ChatSubmission,
  ): Promise<ConversationServiceResult<ManualSendResult>>;
}

export type ChannelAdapters = Readonly<Record<SupportedChannel, ChannelAdapter>>;
