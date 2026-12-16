// Único ponto que liga os canais à parte comum: canal novo entra aqui com a peça dele.
import type { Env, QueueJob } from '../shared/types';
import { sendBusinessNotice as sendNotice } from './core/business-notice';
import type { ChannelAdapters, ChatSubmission } from './core/channel-adapter';
import type { ChannelConversation } from './core/channel-conversations-repo';
import { processJob as processChannelJob } from './core/pipeline';
import type { ChannelPipelineRuntime } from './core/reply-context';
import { instagramChannel } from './instagram/instagram-channel';
import { whatsappChannel } from './whatsapp/whatsapp-channel';

const adapters: ChannelAdapters = { whatsapp: whatsappChannel, instagram: instagramChannel };

/** Trata um job da fila: mensagem recebida ou resposta da IA. */
export const processJob = (
  job: QueueJob,
  env: Env,
  attempt: number,
  runtime: ChannelPipelineRuntime,
) => processChannelJob(job, env, attempt, { ...runtime, adapters });

/** Aviso do negócio na conversa do cliente, pelo canal em que ele escreveu. */
export const sendBusinessNotice = (
  env: Env,
  tenantId: string,
  conversationId: string,
  text: string,
  now?: number,
) => sendNotice(adapters, env, tenantId, conversationId, text, now);

/** Mensagem que a equipe manda pelo painel. */
export const sendFromChat = (
  env: Env,
  conversation: ChannelConversation,
  submission: ChatSubmission,
) => adapters[conversation.channel].sendFromChat(env, conversation, submission);
