// Trechos SQL da confirmação de atendimento, sem dependências do Worker (a Visão geral também usa).
export const openAppointmentStatuses = "('agendado','pre_agendado','confirmado')";
export const appointmentEndSql = "coalesce(a.ends_at,datetime(a.scheduled_at,'+30 minutes'))";

/** Quantidade de pendências por negócio, para a Visão geral. */
export function pendingAttendanceCountSql(tenantColumn: string, nowParam: string) {
  return `(SELECT count(*) FROM appointments a WHERE a.tenant_id=${tenantColumn}
    AND ((a.status IN ${openAppointmentStatuses} AND ${appointmentEndSql}<=${nowParam})
      OR (a.status='concluido' AND a.payment_status='pending')))`;
}
