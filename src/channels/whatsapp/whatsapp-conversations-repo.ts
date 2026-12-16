// Conversas do WhatsApp: o mesmo contato pode chegar pelo telefone ou pelo identificador da Meta.
import { ensureContact } from '../../contacts';
import {
  channelAccountId,
  type ChannelConversation,
  conversationFields,
  ensureConversation,
} from '../core/channel-conversations-repo';
import { whatsappBsuid, whatsappContactPhone } from './whatsapp-address';

export async function ensureWhatsAppConversation(
  db: D1Database,
  tenantId: string,
  phoneNumberId: string,
  contact: {
    address: string;
    bsuid?: string | null;
    name?: string | null;
    username?: string | null;
  },
) {
  const phone = whatsappContactPhone(contact.address);
  const bsuid = whatsappBsuid(contact.bsuid) ?? whatsappBsuid(contact.address);
  if (!phone && !bsuid)
    return ensureConversation(db, tenantId, 'whatsapp', phoneNumberId, contact.address, {
      name: contact.name,
    });

  const [accountId, contactRecord] = await Promise.all([
    channelAccountId(db, tenantId, 'whatsapp', phoneNumberId),
    ensureContact(db, tenantId, {
      phone,
      whatsappBsuid: bsuid,
      name: contact.name ?? null,
    }),
  ]);
  const args = [tenantId, accountId, contactRecord.id, phone, bsuid] as const;
  // Match provider-supplied aliases within this business number. Keep existing conversation IDs and history.
  const match = `SELECT c.id FROM conversations c LEFT JOIN contacts ct ON ct.id=c.contact_id
    WHERE c.tenant_id=?1 AND c.channel='whatsapp' AND c.channel_account_id=?2
    AND (c.contact_id=?3 OR c.external_contact_id=?5 OR ct.whatsapp_bsuid=?5
      OR ((c.external_contact_id=?4 OR ct.phone=?4)
        AND (?5 IS NULL OR ct.whatsapp_bsuid IS NULL OR ct.whatsapp_bsuid=?5)))
    ORDER BY CASE WHEN ct.phone IS NOT NULL AND ct.whatsapp_bsuid IS NOT NULL THEN 0
      WHEN c.external_contact_id=?4 THEN 1 ELSE 2 END, c.id LIMIT 1`;
  const [, , selected] = await db.batch<ChannelConversation>([
    db
      .prepare(`INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,contact_id,tracking_inbound_seen,tracking_text_seen)
      SELECT ?6,?1,'whatsapp',?2,CASE WHEN ?5 IS NOT NULL AND EXISTS(SELECT 1 FROM conversations
        WHERE tenant_id=?1 AND channel='whatsapp' AND channel_account_id=?2 AND external_contact_id=?4)
        THEN ?5 ELSE COALESCE(?4,?5) END,?3,0,0 WHERE NOT EXISTS (${match})`)
      .bind(...args, crypto.randomUUID()),
    db
      .prepare(`UPDATE conversations SET contact_id=COALESCE(contact_id,?3),
      contact_username=COALESCE(?6,contact_username) WHERE id=(${match})`)
      .bind(...args, contact.username ?? null),
    db
      .prepare(
        `SELECT ${conversationFields} FROM conversations c LEFT JOIN contacts ct ON ct.id=c.contact_id WHERE c.id=(${match})`,
      )
      .bind(...args),
  ]);
  const row = selected?.results[0];
  if (!row) throw new Error('Conversa indisponível.');
  return row;
}

export async function whatsappConversation(
  db: D1Database,
  tenantId: string,
  contact: string,
  phoneNumberId: string,
) {
  const account = phoneNumberId?.trim();
  if (!account) throw new Error('Conta do WhatsApp obrigatória.');
  const conversation = await ensureConversation(db, tenantId, 'whatsapp', account, contact, {
    phone: whatsappContactPhone(contact),
    whatsappBsuid: whatsappBsuid(contact),
  });
  return {
    accountId: conversation.channel_account_id,
    conversationId: conversation.id,
    aiPaused: conversation.ai_paused,
  };
}

export async function saveOutbound(
  db: D1Database,
  tenantId: string,
  contact: string,
  body: string,
  waMessageId: string | null,
  phoneNumberId: string,
): Promise<string> {
  const identity = await whatsappConversation(db, tenantId, contact, phoneNumberId);
  await db
    .prepare(
      `INSERT INTO messages (tenant_id,channel,channel_account_id,conversation_id,external_contact_id,direction,external_message_id,body,status)
       VALUES (?1,'whatsapp',?2,?3,?4,'out',?5,?6,'sent')`,
    )
    .bind(tenantId, identity.accountId, identity.conversationId, contact, waMessageId, body)
    .run();
  return identity.conversationId;
}
