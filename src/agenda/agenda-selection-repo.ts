import { catalogItemsJsonSql } from '../catalog';

export const agendaCatalogReferenceSql = `SELECT 'Atendimento da Agenda' AS name FROM agenda_attendance a
  JOIN tenants t ON t.id=a.tenant_id AND t.vertical='agenda'
  WHERE a.tenant_id=?1
    AND EXISTS (SELECT 1 FROM json_each(a.service_ids_json) WHERE value=?2)`;

export function agendaSelectionJsonSql(tenant: string, attendanceIdExpr = "'default'") {
  return `(SELECT json_object(
      'vertical','agenda','updated_at',a.updated_at,
      'service_ids',json(a.service_ids_json),'delay_tolerance',coalesce(a.delay_tolerance,''),
      'allow_catalog_actions',json(CASE a.allow_catalog_actions WHEN 1 THEN 'true' ELSE 'false' END))
      FROM agenda_attendance a WHERE a.tenant_id=${tenant} AND a.attendance_id=${attendanceIdExpr})`;
}

export function agendaConfiguredSql(tenant: string, attendanceIdExpr = "'default'") {
  return `EXISTS (SELECT 1 FROM agenda_attendance aa WHERE aa.tenant_id=${tenant} AND aa.attendance_id=${attendanceIdExpr})`;
}

export async function readAgendaSelectionForProfile(
  db: D1Database,
  tenantId: string,
  attendanceId = 'default',
) {
  const row = await db
    .prepare(
      `SELECT service_ids_json, delay_tolerance, allow_catalog_actions, updated_at
       FROM agenda_attendance
       WHERE tenant_id=?1 AND attendance_id=?2`,
    )
    .bind(tenantId, attendanceId)
    .first<{
      service_ids_json: string;
      delay_tolerance: string | null;
      allow_catalog_actions: number;
      updated_at: string;
    }>();
  if (!row) return null;
  return {
    vertical: 'agenda' as const,
    service_ids: JSON.parse(row.service_ids_json) as string[],
    delay_tolerance: row.delay_tolerance ?? '',
    allow_catalog_actions: row.allow_catalog_actions === 1,
    updated_at: row.updated_at,
  };
}

export function copyAgendaSelectionStatement(
  db: D1Database,
  tenantId: string,
  sourceAttendanceId: string,
  targetAttendanceId: string,
) {
  return db
    .prepare(
      `INSERT INTO agenda_attendance
         (tenant_id,attendance_id,service_ids_json,delay_tolerance,allow_catalog_actions,updated_at)
       SELECT tenant_id,?3,service_ids_json,delay_tolerance,allow_catalog_actions,strftime('%Y-%m-%dT%H:%M:%fZ','now')
       FROM agenda_attendance
       WHERE tenant_id=?1 AND attendance_id=?2`,
    )
    .bind(tenantId, sourceAttendanceId, targetAttendanceId);
}

export function writeAgendaAttendanceSelection(
  db: D1Database,
  input: {
    tenantId: string;
    attendanceId?: string;
    serviceIds: string[];
    delayTolerance: string | null;
    allowCatalogActions: boolean;
    version: string;
    previous: string | null;
    expectedCatalog: string;
  },
) {
  const attendanceId = input.attendanceId ?? 'default';
  return db
    .prepare(`INSERT INTO agenda_attendance
        (tenant_id,attendance_id,service_ids_json,delay_tolerance,allow_catalog_actions,updated_at)
      SELECT t.id,?8,?2,?3,?4,?5 FROM tenants t
        JOIN attendance_profiles p ON p.tenant_id=t.id AND p.id=?8 AND p.archived_at IS NULL
        WHERE t.id=?1 AND t.active=1 AND t.vertical='agenda'
        AND (SELECT updated_at FROM agenda_attendance WHERE tenant_id=t.id AND attendance_id=?8) IS ?6
        AND ${catalogItemsJsonSql('t.id')} IS ?7
      ON CONFLICT(tenant_id,attendance_id) DO UPDATE SET
        service_ids_json=excluded.service_ids_json,
        delay_tolerance=excluded.delay_tolerance,
        allow_catalog_actions=excluded.allow_catalog_actions,
        updated_at=excluded.updated_at`)
    .bind(
      input.tenantId,
      JSON.stringify(input.serviceIds),
      input.delayTolerance,
      Number(input.allowCatalogActions),
      input.version,
      input.previous,
      input.expectedCatalog,
      attendanceId,
    );
}
