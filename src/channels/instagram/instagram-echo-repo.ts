export async function insertInstagramEchoMessage(
  db: D1Database,
  params: {
    tenantId: string;
    channelAccountId: number;
    externalContactId: string;
    externalMessageId: string;
    replyToExternalId?: string;
    body: string;
    sentAt: string;
    hasMedia: boolean;
  },
): Promise<boolean> {
  // Só entra em conversa que já existe; conversa aberta pela equipe no app não vira lead.
  const result = await db
    .prepare(`INSERT OR IGNORE INTO messages(tenant_id,channel,channel_account_id,conversation_id,
      external_contact_id,direction,external_message_id,body,status,message_origin,media_prepared,created_at,reply_to_external_id)
    SELECT c.tenant_id,'instagram',c.channel_account_id,c.id,c.external_contact_id,'out',?4,?5,'sent','business_app',?7,?6,?8
    FROM conversations c WHERE c.tenant_id=?1 AND c.channel='instagram' AND c.channel_account_id=?2 AND c.external_contact_id=?3`)
    .bind(
      params.tenantId,
      params.channelAccountId,
      params.externalContactId,
      params.externalMessageId,
      params.body,
      params.sentAt,
      params.hasMedia ? 0 : 1,
      params.replyToExternalId ?? null,
    )
    .run();
  return Boolean(result.meta.changes);
}

export function findPendingInstagramEchoMedia(
  db: D1Database,
  channelAccountId: number,
  externalMessageId: string,
) {
  // Também retoma a mídia de uma tentativa anterior que caiu no meio.
  return db
    .prepare(`SELECT id FROM messages WHERE channel_account_id=?1 AND external_message_id=?2
      AND message_origin='business_app' AND media_prepared=0`)
    .bind(channelAccountId, externalMessageId)
    .first<{ id: number }>();
}
