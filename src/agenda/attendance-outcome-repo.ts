import { splitTotal, totalColumn } from '../shared/list-total';
import { appointmentEndSql, openAppointmentStatuses } from './attendance-sql';

export type PendingAttendanceRow = {
  id: number;
  contact_name: string;
  service_name: string | null;
  scheduled_at: string;
  professional_name: string | null;
  service_id: string | null;
  origin_conversation_id: string | null;
  status: string;
  payment_status: string | null;
};

export type AttendanceOutcomeRow = PendingAttendanceRow & {
  ends: string;
  origin_channel: string;
};

/** Quantos itens cada lista de pendências traz; o total vem junto para a tela avisar o corte. */
export const pendingListLimit = 100;

export async function listPendingAttendanceRows(
  db: D1Database,
  tenantId: string,
  nowLocalMinute: string,
) {
  const list = (condition: string, ...binds: string[]) =>
    db
      .prepare(
        `SELECT a.id,a.contact_name,a.service_name,a.scheduled_at,a.professional_name,a.service_id,
        a.origin_conversation_id,a.status,a.payment_status,${totalColumn} FROM appointments a
        WHERE a.tenant_id=?1 AND ${condition} ORDER BY a.scheduled_at,a.id LIMIT ${pendingListLimit}`,
      )
      .bind(tenantId, ...binds)
      .all<PendingAttendanceRow & { total: number }>()
      .then(({ results }) => splitTotal(results));
  const [toConfirm, toReceive] = await Promise.all([
    list(`a.status IN ${openAppointmentStatuses} AND ${appointmentEndSql}<=?2`, nowLocalMinute),
    list(`a.status='completed' AND a.payment_status='pending'`),
  ]);
  return { toConfirm, toReceive };
}

export function findAppointmentForOutcome(db: D1Database, tenantId: string, appointmentId: number) {
  return db
    .prepare(
      `SELECT a.*,${appointmentEndSql} AS ends FROM appointments a WHERE a.id=?1 AND a.tenant_id=?2`,
    )
    .bind(appointmentId, tenantId)
    .first<AttendanceOutcomeRow>();
}

function stillOpenSql(receiving: boolean) {
  return receiving
    ? `status='completed' AND payment_status='pending'`
    : `status IN ${openAppointmentStatuses}`;
}

export async function markAppointmentNoShow(
  db: D1Database,
  params: {
    tenantId: string;
    appointmentId: number;
    conversationId: string | null;
    reason: string;
    receiving: boolean;
  },
): Promise<boolean> {
  const stillOpen = stillOpenSql(params.receiving);
  const [marked] = await db.batch([
    db
      .prepare(
        `UPDATE appointments SET status='no_show',payment_status=NULL
        WHERE id=?1 AND tenant_id=?2 AND ${stillOpen}`,
      )
      .bind(params.appointmentId, params.tenantId),
    db
      .prepare(
        `UPDATE conversations SET lost_reason=?3,lost_notes=NULL,stage_updated_at=datetime('now'),
        crm_stage_id=(SELECT id FROM crm_stages WHERE tenant_id=?2 AND kind='lost' ORDER BY position,id LIMIT 1)
        WHERE id=?1 AND tenant_id=?2 AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=?2)
          AND EXISTS (SELECT 1 FROM crm_effective_stages WHERE conversation_id=?1 AND kind='open')
          AND EXISTS (SELECT 1 FROM appointments WHERE id=?4 AND tenant_id=?2 AND status='no_show')`,
      )
      .bind(params.conversationId, params.tenantId, params.reason, params.appointmentId),
  ]);
  return Boolean(marked?.meta.changes);
}

export async function completeAppointmentWithOptionalSale(
  db: D1Database,
  params: {
    tenantId: string;
    appointmentId: number;
    paymentStatus: string | null;
    receiving: boolean;
    saleStatement?: D1PreparedStatement;
  },
): Promise<{ updated: boolean; saleInserted: boolean }> {
  const stillOpen = stillOpenSql(params.receiving);
  const statements = [
    db
      .prepare(
        `UPDATE appointments SET status='completed',payment_status=?3
        WHERE id=?1 AND tenant_id=?2 AND ${stillOpen}`,
      )
      .bind(params.appointmentId, params.tenantId, params.paymentStatus),
  ];
  if (params.saleStatement) {
    statements.push(params.saleStatement);
  }
  const results = await db.batch(statements);
  return {
    updated: Boolean(results[0]?.meta.changes),
    saleInserted: Boolean(params.saleStatement && results[1]?.meta.changes),
  };
}

export async function concludeForgottenAppointments(
  db: D1Database,
  cutoff: string,
  note: string,
): Promise<number> {
  const result = await db
    .prepare(`UPDATE appointments SET status='completed',payment_status=NULL,
      notes=CASE WHEN trim(coalesce(notes,''))='' THEN ?2 ELSE notes||char(10)||?2 END
    WHERE id IN (SELECT a.id FROM appointments a
      WHERE a.status IN ${openAppointmentStatuses} AND ${appointmentEndSql}<=?1)`)
    .bind(cutoff, note)
    .run();
  return result.meta.changes ?? 0;
}
