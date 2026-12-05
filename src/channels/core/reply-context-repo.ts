export interface ReplyHistoryMessage {
  id: number;
  body: string;
  direction: 'in' | 'out';
}

export async function listRecentConversationMessagesBefore(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  beforeMessageId: number,
): Promise<ReplyHistoryMessage[]> {
  const { results } = await db
    .prepare(`SELECT id,body,direction FROM messages WHERE tenant_id=?1 AND conversation_id=?2
    AND id<?3 AND body IS NOT NULL ORDER BY id DESC LIMIT 20`)
    .bind(tenantId, conversationId, beforeMessageId)
    .all<ReplyHistoryMessage>();
  return results;
}
