// `integration_jobs`: chamadas de saída que precisam acontecer mesmo com o serviço fora do ar.
// Um pedido repetido para o mesmo assunto (`dedupe_key`) não empilha: vira uma nova rodada.

export type IntegrationJobStatus = 'pending' | 'done' | 'failed';

export interface IntegrationJobRow {
  id: number;
  tenant_id: string;
  connection_id: number;
  kind: string;
  subject_ref: string;
  dedupe_key: string;
  status: IntegrationJobStatus;
  rerun: number;
  attempts: number;
  next_attempt_at: number;
  lease_until: number;
  last_error_code: string | null;
  created_at: number;
  finished_at: number | null;
}

export interface NewIntegrationJob {
  tenantId: string;
  connectionId: number;
  kind: string;
  subjectRef: string;
  dedupeKey: string;
}

/**
 * Enfileira a chamada. Se já existe uma pendente com a mesma chave, ela fica marcada para
 * rodar de novo (a que está rodando pode ter lido o assunto antes da mudança).
 */
export function enqueueIntegrationJob(db: D1Database, job: NewIntegrationJob, now: number) {
  return db
    .prepare(`INSERT INTO integration_jobs(tenant_id,connection_id,kind,subject_ref,dedupe_key,
      next_attempt_at,created_at) VALUES(?1,?2,?3,?4,?5,?6,?6)
      ON CONFLICT(dedupe_key) WHERE status='pending' DO UPDATE SET
        rerun=CASE WHEN integration_jobs.lease_until>?6 THEN 1 ELSE integration_jobs.rerun END,
        next_attempt_at=MIN(integration_jobs.next_attempt_at,?6)
      RETURNING id`)
    .bind(job.tenantId, job.connectionId, job.kind, job.subjectRef, job.dedupeKey, now)
    .first<{ id: number }>();
}

export async function dueIntegrationJobIds(db: D1Database, now: number): Promise<number[]> {
  const { results } = await db
    .prepare(`SELECT id FROM integration_jobs WHERE status='pending' AND next_attempt_at<=?1
      AND lease_until<=?1 ORDER BY next_attempt_at, id LIMIT 20`)
    .bind(now)
    .all<{ id: number }>();
  return results.map((row) => row.id);
}

export function claimIntegrationJob(db: D1Database, id: number, now: number, leaseUntil: number) {
  return db
    .prepare(`UPDATE integration_jobs SET lease_until=?3,attempts=attempts+1,rerun=0
      WHERE id=?1 AND status='pending' AND next_attempt_at<=?2 AND lease_until<=?2 RETURNING *`)
    .bind(id, now, leaseUntil)
    .first<IntegrationJobRow>();
}

/** Termina a chamada; se pediram de novo enquanto ela rodava, volta para a fila na hora. */
export async function finishIntegrationJob(
  db: D1Database,
  id: number,
  status: 'done' | 'failed',
  errorCode: string | null,
  now: number,
) {
  await db
    .prepare(`UPDATE integration_jobs SET
        status=CASE WHEN rerun=1 THEN 'pending' ELSE ?2 END,
        attempts=CASE WHEN rerun=1 THEN 0 ELSE attempts END,
        next_attempt_at=?4,
        finished_at=CASE WHEN rerun=1 THEN NULL ELSE ?4 END,
        last_error_code=?3,rerun=0,lease_until=0
      WHERE id=?1 AND status='pending'`)
    .bind(id, status, errorCode, now)
    .run();
}

export async function retryIntegrationJobLater(
  db: D1Database,
  id: number,
  errorCode: string,
  nextAttemptAt: number,
) {
  await db
    .prepare(`UPDATE integration_jobs SET last_error_code=?2,next_attempt_at=?3,lease_until=0
      WHERE id=?1 AND status='pending'`)
    .bind(id, errorCode, nextAttemptAt)
    .run();
}

export async function purgeFinishedIntegrationJobs(db: D1Database, before: number) {
  await db
    .prepare('DELETE FROM integration_jobs WHERE finished_at IS NOT NULL AND finished_at<?1')
    .bind(before)
    .run();
}
