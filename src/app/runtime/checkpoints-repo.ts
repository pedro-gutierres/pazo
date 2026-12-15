// Persistência dos checkpoints das rotinas agendadas (maintenance_checkpoints).

export interface MaintenanceCheckpoint {
  last_run_at: number;
  last_status: string;
}

export async function getMaintenanceCheckpoint(
  db: D1Database,
  taskName: string,
): Promise<MaintenanceCheckpoint | null> {
  return db
    .prepare('SELECT last_run_at, last_status FROM maintenance_checkpoints WHERE task_name = ?1')
    .bind(taskName)
    .first<MaintenanceCheckpoint>();
}

export async function upsertMaintenanceCheckpoint(
  db: D1Database,
  taskName: string,
  nowMs: number,
  status: 'ok' | 'error',
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO maintenance_checkpoints (task_name, last_run_at, last_status)
       VALUES (?1, ?2, ?3)
       ON CONFLICT(task_name) DO UPDATE SET last_run_at = excluded.last_run_at, last_status = excluded.last_status`,
    )
    .bind(taskName, nowMs, status)
    .run();
}
