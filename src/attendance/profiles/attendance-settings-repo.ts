import * as v from 'valibot';
import { ruleVersion, type RuleBehavior } from '../../rules';
import { logError } from '../../shared/log';
import {
  attendanceSettingsBody,
  validateAttendanceSettings,
  type AttendanceSettings,
} from './attendance-settings-contract';

export function attendanceSettingsJsonSql(tenantId: string) {
  return `(SELECT json_array(s.behavior_json,s.faq_items_json,s.objections_json,s.escalation_rule,s.updated_at)
    FROM attendance_settings s WHERE s.tenant_id=${tenantId})`;
}

export function readAttendanceSettings(snapshot?: string | null, tenantId?: string) {
  if (!snapshot) return;
  try {
    const [behavior, faq, objections, escalation, updated_at] = JSON.parse(snapshot);
    return validateAttendanceSettings(
      v.parse(attendanceSettingsBody, {
        updated_at,
        behavior: JSON.parse(behavior),
        faq_items: JSON.parse(faq),
        objections: JSON.parse(objections),
        escalation: escalation ?? undefined,
      }),
    );
  } catch {
    logError('ATTENDANCE_SETTINGS_INVALID', { tenant_id: tenantId });
  }
}

export function attendanceBehavior(
  settings: AttendanceSettings | undefined,
  rule?: RuleBehavior,
  overrides?: Partial<RuleBehavior>,
): RuleBehavior {
  const merged: Record<string, unknown> = { ...rule };
  for (const [key, value] of Object.entries(settings?.behavior ?? {})) {
    if (value !== undefined) merged[key] = value;
  }
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (value !== undefined) merged[key] = value;
  }
  return merged as RuleBehavior;
}

export function writeAttendanceSettings(
  db: D1Database,
  tenantId: string,
  input: AttendanceSettings,
) {
  const updated_at = ruleVersion(input.updated_at ?? undefined);
  const statement = db
    .prepare(`INSERT INTO attendance_settings
        (tenant_id,behavior_json,faq_items_json,objections_json,escalation_rule,updated_at)
      SELECT ?1,?2,?3,?4,?5,?6 FROM tenants t WHERE t.id=?1 AND t.active=1
        AND (SELECT s.updated_at FROM attendance_settings s WHERE s.tenant_id=t.id) IS ?7
      ON CONFLICT(tenant_id) DO UPDATE SET
        behavior_json=excluded.behavior_json,
        faq_items_json=excluded.faq_items_json,
        objections_json=excluded.objections_json,
        escalation_rule=excluded.escalation_rule,
        updated_at=excluded.updated_at`)
    .bind(
      tenantId,
      JSON.stringify(input.behavior),
      JSON.stringify(input.faq_items),
      JSON.stringify(input.objections),
      input.escalation ?? null,
      updated_at,
      input.updated_at,
    );
  return { statement, updated_at };
}

export async function upsertAttendanceSettings(
  db: D1Database,
  tenantId: string,
  input: AttendanceSettings,
): Promise<AttendanceSettings | null> {
  const { statement, updated_at } = writeAttendanceSettings(db, tenantId, input);
  const result = await statement.run();
  return result.meta.changes ? { ...input, updated_at } : null;
}
