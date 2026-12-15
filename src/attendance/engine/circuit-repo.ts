import { logWarn } from '../../shared/log';

const pauseMs = 15 * 60_000;
const probeLeaseMs = 2 * 60_000;

export async function reserveClaudeExecution(db: D1Database, tenantId: string) {
  const state = await db
    .prepare('SELECT incident_id FROM attendance_claude_circuits WHERE tenant_id=?1')
    .bind(tenantId)
    .first<{ incident_id: string | null }>();
  if (!state?.incident_id) return { probe: null };
  const token = crypto.randomUUID();
  const now = Date.now();
  const claim = await db
    .prepare(`UPDATE attendance_claude_circuits SET probe_token=?2,probe_until=?3
    WHERE tenant_id=?1 AND incident_id IS NOT NULL AND open_until<=?4 AND probe_until<=?4`)
    .bind(tenantId, token, now + probeLeaseMs, now)
    .run();
  return claim.meta.changes ? { probe: token } : null;
}

export async function finishClaudeExecution(
  db: D1Database,
  tenantId: string,
  probe: string | null,
  outcome: 'success' | 'failure' | 'neutral',
) {
  const openUntil = Date.now() + pauseMs;
  if (probe) {
    await db
      .prepare(`UPDATE attendance_claude_circuits SET probe_token=NULL,probe_until=0,
      incident_id=CASE WHEN ?3='success' THEN NULL ELSE incident_id END,
      failures=CASE WHEN ?3='success' THEN 0 ELSE failures END,
      open_until=CASE WHEN ?3='success' THEN 0 WHEN ?3='failure' THEN ?4 ELSE open_until END
      WHERE tenant_id=?1 AND probe_token=?2`)
      .bind(tenantId, probe, outcome, openUntil)
      .run();
  } else if (outcome === 'success') {
    await db
      .prepare(
        'UPDATE attendance_claude_circuits SET failures=0 WHERE tenant_id=?1 AND incident_id IS NULL',
      )
      .bind(tenantId)
      .run();
  } else if (outcome === 'failure') {
    // Na transição `incident_id` NULL -> preenchido, o gatilho `attendance_claude_alert` enfileira o alerta ao dono.
    const opened = await db
      .prepare(`INSERT INTO attendance_claude_circuits(tenant_id,failures) VALUES(?1,1)
      ON CONFLICT(tenant_id) DO UPDATE SET failures=failures+1,
        incident_id=CASE WHEN failures=2 THEN ?2 END,
        open_until=CASE WHEN failures=2 THEN ?3 ELSE 0 END
      WHERE incident_id IS NULL RETURNING incident_id`)
      .bind(tenantId, crypto.randomUUID(), openUntil)
      .first<{ incident_id: string | null }>();
    if (opened?.incident_id) logWarn('ATTENDANCE_CLAUDE_CIRCUIT_OPEN', { tenant_id: tenantId });
  }
}
