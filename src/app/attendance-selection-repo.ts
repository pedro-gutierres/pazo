import { presetsWithSecondary } from '../shared/business-presets';
import { listVerticals } from './verticals-registry';

export function attendanceSelectionJsonSql(tenant: string, vertical: string) {
  const branches = listVerticals()
    .map((entry) => ({ id: entry.id, sql: entry.attendance.selectionSql(tenant) }))
    .filter(({ sql }) => sql !== 'NULL')
    .map(({ id, sql }) => `WHEN '${id}' THEN ${sql}`);
  if (!branches.length) return 'NULL';
  return `CASE ${vertical}\n    ${branches.join('\n    ')}\n    END`;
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

export async function saveBusinessAttendance(db: D1Database, statements: D1PreparedStatement[]) {
  const [result] = await db.batch(statements);
  return result?.meta.changes === 1;
}
