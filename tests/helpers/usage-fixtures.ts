import type { MockD1Database } from './d1-mock';

let message = 0;

/** A IA respondeu nesta conversa (por padrão, agora). */
export function aiAnswered(
  db: MockD1Database,
  tenantId: string,
  conversationId: string,
  at = new Date().toISOString(),
) {
  db.sqlite
    .prepare(
      `INSERT INTO plan_usage(tenant_id,month,metric,request_id,amount,status,reserved_at)
       VALUES(?,substr(?,1,7),'responses',?,1,'completed',?)`,
    )
    .run(tenantId, at, `reply:${conversationId}:${++message}`, at);
}
