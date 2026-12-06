export interface AttendanceSettingsRecord {
  tenant_id: string;
  behavior_json: string;
  faq_items_json: string;
  objections_json: string;
  escalation_rule: string | null;
  updated_at: string;
}

export async function getAttendanceSettings(
  db: D1Database,
  tenantId: string,
): Promise<AttendanceSettingsRecord | null> {
  return db
    .prepare('SELECT * FROM attendance_settings WHERE tenant_id = ?1')
    .bind(tenantId)
    .first<AttendanceSettingsRecord>();
}

export async function upsertAttendanceSettings(
  db: D1Database,
  tenantId: string,
  input: {
    behaviorJson?: string;
    faqItemsJson?: string;
    objectionsJson?: string;
    escalationRule?: string | null;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO attendance_settings(tenant_id, behavior_json, faq_items_json, objections_json, escalation_rule, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
       ON CONFLICT(tenant_id) DO UPDATE SET
         behavior_json=excluded.behavior_json,
         faq_items_json=excluded.faq_items_json,
         objections_json=excluded.objections_json,
         escalation_rule=excluded.escalation_rule,
         updated_at=excluded.updated_at`,
    )
    .bind(
      tenantId,
      input.behaviorJson ?? '{}',
      input.faqItemsJson ?? '[]',
      input.objectionsJson ?? '[]',
      input.escalationRule ?? null,
    )
    .run();
}
