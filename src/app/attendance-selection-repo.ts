import { listVerticals } from './verticals-registry';

export function attendanceSelectionJsonSql(tenant: string, vertical: string) {
  const branches = listVerticals()
    .map((entry) => ({ id: entry.id, sql: entry.attendance.selectionSql(tenant) }))
    .filter(({ sql }) => sql !== 'NULL')
    .map(({ id, sql }) => `WHEN '${id}' THEN ${sql}`);
  if (!branches.length) return 'NULL';
  return `CASE ${vertical}\n    ${branches.join('\n    ')}\n    END`;
}

export async function saveBusinessAttendance(db: D1Database, statements: D1PreparedStatement[]) {
  const [result] = await db.batch(statements);
  return result?.meta.changes === 1;
}
