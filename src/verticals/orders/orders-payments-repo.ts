// Pagamento online do pedido: o que muda no pedido quando o link é pago ou vence.

/**
 * Pagamento online do pedido resolvido: pago entra em "Novos" (o pedido esperando pagamento
 * nunca chegou à cozinha); vencido cancela o pedido que ainda esperava pagamento.
 */
export async function settleOrderPayment(
  db: D1Database,
  tenantId: string,
  orderId: string,
  outcome: 'paid' | 'pending' | 'expired',
): Promise<boolean> {
  const sql =
    outcome === 'paid'
      ? `UPDATE orders SET payment_status='paid',
           status=CASE WHEN status='awaiting_payment' THEN 'new' ELSE status END,
           created_at=CASE WHEN status='awaiting_payment' THEN datetime('now') ELSE created_at END,
           updated_at=datetime('now')
         WHERE tenant_id=?1 AND id=?2`
      : outcome === 'expired'
        ? `UPDATE orders SET status='canceled', cancel_reason='payment_expired',
             canceled_at=datetime('now'), updated_at=datetime('now')
           WHERE tenant_id=?1 AND id=?2 AND status='awaiting_payment'`
        : `UPDATE orders SET payment_status='pending', updated_at=datetime('now')
           WHERE tenant_id=?1 AND id=?2`;
  const result = await db.prepare(sql).bind(tenantId, orderId).run();
  return result.meta.changes === 1;
}

/** O link não saiu: o pedido segue como hoje (Novo, Pix conferido à mão). */
export async function releaseAwaitingOrder(db: D1Database, tenantId: string, orderId: string) {
  await db
    .prepare(
      `UPDATE orders SET status='new', updated_at=datetime('now')
      WHERE tenant_id=?1 AND id=?2 AND status='awaiting_payment'`,
    )
    .bind(tenantId, orderId)
    .run();
}
