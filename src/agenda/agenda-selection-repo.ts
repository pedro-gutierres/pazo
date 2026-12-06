import { catalogItemsJsonSql } from '../catalog';

export const agendaCatalogReferenceSql = `SELECT 'Atendimento da Agenda' AS name FROM agenda_attendance a
  JOIN tenants t ON t.id=a.tenant_id AND t.vertical='agenda'
  WHERE a.tenant_id=?1
    AND EXISTS (SELECT 1 FROM json_each(a.service_ids_json) WHERE value=?2)`;

export function agendaSelectionJsonSql(tenant: string) {
  return `(SELECT json_object(
      'vertical','agenda','updated_at',a.updated_at,
      'service_ids',json(a.service_ids_json),'delay_tolerance',coalesce(a.delay_tolerance,''),
      'allow_catalog_actions',json(CASE a.allow_catalog_actions WHEN 1 THEN 'true' ELSE 'false' END))
      FROM agenda_attendance a WHERE a.tenant_id=${tenant})`;
}

export function agendaConfiguredSql(tenant: string) {
  return `EXISTS (SELECT 1 FROM agenda_attendance aa WHERE aa.tenant_id=${tenant})`;
}

export function writeAgendaAttendanceSelection(
  db: D1Database,
  input: {
    tenantId: string;
    serviceIds: string[];
    delayTolerance: string | null;
    allowCatalogActions: boolean;
    version: string;
    previous: string | null;
    expectedCatalog: string;
  },
) {
  return db
    .prepare(`INSERT INTO agenda_attendance
        (tenant_id,service_ids_json,delay_tolerance,allow_catalog_actions,updated_at)
      SELECT t.id,?2,?3,?4,?5 FROM tenants t WHERE t.id=?1 AND t.active=1 AND t.vertical='agenda'
        AND (SELECT updated_at FROM agenda_attendance WHERE tenant_id=t.id) IS ?6
        AND ${catalogItemsJsonSql('t.id')} IS ?7
      ON CONFLICT(tenant_id) DO UPDATE SET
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
    );
}
