// Único ponto que liga os canais à parte comum: canal novo entra aqui com a peça dele.
import type { Env } from '../shared/types';
import { sendBusinessNotice as sendNotice } from './core/business-notice';
import type { ChannelAdapters, ChatSubmission } from './core/channel-adapter';
import type { ChannelConversation } from './core/channel-conversations-repo';
import { instagramChannel } from './instagram/instagram-channel';
import { whatsappChannel } from './whatsapp/whatsapp-channel';

const adapters: ChannelAdapters = { whatsapp: whatsappChannel, instagram: instagramChannel };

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
