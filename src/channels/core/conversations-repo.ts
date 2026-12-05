import { ALWAYS, paramAfter, type SqlGuard } from '../../shared/sql-guard';
import type { ChatTurn } from '../../shared/claude';
import { ensureConversation } from './channel-conversations-repo';

export async function whatsappConversation(
  db: D1Database,
  tenantId: string,
  contact: string,
  phoneNumberId?: string,
) {
  let account = phoneNumberId;
  if (!account)
    account = (
      await db
        .prepare('SELECT phone_number_id FROM whatsapp_accounts WHERE tenant_id=?1')
        .bind(tenantId)
        .first<{ phone_number_id: string }>()
    )?.phone_number_id;
  if (!account) throw new Error('Conta do WhatsApp não encontrada.');
  const conversation = await ensureConversation(db, tenantId, 'whatsapp', account, contact);
  return {
    accountId: conversation.channel_account_id,
    conversationId: conversation.id,
    aiPaused: conversation.ai_paused,
  };
}

export async function isAiPaused(
  db: D1Database,
  tenantId: string,
  contact: string,
  phoneNumberId?: string,
): Promise<boolean> {
  const identity = await whatsappConversation(db, tenantId, contact, phoneNumberId);
  return identity.aiPaused === 1;
}

export async function getInboundMessageByWaId(
  db: D1Database,
  waMessageId: string,
): Promise<{
  body: string | null;
  media_key: string | null;
  media_mime: string | null;
  media_type: string | null;
} | null> {
  return db
    .prepare(
      'SELECT body, media_key, media_mime, media_type FROM messages WHERE wa_message_id = ?1',
    )
    .bind(waMessageId)
    .first<{
      body: string | null;
      media_key: string | null;
      media_mime: string | null;
      media_type: string | null;
    }>();
}

export async function updateInboundMessageMediaAndBody(
  db: D1Database,
  waMessageId: string,
  body: string | null,
  mediaKey: string | null,
  mediaMime: string | null,
  mediaType: string | null,
): Promise<void> {
  await db
    .prepare(
      `UPDATE messages
       SET body = ?2, media_key = ?3, media_mime = ?4, media_type = ?5
       WHERE wa_message_id = ?1`,
    )
    .bind(waMessageId, body, mediaKey, mediaMime, mediaType)
    .run();
}

export async function getMessageMediaForTenant(
  db: D1Database,
  tenantId: string,
  msgId: number,
): Promise<{
  id: number;
  media_key: string | null;
  media_mime: string | null;
  media_type: string | null;
  created_at: string;
} | null> {
  return db
    .prepare(
      `SELECT id, media_key, media_mime, media_type, created_at
       FROM messages
       WHERE id = ?1 AND tenant_id = ?2`,
    )
    .bind(msgId, tenantId)
    .first<{
      id: number;
      media_key: string | null;
      media_mime: string | null;
      media_type: string | null;
      created_at: string;
    }>();
}

// Últimas mensagens da conversa, no formato que o Claude espera.
export async function loadHistory(
  db: D1Database,
  tenantId: string,
  contact: string,
  limit = 20,
  phoneNumberId?: string,
): Promise<ChatTurn[]> {
  const identity = await whatsappConversation(db, tenantId, contact, phoneNumberId);
  const { results } = await db
    .prepare(
      `SELECT direction, body FROM messages
       WHERE tenant_id = ?1 AND conversation_id = ?2 AND body IS NOT NULL
       ORDER BY id DESC LIMIT ?3`,
    )
    .bind(tenantId, identity.conversationId, limit)
    .all<{ direction: 'in' | 'out'; body: string }>();

  const turns: ChatTurn[] = results
    .reverse()
    .map((m) => ({ role: m.direction === 'in' ? 'user' : 'assistant', content: m.body }));

  // O Claude exige que a conversa comece com uma fala do usuário.
  while (turns[0] && turns[0].role !== 'user') turns.shift();
  return turns;
}

export async function saveOutbound(
  db: D1Database,
  tenantId: string,
  contact: string,
  body: string,
  waMessageId: string | null,
  phoneNumberId?: string,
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

export async function markAnswered(db: D1Database, waMessageId: string): Promise<void> {
  await db
    .prepare("UPDATE messages SET status = 'answered' WHERE wa_message_id = ?1")
    .bind(waMessageId)
    .run();
}

/** Anexo de uma mensagem do Instagram (que pode ter vários), pela posição. */
export function getInstagramAttachmentForTenant(
  db: D1Database,
  tenantId: string,
  msgId: number,
  position: number,
) {
  return db
    .prepare(`SELECT a.media_key,a.media_mime FROM message_attachments a JOIN messages m ON m.id=a.message_id
      WHERE m.tenant_id=?1 AND m.channel='instagram' AND m.id=?2 AND a.position=?3`)
    .bind(tenantId, msgId, position)
    .first<{ media_key: string; media_mime: string }>();
}
