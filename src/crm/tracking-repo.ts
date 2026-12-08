import type {
  ConversationAttribution,
  ConversationConversion,
  ConversationConversions,
} from './tracking-contract';

export async function conversationTracking(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  includeAttribution = true,
) {
  const [attribution, recent, totals] = await Promise.all([
    includeAttribution
      ? db
          .prepare(`SELECT attribution_source AS source,ad_source_id,ad_headline,ad_body,ad_source_url,
      (SELECT source_label FROM conversation_attributions a WHERE a.conversation_id=conversations.id
        AND a.source_type=conversations.attribution_source AND a.occurred_at=conversations.attributed_at
        ORDER BY a.created_at DESC,a.id DESC LIMIT 1) AS source_label,
      attribution_campaign AS campaign_label,attributed_at,ctwa_clid IS NOT NULL AS has_ctwa_clid
      FROM conversations WHERE tenant_id=?1 AND id=?2 AND attribution_source IS NOT NULL`)
          .bind(tenantId, conversationId)
          .first<
            Omit<ConversationAttribution, 'has_ctwa_clid'> & {
              has_ctwa_clid: number;
            }
          >()
      : null,
    db
      .prepare(`SELECT id,value_cents,notes,actor_name,created_at FROM conversation_conversions
      WHERE tenant_id=?1 AND conversation_id=?2 ORDER BY created_at DESC,id DESC LIMIT 10`)
      .bind(tenantId, conversationId)
      .all<ConversationConversion>(),
    db
      .prepare(`SELECT count(*) AS count,coalesce(sum(value_cents),0) AS total_cents FROM conversation_conversions
      WHERE tenant_id=?1 AND conversation_id=?2`)
      .bind(tenantId, conversationId)
      .first<{ count: number; total_cents: number }>(),
  ]);
  return {
    attribution: attribution
      ? { ...attribution, has_ctwa_clid: attribution.has_ctwa_clid === 1 }
      : null,
    conversions: {
      recent: recent.results,
      count: totals?.count ?? 0,
      total_cents: totals?.total_cents ?? 0,
    } satisfies ConversationConversions,
  };
}

export function validReais(value: unknown) {
  const cents = typeof value === 'number' ? Math.round(value * 100) : NaN;
  return Number.isSafeInteger(cents) && cents > 0 && cents / 100 === value ? cents : null;
}

export function conversionKey(request: Request) {
  const key = request.headers.get('Idempotency-Key');
  return key && /^[\w.:-]{1,128}$/.test(key) ? key : undefined;
}

type Sale = {
  id: string;
  tenantId: string;
  conversationId: string;
  channel: string;
  /** `id` nulo: venda confirmada sozinha (pagamento online). */
  actor: { id: number | null; name: string };
  cents: number;
  notes: string;
  key: string;
  firstOnly?: boolean;
  expectedCount?: number;
  /** Venda de um pagamento informado: só entra se o aviso estiver confirmado. */
  claimId?: string;
  /** Venda de um atendimento: só entra se o agendamento tiver sido concluído como pago. */
  appointmentId?: number;
};

// Gatilhos na gravação: `crm_sale_stage` soma `deal_value_cents` e leva conversa aberta a Fechado;
// `tracking_conversion_recorded` enfileira o webhook `conversion.recorded` e o evento CAPI `Purchase`.
export function insertSale(db: D1Database, sale: Sale) {
  return db
    .prepare(`INSERT INTO conversation_conversions
      (id,tenant_id,conversation_id,actor_user_id,actor_name,value_cents,notes,idempotency_key)
    SELECT ?1,c.tenant_id,c.id,?5,?6,?7,?8,?9 FROM conversations c
    WHERE c.tenant_id=?2 AND c.id=?3 AND c.channel=?4
      AND (EXISTS (SELECT 1 FROM tracking_workspaces WHERE id=?2) OR EXISTS (SELECT 1 FROM crm_workspaces WHERE id=?2))
      AND (?10 IS NULL OR ?10=(SELECT count(*) FROM conversation_conversions WHERE tenant_id=?2 AND conversation_id=?3))
      AND (?11=0 OR EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=?3 AND kind='won'))
      AND (?12 IS NULL OR EXISTS (SELECT 1 FROM charges WHERE tenant_id=?2 AND id=?12 AND status='confirmed'))
      AND (?13 IS NULL OR EXISTS (SELECT 1 FROM appointments
        WHERE tenant_id=?2 AND id=?13 AND status='completed' AND payment_status='paid'))
    ON CONFLICT(tenant_id,conversation_id,idempotency_key) DO NOTHING`)
    .bind(
      sale.id,
      sale.tenantId,
      sale.conversationId,
      sale.channel,
      sale.actor.id,
      sale.actor.name,
      sale.cents,
      sale.notes,
      sale.key,
      sale.firstOnly ? 0 : (sale.expectedCount ?? null),
      sale.firstOnly ? 1 : 0,
      sale.claimId ?? null,
      sale.appointmentId ?? null,
    );
}

export function findSale(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  id: string | null,
  key: string | null,
) {
  return db
    .prepare(`SELECT id,value_cents,notes,actor_name,created_at FROM conversation_conversions
      WHERE tenant_id=?1 AND conversation_id=?2 AND (id=?3 OR idempotency_key=?4)`)
    .bind(tenantId, conversationId, id, key)
    .first<ConversationConversion>();
}
