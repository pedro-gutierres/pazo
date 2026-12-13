import { ALWAYS, paramAfter, type SqlGuard } from '../../shared/sql-guard';
import {
  conversationOnConnectedAccountSql,
  ensureConversation,
} from './channel-conversations-repo';

export async function whatsappConversation(
  db: D1Database,
  tenantId: string,
  contact: string,
  phoneNumberId: string,
) {
  const account = phoneNumberId?.trim();
  if (!account) throw new Error('Conta do WhatsApp obrigatória.');
  const conversation = await ensureConversation(db, tenantId, 'whatsapp', account, contact);
  return {
    accountId: conversation.channel_account_id,
    conversationId: conversation.id,
    aiPaused: conversation.ai_paused,
  };
}

export async function getMessageMediaForTenant(
  db: D1Database,
  tenantId: string,
  msgId: number,
  scope?: { conversationId?: string; channelAccountId?: number },
): Promise<{
  id: number;
  media_key: string | null;
  media_mime: string | null;
  media_type: string | null;
  created_at: string;
} | null> {
  return db
    .prepare(
      `SELECT m.id, m.media_key, m.media_mime, m.media_type, m.created_at
       FROM messages m
       JOIN conversations c
         ON c.id = m.conversation_id
        AND c.tenant_id = m.tenant_id
        AND c.channel_account_id = m.channel_account_id
       WHERE m.id = ?1 AND m.tenant_id = ?2
         AND ${conversationOnConnectedAccountSql('c')}
         AND (?3 IS NULL OR m.conversation_id = ?3)
         AND (?4 IS NULL OR m.channel_account_id = ?4)`,
    )
    .bind(msgId, tenantId, scope?.conversationId ?? null, scope?.channelAccountId ?? null)
    .first<{
      id: number;
      media_key: string | null;
      media_mime: string | null;
      media_type: string | null;
      created_at: string;
    }>();
}

export async function saveOutbound(
  db: D1Database,
  tenantId: string,
  contact: string,
  body: string,
  waMessageId: string | null,
  phoneNumberId: string,
): Promise<void> {
  const identity = await whatsappConversation(db, tenantId, contact, phoneNumberId);
  await db
    .prepare(
      `INSERT INTO messages (tenant_id,channel,channel_account_id,conversation_id,external_contact_id,direction,wa_message_id,external_message_id,body,status)
       VALUES (?1,'whatsapp',?2,?3,?4,'out',?5,?5,?6,'sent')`,
    )
    .bind(tenantId, identity.accountId, identity.conversationId, contact, waMessageId, body)
    .run();
}

/**
 * Peça de gravação: mensagem enviada fora do motor de resposta (ex.: follow-up), gravada na
 * conversa com os dados do canal dela, enquanto a condição de quem chama valer.
 */
export function outboundMessageStatement(
  db: D1Database,
  input: {
    conversationId: string;
    tenantId: string;
    externalMessageId: string;
    body: string;
    status: 'followup';
    guard?: SqlGuard;
  },
) {
  const guard = input.guard ?? ALWAYS;
  const at = paramAfter(guard);
  return db
    .prepare(`INSERT OR IGNORE INTO messages
      (tenant_id,channel,channel_account_id,conversation_id,external_contact_id,direction,external_message_id,wa_message_id,body,status)
      SELECT c.tenant_id,c.channel,c.channel_account_id,c.id,c.external_contact_id,'out',${at(3)},${at(3)},${at(4)},${at(5)}
      FROM conversations c WHERE c.id=${at(1)} AND c.tenant_id=${at(2)} AND (${guard.sql})`)
    .bind(
      ...guard.binds,
      input.conversationId,
      input.tenantId,
      input.externalMessageId,
      input.body,
      input.status,
    );
}

/** Anexo de uma mensagem do Instagram (que pode ter vários), pela posição. */
export function getInstagramAttachmentForTenant(
  db: D1Database,
  tenantId: string,
  msgId: number,
  position: number,
  scope?: { conversationId?: string; channelAccountId?: number },
) {
  return db
    .prepare(`SELECT a.media_key,a.media_mime
      FROM message_attachments a
      JOIN messages m ON m.id=a.message_id
      JOIN conversations c
        ON c.id=m.conversation_id
       AND c.tenant_id=m.tenant_id
       AND c.channel_account_id=m.channel_account_id
      WHERE m.tenant_id=?1 AND m.channel='instagram' AND m.id=?2 AND a.position=?3
        AND ${conversationOnConnectedAccountSql('c')}
        AND (?4 IS NULL OR m.conversation_id=?4)
        AND (?5 IS NULL OR m.channel_account_id=?5)`)
    .bind(tenantId, msgId, position, scope?.conversationId ?? null, scope?.channelAccountId ?? null)
    .first<{ media_key: string; media_mime: string }>();
}
