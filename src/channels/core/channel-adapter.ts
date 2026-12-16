// O que cada canal entrega à parte comum. A parte comum só conhece este contrato; os canais que
// existem são ligados em `src/channels/channel-adapters.ts`.
import type { ChannelReplyJob, Env, SupportedChannel } from '../../shared/types';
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

export interface OutgoingReply {
  connection: ResolvedChannelConnection;
  conversation: ChannelConversation;
  token: string;
  text: string;
  /** Áudio no lugar do texto, nos canais com `supportsVoiceOutbound`. */
  voice?: Uint8Array<ArrayBuffer> | null;
}

/**
 * As operações usam a sintaxe de método para cada canal poder declarar o próprio formato de job:
 * a parte comum só entrega a um canal os jobs em que `job.channel` é o dele.
 */
export interface ChannelAdapter {
  /** O job ainda é desta conexão e deste contato? */
  replyMatches(
    connection: ResolvedChannelConnection,
    conversation: ChannelConversation,
    job: ChannelReplyJob,
  ): boolean;

  /** Prazo do canal para responder; sem este método, não há prazo a conferir. */
  replyWindowOpen?(db: D1Database, job: ChannelReplyJob): Promise<boolean>;

  /** Chave usada para responder; `null` se a conta precisa ser reconectada. */
  replyToken(env: Env, connection: ResolvedChannelConnection): Promise<string | null>;

  /** Manda uma parte da resposta da IA e devolve o identificador dela na Meta. */
  sendReply(env: Env, reply: OutgoingReply): Promise<string | null>;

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

/** Os canais ligados, um por `SupportedChannel`. */
export type ChannelAdapters = Readonly<Record<SupportedChannel, ChannelAdapter>>;
