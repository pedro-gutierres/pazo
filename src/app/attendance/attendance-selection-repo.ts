import { attendanceConflict, readAttendanceSelection } from '../../attendance';
import { presetsWithSecondary } from '../../shared/business-presets';
import type { VerticalId } from '../../shared/vertical-contract';
import { getVertical, listVerticals } from '../runtime/verticals-registry';

export function attendanceSelectionJsonSql(
  tenant: string,
  vertical: string,
  attendanceIdExpr = "'default'",
) {
  const branches = listVerticals()
    .map((entry) => ({
      id: entry.id,
      sql: entry.attendance.selectionSql(tenant, attendanceIdExpr),
    }))
    .filter(({ sql }) => sql !== 'NULL')
    .map(({ id, sql }) => `WHEN '${id}' THEN ${sql}`);
  if (!branches.length) return 'NULL';
  return `CASE ${vertical}\n    ${branches.join('\n    ')}\n    END`;
}

/** Lê o snapshot de seleção de ofertas para um perfil de atendimento específico. */
export async function readProfileSelectionSnapshot(
  db: D1Database,
  tenantId: string,
  vertical: VerticalId,
  attendanceId = 'default',
): Promise<string | null> {
  const def = getVertical(vertical);
  const expr = def.attendance.selectionSql('?1', '?2');
  if (expr === 'NULL') return null;
  return db
    .prepare(`SELECT ${expr} AS selection_json`)
    .bind(...(expr.includes('?2') ? [tenantId, attendanceId] : [tenantId]))
    .first<string>('selection_json');
}

export async function readProfileSelection(
  db: D1Database,
  tenantId: string,
  vertical: VerticalId,
  attendanceId = 'default',
) {
  const snapshot = await readProfileSelectionSnapshot(db, tenantId, vertical, attendanceId);
  return readAttendanceSelection(snapshot);
}

/** Copia a seleção (ou vínculo de regra consultiva) de um perfil de origem para um perfil destino. */
export function copyProfileSelectionStatements(
  db: D1Database,
  tenantId: string,
  vertical: VerticalId,
  sourceAttendanceId: string,
  targetAttendanceId: string,
): D1PreparedStatement[] {
  const copy = getVertical(vertical).attendance.copySelection;
  return copy ? [copy(db, tenantId, sourceAttendanceId, targetAttendanceId)] : [];
}

export async function commitAttendanceChanges(db: D1Database, statements: D1PreparedStatement[]) {
  try {
    return await db.batch(statements);
  } catch (error) {
    if (String(error).includes('ATTENDANCE_EDIT_CONFLICT')) throw attendanceConflict();
    throw error;
  }
}

export function accountsAndBindingsJsonSql(tenantExpr: string) {
  return `(SELECT json_group_array(json_array(a.id,a.channel,a.status,a.ai_enabled,a.ai_version,
    a.connection_version,a.access_token_enc,a.diagnosed_at,a.health_status,b.attendance_id,b.revision) ORDER BY a.id)
    FROM channel_accounts a
    LEFT JOIN attendance_bindings b ON b.tenant_id=a.tenant_id AND b.channel_account_id=a.id
    WHERE a.tenant_id=${tenantExpr})`;
}

export async function readAttendanceRuleAccountsSnapshot(
  db: D1Database,
  tenantId: string,
  profileRulesSql: string,
) {
  return db
    .prepare(
      `SELECT ${profileRulesSql} AS profile_rules_json,
              ${accountsAndBindingsJsonSql('?1')} AS accounts_json`,
    )
    .bind(tenantId)
    .first<{ profile_rules_json: string | null; accounts_json: string | null }>();
}

/** Snapshot das configurações de atendimento dos motores secundários do modelo do negócio. */
export function addonAttendanceSnapshotsJsonSql(tenant: string) {
  const entries = listVerticals()
    .map((entry) => ({
      id: entry.id,
      sql: entry.attendance.selectionSql(tenant),
      presets: presetsWithSecondary(entry.id),
    }))
    .filter(({ sql, presets }) => sql !== 'NULL' && presets.length > 0);
  if (!entries.length) return "'{}'";
  const pairs = entries.map(
    ({ id, sql, presets }) =>
      `'${id}',CASE WHEN (SELECT bp.preset_id FROM tenants bp WHERE bp.id=${tenant}) IN (${presets.map((preset) => `'${preset}'`).join(',')}) THEN json(${sql}) ELSE NULL END`,
  );
  return `json_object(${pairs.join(', ')})`;
}
