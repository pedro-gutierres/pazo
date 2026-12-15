import { teamMemberHasWorkspaceSql } from '../../account';
import { catalogItemsJsonSql } from '../../catalog';
import { AppError } from '../../shared/errors';
import type { Tenant } from '../../shared/types';
import { attendanceSettingsJsonSql } from './attendance-settings-repo';

// A consulta é a mesma na prévia e dentro da transação. Só o hash sai do servidor.
const projection = (
  selectionSql: string,
  allAccounts: boolean,
) => `SELECT json_array((${selectionSql}),
 t.preset_id,t.business_profile,p.revision,p.behavior_overrides_json,
 ${attendanceSettingsJsonSql('t.id')},
 (SELECT json_array(agenda_ready_at,schedule_mode) FROM agenda_config WHERE tenant_id=t.id),
 (SELECT json_group_array(json_array(bp.id,bp.active,bp.roles_json,s.catalog_scope_json,
 s.working_days,s.start_hour,s.end_hour,s.break_start,s.break_end,s.daily_hours_json) ORDER BY bp.id)
 FROM business_people bp LEFT JOIN agenda_schedules s ON s.tenant_id=bp.tenant_id AND s.person_id=bp.id WHERE bp.tenant_id=t.id),
 (SELECT json_group_array(json_array(a.id,a.status,a.health_status,a.connection_version,
 a.ai_enabled,a.ai_version,b.attendance_id,b.revision) ORDER BY a.id)
 FROM channel_accounts a LEFT JOIN attendance_bindings b ON b.tenant_id=a.tenant_id AND b.channel_account_id=a.id
 WHERE a.tenant_id=t.id AND ((?3 IS NULL AND ${allAccounts ? '1' : 'b.attendance_id=?2'}) OR a.id=?3)),
 (SELECT json_array(r.id,r.updated_at) FROM rules r WHERE r.tenant_id=t.id AND r.id=?4)
 ) AS snapshot FROM tenants t JOIN attendance_profiles p ON p.tenant_id=t.id AND p.id=?2 AND p.archived_at IS NULL
 WHERE t.id=?1 AND t.active=1 AND ${catalogItemsJsonSql('t.id')} IS ?5`;

export function attendanceConflict() {
  return new AppError(
    409,
    'ATTENDANCE_EDIT_CONFLICT',
    'Isso mudou em outra tela. Confira antes de continuar.',
  );
}

export async function attendanceWriteGuard(
  db: D1Database,
  tenant: Tenant,
  profileId: string,
  accountId: number | null,
  ruleId: string | null,
  selectionSql: string,
  allAccounts = false,
) {
  const sql = projection(selectionSql, allAccounts);
  const args = [tenant.id, profileId, accountId, ruleId, tenant.catalog_snapshot];
  const snapshot = await db
    .prepare(sql)
    .bind(...args)
    .first<string>('snapshot');

  return {
    snapshot,
    statement: (userId: number) =>
      db
        .prepare(`INSERT INTO attendance_assert(ok)
 SELECT (${sql} AND (t.owner_user_id=?6 OR ${teamMemberHasWorkspaceSql('t', '?6', "'admin'")})) IS ?7`)
        .bind(...args, userId, snapshot),
  };
}
