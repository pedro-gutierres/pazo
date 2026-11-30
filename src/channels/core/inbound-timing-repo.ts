import { adaptiveReplyDelay } from './debounce';

export async function scheduleInboundBatch(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  messageId: number,
  now: number,
  configuredDelay?: number,
) {
  const batch = await db
    .prepare(`SELECT id,body,ingested_at FROM messages
    WHERE tenant_id=?1 AND conversation_id=?2 AND direction='in' AND status='received' AND id<=?3
    ORDER BY id`)
    .bind(tenantId, conversationId, messageId)
    .all<{ id: number; body: string | null; ingested_at: number }>();
  const first = batch.results[0];
  if (!first) return;
  const text = batch.results
    .flatMap(({ body }) =>
      body && !['[Imagem recebida]', '[Mensagem de áudio recebida]'].includes(body) ? [body] : [],
    )
    .join('\n');
  const latest = batch.results.at(-1)!;
  const jitter = (Math.imul(latest.id, 2654435761) >>> 0) % 11;
  const delay = configuredDelay ?? adaptiveReplyDelay(text, batch.results.length, jitter);
  await db
    .prepare(`UPDATE conversations SET reply_scheduled_for=?4
    WHERE tenant_id=?1 AND id=?2 AND last_inbound_msg_id=?3 AND reply_scheduled_for IS NOT NULL AND ai_paused=0`)
    .bind(
      tenantId,
      conversationId,
      messageId,
      Math.min(
        (latest.ingested_at || now) + Math.min(90, delay) * 1000,
        (first.ingested_at || now) + 90_000,
      ),
    )
    .run();
}

export async function claimInboundIndicator(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  messageId: number,
) {
  const claim = await db
    .prepare(`UPDATE messages SET typing_requested=1
    WHERE id=?3 AND tenant_id=?1 AND conversation_id=?2 AND direction='in' AND status='received'
      AND typing_requested=0
      AND EXISTS(SELECT 1 FROM conversations WHERE id=?2 AND tenant_id=?1 AND ai_paused=0 AND reply_scheduled_for IS NOT NULL)
      AND NOT EXISTS(SELECT 1 FROM messages WHERE tenant_id=?1 AND conversation_id=?2
        AND direction='in' AND status='received' AND id<?3)`)
    .bind(tenantId, conversationId, messageId)
    .run();
  return Boolean(claim.meta.changes);
}
