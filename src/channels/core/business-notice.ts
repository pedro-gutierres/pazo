import { decryptEncryptedTenantTokenForEnv, resolveTenantAccessToken } from '../../account';
import { logError } from '../../shared/log';
import type { Env } from '../../shared/types';
import { splitInstagramText } from '../instagram/instagram';
import { instagramAccountFrom } from '../instagram/instagram-accounts-repo';
import { whatsappAccountFrom } from '../whatsapp/whatsapp-accounts-repo';
import { whatsappBsuid, whatsappContactPhone } from '../whatsapp/whatsapp-address';
import { observeWhatsAppSend } from '../whatsapp/whatsapp-health';
import {
  businessNoticeConversation,
  saveBusinessNoticeOutbound,
} from './channel-conversations-repo';
import { loadConversationConnection } from './connection';
import { instagramTransport, whatsappTransport } from './transport';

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
    const parts =
      conversation.channel === 'whatsapp'
        ? await sendWhatsAppNotice(env, tenantId, conversation, text)
        : conversation.channel === 'instagram'
          ? await sendInstagramNotice(env, tenantId, conversation, text)
          : null;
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

type NoticeConversation = NonNullable<Awaited<ReturnType<typeof businessNoticeConversation>>>;

async function sendWhatsAppNotice(
  env: Env,
  tenantId: string,
  conversation: NoticeConversation,
  text: string,
) {
  const connection = await loadConversationConnection(env.DB, {
    tenantId,
    conversationId: conversation.id,
    channel: 'whatsapp',
    expectedAccountId: conversation.channel_account_id,
  });
  const whatsapp = connection && whatsappAccountFrom(connection);
  if (!whatsapp) return null;
  const accountId = connection.externalAccountId;
  const recipient =
    conversation.wa_contact_bsuid ??
    conversation.wa_contact_phone ??
    conversation.external_contact_id;
  if (
    whatsapp.health_status === 'disconnected' ||
    (whatsapp.connection_mode && !whatsappContactPhone(recipient) && !whatsappBsuid(recipient))
  ) {
    return null;
  }
  const token = await resolveTenantAccessToken(whatsapp, env);
  if (!token) return null;
  const sentId = await observeWhatsAppSend(env, whatsapp, () =>
    whatsappTransport.sendText(env, accountId, token, recipient, text),
  );
  if (!sentId) throw new Error('WhatsApp não confirmou o envio.');
  return [{ id: sentId, text }];
}

async function sendInstagramNotice(
  env: Env,
  tenantId: string,
  conversation: NoticeConversation,
  text: string,
) {
  const connection = await loadConversationConnection(env.DB, {
    tenantId,
    conversationId: conversation.id,
    channel: 'instagram',
    expectedAccountId: conversation.channel_account_id,
  });
  const account = connection && instagramAccountFrom(connection);
  if (!account) return null;
  const token = await decryptEncryptedTenantTokenForEnv(account.access_token_enc, env);
  if (!token) return null;
  const sent: Array<{ id: string; text: string }> = [];
  for (const part of splitInstagramText(text)) {
    const id = await instagramTransport.sendText(
      env,
      account.external_account_id,
      token,
      conversation.external_contact_id,
      part,
    );
    if (!id) throw new Error('Instagram não confirmou o envio.');
    sent.push({ id, text: part });
  }
  return sent;
}
