// `integration_events`: todo aviso recebido de um serviço. O índice único
// (provider, external_event_id) garante que o mesmo aviso nunca é tratado duas vezes.
import type { IntegrationProvider } from './integrations-contract';

export type IntegrationEventStatus = 'pending' | 'done' | 'ignored' | 'failed';

export interface IntegrationEventRow {
  id: number;
  provider: IntegrationProvider;
  external_event_id: string;
  tenant_id: string | null;
  connection_id: number | null;
  kind: string;
  resource_id: string | null;
  received_at: number;
  status: IntegrationEventStatus;
  attempts: number;
  next_attempt_at: number;
  lease_until: number;
  last_error_code: string | null;
  finished_at: number | null;
}

export interface NewIntegrationEvent {
  provider: IntegrationProvider;
  externalEventId: string;
  kind: string;
  resourceId?: string | null;
  tenantId?: string | null;
  connectionId?: number | null;
}

/** Grava o aviso; devolve `null` quando ele já tinha chegado antes. */
export async function insertIntegrationEvent(
  db: D1Database,
  event: NewIntegrationEvent,
  now: number,
): Promise<number | null> {
  const row = await db
    .prepare(`INSERT OR IGNORE INTO integration_events(provider,external_event_id,tenant_id,
      connection_id,kind,resource_id,received_at,next_attempt_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?7)
      RETURNING id`)
    .bind(
      event.provider,
      event.externalEventId,
      event.tenantId ?? null,
      event.connectionId ?? null,
      event.kind,
      event.resourceId ?? null,
      now,
    )
    .first<{ id: number }>();
  return row?.id ?? null;
}

/** Avisos vencidos esperando tratamento, em lote pequeno por minuto. */
export async function dueIntegrationEventIds(db: D1Database, now: number): Promise<number[]> {
  const { results } = await db
    .prepare(`SELECT id FROM integration_events WHERE status='pending' AND next_attempt_at<=?1
      AND lease_until<=?1 ORDER BY next_attempt_at, id LIMIT 20`)
    .bind(now)
    .all<{ id: number }>();
  return results.map((row) => row.id);
}

/** Reserva o aviso para um só executor até `leaseUntil` e conta a tentativa. */
export function claimIntegrationEvent(db: D1Database, id: number, now: number, leaseUntil: number) {
  return db
    .prepare(`UPDATE integration_events SET lease_until=?3,attempts=attempts+1
      WHERE id=?1 AND status='pending' AND next_attempt_at<=?2 AND lease_until<=?2 RETURNING *`)
    .bind(id, now, leaseUntil)
    .first<IntegrationEventRow>();
}

export async function finishIntegrationEvent(
  db: D1Database,
  id: number,
  status: 'done' | 'ignored' | 'failed',
  errorCode: string | null,
  now: number,
) {
  await db
    .prepare(`UPDATE integration_events SET status=?2,last_error_code=?3,finished_at=?4,
      lease_until=0 WHERE id=?1 AND status='pending'`)
    .bind(id, status, errorCode, now)
    .run();
}

export async function retryIntegrationEventLater(
  db: D1Database,
  id: number,
  errorCode: string,
  nextAttemptAt: number,
) {
  await db
    .prepare(`UPDATE integration_events SET last_error_code=?2,next_attempt_at=?3,lease_until=0
      WHERE id=?1 AND status='pending'`)
    .bind(id, errorCode, nextAttemptAt)
    .run();
}

/** Limpa avisos terminados há mais de `before` (o índice único só precisa da janela recente). */
export async function purgeFinishedIntegrationEvents(db: D1Database, before: number) {
  await db
    .prepare('DELETE FROM integration_events WHERE finished_at IS NOT NULL AND finished_at<?1')
    .bind(before)
    .run();
}
