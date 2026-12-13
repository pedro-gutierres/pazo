export const unsentMessageBody = '[Mensagem apagada pelo cliente]';

/** Apaga texto e mídia de uma mensagem que o contato apagou; devolve as chaves de mídia a remover. */
export async function eraseInstagramUnsentMessage(
  db: D1Database,
  params: {
    tenantId: string;
    channelAccountId: number;
    externalMessageId: string;
  },
): Promise<{ erased: boolean; mediaKeys: string[] }> {
  const row = await db
    .prepare(
      `SELECT id,media_key FROM messages WHERE tenant_id=?1 AND channel='instagram'
      AND channel_account_id=?2 AND external_message_id=?3 AND direction='in'`,
    )
    .bind(params.tenantId, params.channelAccountId, params.externalMessageId)
    .first<{ id: number; media_key: string | null }>();
  if (!row) return { erased: false, mediaKeys: [] };
  const attachments = await db
    .prepare('SELECT media_key FROM message_attachments WHERE message_id=?1')
    .bind(row.id)
    .all<{ media_key: string }>();
  // Tirar a reserva da mídia impede que um preparo ainda em andamento grave a foto de volta.
  await db.batch([
    db.prepare('DELETE FROM message_attachments WHERE message_id=?1').bind(row.id),
    db
      .prepare(
        `UPDATE messages SET body=?2,media_key=NULL,media_mime=NULL,media_type=NULL,
        media_prepared=1,media_lease_token=NULL,media_lease_until=NULL,audio_unavailable=0,
        inbound_image_count=0 WHERE id=?1 AND tenant_id=?3`,
      )
      .bind(row.id, unsentMessageBody, params.tenantId),
  ]);
  const mediaKeys = [row.media_key, ...attachments.results.map((item) => item.media_key)].filter(
    (key): key is string => Boolean(key),
  );
  return { erased: true, mediaKeys: [...new Set(mediaKeys)] };
}
