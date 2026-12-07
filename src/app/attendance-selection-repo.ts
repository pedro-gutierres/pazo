import { listVerticals } from './verticals-registry';

export function attendanceSelectionJsonSql(tenant: string, vertical: string) {
  const branches = listVerticals()
    .map((entry) => ({ id: entry.id, sql: entry.attendance.selectionSql(tenant) }))
    .filter(({ sql }) => sql !== 'NULL')
    .map(({ id, sql }) => `WHEN '${id}' THEN ${sql}`);
  if (!branches.length) return 'NULL';
  return `CASE ${vertical}\n    ${branches.join('\n    ')}\n    END`;
}

/** Snapshot das configurações de atendimento de verticais secundárias ligadas em `business_addons`. */
export function addonAttendanceSnapshotsJsonSql(tenant: string) {
  const entries = listVerticals()
    .map((entry) => ({ id: entry.id, sql: entry.attendance.selectionSql(tenant) }))
    .filter(({ sql }) => sql !== 'NULL');
  if (!entries.length) return "'{}'";
  const pairs = entries.map(
    ({ id, sql }) =>
      `'${id}',CASE WHEN EXISTS (SELECT 1 FROM business_addons ba WHERE ba.tenant_id=${tenant} AND ba.addon='${id}') THEN json(${sql}) ELSE NULL END`,
  );
  return `json_object(${pairs.join(', ')})`;
}

export async function saveBusinessAttendance(db: D1Database, statements: D1PreparedStatement[]) {
  const [result] = await db.batch(statements);
  return result?.meta.changes === 1;
}
