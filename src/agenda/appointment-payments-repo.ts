// Sinal do agendamento pago online: o agendamento esperando pagamento segura o horário até o
// link vencer. Pago vira marcado (sinal pago, ou pago inteiro com 100%); vencido é cancelado e
// libera o horário.

export async function settleAppointmentDeposit(
  db: D1Database,
  tenantId: string,
  appointmentId: number,
  outcome: 'paid' | 'pending' | 'expired',
): Promise<boolean> {
  if (outcome === 'pending') return false;
  const sql =
    outcome === 'paid'
      ? `UPDATE appointments SET
           status=CASE WHEN status='awaiting_payment' THEN 'scheduled' ELSE status END,
           payment_status=CASE WHEN coalesce((SELECT d.deposit_percent FROM agenda_service_details d
             WHERE d.tenant_id=appointments.tenant_id AND d.item_id=appointments.service_id),0)>=100
             THEN 'paid' ELSE 'deposit_paid' END
         WHERE tenant_id=?1 AND id=?2 AND status IN ('awaiting_payment','scheduled','confirmed')`
      : `UPDATE appointments SET status='canceled', cancel_reason='payment_expired'
         WHERE tenant_id=?1 AND id=?2 AND status='awaiting_payment'`;
  const result = await db.prepare(sql).bind(tenantId, appointmentId).run();
  return result.meta.changes === 1;
}

/** O link do sinal não saiu: o agendamento fica marcado e o sinal segue pelo comprovante. */
export async function releaseAwaitingAppointment(
  db: D1Database,
  tenantId: string,
  appointmentId: number,
) {
  await db
    .prepare(
      `UPDATE appointments SET status='scheduled'
      WHERE tenant_id=?1 AND id=?2 AND status='awaiting_payment'`,
    )
    .bind(tenantId, appointmentId)
    .run();
}
