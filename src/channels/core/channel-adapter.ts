// O que cada canal entrega à parte comum. A parte comum só conhece este contrato; os canais que
// existem são ligados em `src/channels/channel-adapters.ts`.
import type {
  ChannelInboundJob,
  ChannelReplyJob,
  Env,
  SupportedChannel,
  Tenant,
} from '../../shared/types';
import type { ChannelConversation } from './channel-conversations-repo';
import type { ResolvedChannelConnection } from './connection';
import type { ManualSendResult } from './conversation-contract';
import type { ConversationServiceResult } from './conversations-service';
import type { InboundRow, PreparedMedia } from './inbound-messages-repo';

/** O que a equipe mandou pelo painel, ainda sem ler: cada canal aceita formatos diferentes. */
export interface ChatSubmission {
  contentType: string;
  body: ReadableStream<Uint8Array> | null;
  readText(): Promise<string | undefined>;
}

/** Mensagem recebida que já tem conexão, negócio ativo e conversa. */
export interface InboundContext {
  tenant: Tenant;
  connection: ResolvedChannelConnection;
  conversation: ChannelConversation;
}

/** Campos da resposta que são iguais em todos os canais. */
export interface ReplySource {
  kind: 'reply';
  tenantId: string;
  conversationId: string;
  triggerMessageId: number;
  traceId?: string;
  channelAccountId: number;
  connectionVersion: number;
  aiVersion: number;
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
  /** Aviso do canal que não é mensagem do cliente; `true` se foi tratado e nada mais deve acontecer. */
  handleEvent?(
    env: Env,
    job: ChannelInboundJob,
    loadTenant: (db: D1Database, tenantId: string) => Promise<Tenant | null>,
  ): Promise<boolean>;

  /** Conexão que recebeu a mensagem; `null` se o job não é de uma conexão que vale agora. */
  inboundConnection(
    db: D1Database,
    job: ChannelInboundJob,
  ): Promise<ResolvedChannelConnection | null>;

  /** Abre a conversa do contato e completa o que se sabe dele. */
  openConversation(
    env: Env,
    connection: ResolvedChannelConnection,
    job: ChannelInboundJob,
  ): Promise<ChannelConversation | null>;

  /** Tipo da mídia principal (`image`, `audio`…), para o texto mostrado enquanto ela é preparada. */
  inboundMediaType(job: ChannelInboundJob): string | undefined;

  /** Grava a mensagem uma vez só; a entrega repetida devolve a que já existe. */
  recordInbound(
    db: D1Database,
    context: InboundContext,
    job: ChannelInboundJob,
    message: { body: string | null; scheduledFor: number; canOperate: boolean },
  ): Promise<InboundRow | null>;

  /** Mostra "digitando" ao cliente. Nunca falha: é só um agrado. */
  showTyping?(
    env: Env,
    context: InboundContext,
    job: ChannelInboundJob,
    messageId: number,
  ): Promise<void>;

  /** A mensagem está gravada: hora de anotar o que ela diz sobre a conexão. */
  inboundRecorded?(env: Env, connection: ResolvedChannelConnection): Promise<void>;

  /** Baixa, guarda e transcreve a mídia; sem mídia, devolve o próprio texto. */
  prepareMedia(
    env: Env,
    context: InboundContext,
    job: ChannelInboundJob,
    messageId: number,
    body: string | null,
  ): Promise<PreparedMedia>;

  /** Job da resposta, no formato que este canal guarda na fila. */
  replyJob(
    source: ReplySource,
    conversation: ChannelConversation,
    job: ChannelInboundJob,
  ): ChannelReplyJob;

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
