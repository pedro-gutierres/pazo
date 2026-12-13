import type { ChannelConversation, StoredMedia } from './channel-conversations-repo';

export async function saveHumanChannelOutbound(
  db: D1Database,
  conversation: ChannelConversation,
  text: string | null,
  externalMessageId: string,
  media?: StoredMedia,
): Promise<void> {
  await db
    .prepare(`INSERT INTO messages(tenant_id,channel,channel_account_id,conversation_id,external_contact_id,direction,
    wa_message_id,external_message_id,body,status,media_key,media_mime,media_type,media_prepared)
    VALUES(?1,?2,?3,?4,?5,'out',?6,?7,?8,'human',?9,?10,?11,1)`)
    .bind(
      conversation.tenant_id,
      conversation.channel,
      conversation.channel_account_id,
      conversation.id,
      conversation.external_contact_id,
      conversation.channel === 'whatsapp' ? externalMessageId : null,
      externalMessageId,
      text,
      media?.key ?? null,
      media?.mime ?? null,
      media?.type ?? null,
    )
    .run();
}

/** Aviso do negócio enviado: fica no histórico como mensagem do atendimento, sem pausar a IA. */
export async function saveBusinessNoticeOutbound(
  db: D1Database,
  conversation: ChannelConversation,
  text: string,
  externalMessageId: string,
): Promise<void> {
  await db
    .prepare(`INSERT INTO messages(tenant_id,channel,channel_account_id,conversation_id,external_contact_id,direction,
    wa_message_id,external_message_id,body,status)
    VALUES(?1,?2,?3,?4,?5,'out',?6,?7,?8,'sent')`)
    .bind(
      conversation.tenant_id,
      conversation.channel,
      conversation.channel_account_id,
      conversation.id,
      conversation.external_contact_id,
      conversation.channel === 'whatsapp' ? externalMessageId : null,
      externalMessageId,
      text,
    )
    .run();
}
