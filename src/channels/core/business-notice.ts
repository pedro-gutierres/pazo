import { logError } from '../../shared/log';
import type { Env } from '../../shared/types';
import type { ChannelAdapters } from './channel-adapter';
import {
  businessNoticeConversation,
  saveBusinessNoticeOutbound,
} from './channel-conversations-repo';
import { isSupportedChannel } from './channel-registry';
import { loadConversationConnection } from './connection';

// Aviso do negócio enviado fora do motor de resposta (ex.: orçamento respondido pelo dono). A IA
// continua ligada na conversa: a resposta do cliente volta para ela, com o aviso no histórico.

/** Texto livre só dentro da janela de 24h aberta pela última mensagem do cliente. */
export const BUSINESS_NOTICE_WINDOW_MS = 24 * 60 * 60 * 1000 - 5 * 60 * 1000;

export type BusinessNoticeResult =
  | { sent: true }
  | { sent: false; reason: 'window_closed' | 'not_connected' | 'failed' };

/** Última mensagem do cliente nesta conversa (epoch ms), ou `null` se ele nunca escreveu. */
export async function conversationLastInboundMs(
  db: D1Database,
  tenantId: string,
  conversationId: string,
): Promise<number | null> {
  const conversation = await businessNoticeConversation(db, tenantId, conversationId);
  return conversation?.last_inbound_ms ?? null;
}

export async function sendBusinessNotice(
  adapters: ChannelAdapters,
  env: Env,
  tenantId: string,
  conversationId: string,
  text: string,
  now = Date.now(),
): Promise<BusinessNoticeResult> {
  const conversation = await businessNoticeConversation(env.DB, tenantId, conversationId);
  if (!conversation) return { sent: false, reason: 'not_connected' };
  const inbound = conversation.last_inbound_ms;
  if (inbound === null || now - inbound >= BUSINESS_NOTICE_WINDOW_MS) {
    return { sent: false, reason: 'window_closed' };
  }
  try {
    const { channel } = conversation;
    const connection = isSupportedChannel(channel)
      ? await loadConversationConnection(env.DB, {
          tenantId,
          conversationId: conversation.id,
          channel,
          expectedAccountId: conversation.channel_account_id,
        })
      : null;
    const parts =
      connection && (await adapters[channel].sendNotice(env, connection, conversation, text));
    if (!parts) return { sent: false, reason: 'not_connected' };
    for (const part of parts) {
      await saveBusinessNoticeOutbound(env.DB, conversation, part.text, part.id);
    }
    return { sent: true };
  } catch (error) {
    logError('BUSINESS_NOTICE_FAILED', {
      tenant_id: tenantId,
      channel: conversation.channel,
      error,
      details: { conversation_id: conversationId },
    });
    return { sent: false, reason: 'failed' };
  }
}
