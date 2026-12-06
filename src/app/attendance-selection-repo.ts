import type { AttendanceSelection } from './attendance-selection-contract';
import { listVerticals } from './verticals-registry';

export function attendanceSelectionJsonSql(tenant: string, vertical: string) {
  const branches = listVerticals()
    .map((entry) => ({ id: entry.id, sql: entry.attendance.selectionSql(tenant) }))
    .filter(({ sql }) => sql !== 'NULL')
    .map(({ id, sql }) => `WHEN '${id}' THEN ${sql}`);
  if (!branches.length) return 'NULL';
  return `CASE ${vertical}\n    ${branches.join('\n    ')}\n    END`;
}

export function readAttendanceSelection(snapshot?: string | null): AttendanceSelection | null {
  return snapshot ? (JSON.parse(snapshot) as AttendanceSelection) : null;
}

export async function saveBusinessAttendance(db: D1Database, statements: D1PreparedStatement[]) {
  const [result] = await db.batch(statements);
  return result?.meta.changes === 1;
}
