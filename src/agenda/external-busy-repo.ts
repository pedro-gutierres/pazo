// `agenda_external_busy`: horários ocupados de fora (Google) por pessoa e dia local, já em
// intervalos `HH:MM`. `person_id` nulo é a agenda geral do negócio, que fecha para todos.

export type LocalInterval = [string, string];

export interface ExternalBusyRow {
  person_id: number | null;
  day: string;
  intervals_json: string;
}

/** Substitui os dias informados (dia sem nada vira `[]`, que também é "já conferido"). */
export async function saveExternalBusyDays(
  db: D1Database,
  tenantId: string,
  personId: number | null,
  byDay: Map<string, LocalInterval[]>,
  now: number,
) {
  if (!byDay.size) return;
  const statements = [...byDay].flatMap(([day, intervals]) => [
    db
      .prepare('DELETE FROM agenda_external_busy WHERE tenant_id=?1 AND person_id IS ?2 AND day=?3')
      .bind(tenantId, personId, day),
    db
      .prepare(`INSERT INTO agenda_external_busy(tenant_id,person_id,day,intervals_json,fetched_at)
        VALUES(?1,?2,?3,?4,?5)`)
      .bind(tenantId, personId, day, JSON.stringify(intervals), now),
  ]);
  await db.batch(statements);
}

/** O `fetched_at` mais antigo entre os dias, ou `null` se algum dia ainda não foi lido. */
export async function externalBusyFreshness(
  db: D1Database,
  tenantId: string,
  personId: number | null,
  days: string[],
): Promise<number | null> {
  const row = await db
    .prepare(`SELECT count(*) AS n, min(fetched_at) AS oldest FROM agenda_external_busy
      WHERE tenant_id=?1 AND person_id IS ?2 AND day IN (SELECT value FROM json_each(?3))`)
    .bind(tenantId, personId, JSON.stringify(days))
    .first<{ n: number; oldest: number | null }>();
  return row && row.n === new Set(days).size ? row.oldest : null;
}

/**
 * Ocupado das pessoas pedidas e da agenda geral entre dois dias (inclusive). Só vale o de
 * agendas ligadas agora: desconectada ou sem acesso, o guardado deixa de fechar horários.
 */
export async function listExternalBusy(
  db: D1Database,
  tenantId: string,
  personIds: number[],
  fromDay: string,
  toDay: string,
): Promise<ExternalBusyRow[]> {
  const { results } = await db
    .prepare(`SELECT b.person_id,b.day,b.intervals_json FROM agenda_external_busy b
      WHERE b.tenant_id=?1 AND b.day>=?2 AND b.day<=?3
        AND (b.person_id IS NULL OR b.person_id IN (SELECT value FROM json_each(?4)))
        AND EXISTS (SELECT 1 FROM integration_connections c WHERE c.tenant_id=b.tenant_id
          AND c.provider='google_calendar' AND c.person_id IS b.person_id
          AND c.status='connected')`)
    .bind(tenantId, fromDay, toDay, JSON.stringify(personIds))
    .all<ExternalBusyRow>();
  return results;
}

export async function purgeExternalBusy(db: D1Database, beforeDay: string) {
  await db.prepare('DELETE FROM agenda_external_busy WHERE day<?1').bind(beforeDay).run();
}
