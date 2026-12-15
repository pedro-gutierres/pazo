import { teamMemberHasWorkspaceSql } from '../../account';

export type SimulationRequest = {
  payload_hash: string;
  status: 'pending' | 'completed' | 'failed';
  lease_until: number;
  reply: string | null;
};

const REQUEST_KEY = 'tenant_id=?1 AND user_id=?2 AND request_id=?3';
const ACTIVE_WORKSPACE_ADMIN = `EXISTS(SELECT 1 FROM users u JOIN tenants t ON t.id=?1
  WHERE u.id=?2 AND u.active=1 AND t.active=1 AND (t.owner_user_id=u.id OR ${teamMemberHasWorkspaceSql('t', 'u.id', "'admin'")}))`;

export function findSimulationRequest(
  db: D1Database,
  tenantId: string,
  userId: number,
  requestId: string,
) {
  return db
    .prepare(
      `SELECT payload_hash,status,lease_until,reply FROM attendance_simulation_requests WHERE ${REQUEST_KEY}`,
    )
    .bind(tenantId, userId, requestId)
    .first<SimulationRequest>();
}

export async function reserveSimulationRequest(
  db: D1Database,
  params: {
    tenantId: string;
    userId: number;
    requestId: string;
    hasExisting: boolean;
    payloadHash: string;
    lease: string;
    leaseUntil: number;
    now: number;
  },
): Promise<boolean> {
  const key = [params.tenantId, params.userId, params.requestId] as const;
  const operation = params.hasExisting
    ? db
        .prepare(`UPDATE attendance_simulation_requests SET status='pending',lease=?4,lease_until=?5,updated_at=?6
          WHERE ${REQUEST_KEY} AND (status='failed' OR (status='pending' AND lease_until<=?6))
          AND ${ACTIVE_WORKSPACE_ADMIN}`)
        .bind(...key, params.lease, params.leaseUntil, params.now)
    : db
        .prepare(`INSERT INTO attendance_simulation_requests
          (tenant_id,user_id,request_id,payload_hash,status,lease,lease_until,updated_at)
          VALUES(?1,?2,?3,?4,'pending',?5,?6,?7)
          ON CONFLICT(tenant_id,user_id,request_id) DO NOTHING`)
        .bind(...key, params.payloadHash, params.lease, params.leaseUntil, params.now);
  return Boolean((await operation.run()).meta.changes);
}

export async function completeSimulationRequest(
  db: D1Database,
  params: {
    tenantId: string;
    userId: number;
    requestId: string;
    lease: string;
    updatedAt: number;
    replyJson: string;
  },
): Promise<boolean> {
  const updated = await db
    .prepare(`UPDATE attendance_simulation_requests SET status='completed',updated_at=?5,reply=?6
      WHERE ${REQUEST_KEY} AND lease=?4 AND status='pending' AND ${ACTIVE_WORKSPACE_ADMIN}`)
    .bind(
      params.tenantId,
      params.userId,
      params.requestId,
      params.lease,
      params.updatedAt,
      params.replyJson,
    )
    .run();
  if (!updated.meta.changes) return false;
  // O primeiro teste como cliente conta como passo feito na jornada do Início.
  await db
    .prepare(
      `INSERT INTO attendance_milestones(tenant_id,first_simulated_at) VALUES(?1,?2)
       ON CONFLICT(tenant_id) DO UPDATE SET first_simulated_at=coalesce(first_simulated_at,excluded.first_simulated_at)`,
    )
    .bind(params.tenantId, new Date(params.updatedAt).toISOString())
    .run();
  return true;
}

/** Um cliente pediu produto num negócio que ainda só agenda; conta uma vez por conversa. */
export async function recordProductRequest(
  db: D1Database,
  tenantId: string,
  conversationId: string,
) {
  await db
    .prepare(
      'INSERT OR IGNORE INTO attendance_product_requests(tenant_id,conversation_id) VALUES(?1,?2)',
    )
    .bind(tenantId, conversationId)
    .run();
}

/** Expressão SQL: em quantas conversas clientes pediram produto. */
export const productRequestsSql = (tenantExpr: string) =>
  `(SELECT count(*) FROM attendance_product_requests pr WHERE pr.tenant_id=${tenantExpr})`;

/** Expressão SQL: o negócio já testou o atendimento como cliente pelo menos uma vez. */
export const attendanceTestedSql = (tenantExpr: string) =>
  `EXISTS (SELECT 1 FROM attendance_milestones am WHERE am.tenant_id=${tenantExpr} AND am.first_simulated_at IS NOT NULL)`;

export function failSimulationRequest(
  db: D1Database,
  tenantId: string,
  userId: number,
  requestId: string,
  lease: string,
  updatedAt = Date.now(),
) {
  return db
    .prepare(`UPDATE attendance_simulation_requests SET status='failed',updated_at=?5
    WHERE ${REQUEST_KEY} AND status='pending' AND lease=?4`)
    .bind(tenantId, userId, requestId, lease, updatedAt)
    .run();
}

export async function purgeExpiredSimulationData(db: D1Database, now = Date.now()) {
  await db.batch([
    db
      .prepare(`DELETE FROM attendance_simulation_attempts WHERE rowid IN (
      SELECT rowid FROM attendance_simulation_attempts WHERE at<?1 LIMIT 1000)`)
      .bind(now - 10 * 60_000),
    db
      .prepare(`DELETE FROM attendance_simulation_requests WHERE rowid IN (
      SELECT rowid FROM attendance_simulation_requests WHERE updated_at<?1 LIMIT 1000)`)
      .bind(now - 24 * 60 * 60_000),
  ]);
}
