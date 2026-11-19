import { jsonResponse } from '../http';
import { startIntegrationDeliveries } from '../integration-deliveries';
import type { ConversationAttribution, ConversationConversion, ConversationConversions } from '../tracking-contract';
import type { Env } from '../types';

export async function conversationTracking(db: D1Database, tenantId: string, conversationId: string) {
  const [attribution, recent, totals] = await Promise.all([
    db.prepare(`SELECT attribution_source AS source,ad_source_id,ad_headline,ad_body,ad_source_url,
      (SELECT source_label FROM conversation_attributions a WHERE a.conversation_id=conversations.id
        AND a.source_type=conversations.attribution_source AND a.occurred_at=conversations.attributed_at
        ORDER BY a.created_at DESC,a.id DESC LIMIT 1) AS source_label,
      attribution_campaign AS campaign_label,attributed_at,ctwa_clid IS NOT NULL AS has_ctwa_clid
      FROM conversations WHERE tenant_id=?1 AND id=?2 AND attribution_source IS NOT NULL`)
      .bind(tenantId,conversationId).first<Omit<ConversationAttribution,'has_ctwa_clid'> & { has_ctwa_clid: number }>(),
    db.prepare(`SELECT id,value_cents,notes,actor_name,created_at FROM conversation_conversions
      WHERE tenant_id=?1 AND conversation_id=?2 ORDER BY created_at DESC,id DESC LIMIT 10`)
      .bind(tenantId,conversationId).all<ConversationConversion>(),
    db.prepare(`SELECT count(*) AS count,coalesce(sum(value_cents),0) AS total_cents FROM conversation_conversions
      WHERE tenant_id=?1 AND conversation_id=?2`).bind(tenantId,conversationId).first<{ count: number; total_cents: number }>(),
  ]);
  return {
    attribution: attribution ? { ...attribution, has_ctwa_clid: attribution.has_ctwa_clid === 1 } : null,
    conversions: { recent: recent.results, count: totals?.count ?? 0, total_cents: totals?.total_cents ?? 0 } satisfies ConversationConversions,
  };
}

export async function recordConversion(
  request: Request, env: Env, tenantId: string, channel: string, conversationId: string,
  actor: { id: number; name: string }, ctx?: ExecutionContext,
) {
  const disabled = () => jsonResponse({ error: 'O módulo de tráfego está desativado.', code: 'MODULE_DISABLED' }, 403);
  if (!await env.DB.prepare('SELECT id FROM tracking_workspaces WHERE id=?1').bind(tenantId).first()) return disabled();
  let body: { value?: unknown; notes?: unknown } | null;
  try { body = await request.json(); } catch { body = null; }
  const value = body?.value;
  const cents = typeof value === 'number' ? Math.round(value * 100) : NaN;
  if (typeof value !== 'number' || !Number.isSafeInteger(cents) || cents <= 0 || cents / 100 !== value) {
    return jsonResponse({ error: 'Informe um valor positivo em reais com até duas casas decimais.' }, 400);
  }
  const rawNotes = body?.notes ?? '';
  if (typeof rawNotes !== 'string' || rawNotes.trim().length > 1000) {
    return jsonResponse({ error: 'A observação deve ter até 1.000 caracteres.' }, 400);
  }
  const notes = rawNotes.trim();
  const key = request.headers.get('Idempotency-Key');
  if (key !== null && (!key || key.length > 128 || !/^[\w.:-]+$/.test(key))) {
    return jsonResponse({ error: 'Chave de idempotência inválida.' }, 400);
  }
  const id = crypto.randomUUID();
  const inserted = await env.DB.prepare(`INSERT INTO conversation_conversions
      (id,tenant_id,conversation_id,actor_user_id,actor_name,value_cents,notes,idempotency_key)
    SELECT ?1,c.tenant_id,c.id,?5,?6,?7,?8,?9 FROM conversations c
    JOIN tracking_workspaces t ON t.id=c.tenant_id WHERE c.tenant_id=?2 AND c.id=?3 AND c.channel=?4
    ON CONFLICT(tenant_id,conversation_id,idempotency_key) DO NOTHING`)
    .bind(id,tenantId,conversationId,channel,actor.id,actor.name,cents,notes,key).run();
  const conversion = await env.DB.prepare(`SELECT id,value_cents,notes,actor_name,created_at FROM conversation_conversions
      WHERE tenant_id=?1 AND conversation_id=?2 AND (id=?3 OR idempotency_key=?4)`)
    .bind(tenantId,conversationId,id,key).first<ConversationConversion>();
  if (!conversion) return disabled();
  if (conversion.value_cents !== cents || conversion.notes !== notes) {
    return jsonResponse({ error: 'Esta chave já foi usada para outra venda.' }, 409);
  }
  if (inserted.meta.changes) startIntegrationDeliveries(env, ctx, tenantId);
  return jsonResponse({ conversion }, inserted.meta.changes ? 201 : 200);
}
